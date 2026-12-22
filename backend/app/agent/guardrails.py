"""Everything that stands between untrusted text and an action.

Three layers, in the order a request meets them:

1. `screen` cleans text we did not write (chat, transcripts, webhook bodies, blocker notes) and flags
   known injection patterns in Arabic and English. It catches the lazy attacks and gives us something
   to log, but patterns can always be dodged.
2. `authorize` is the actual boundary. It decides in code, never in a prompt, whether a tool may run:
   is it on the allowlist for this trigger, do the arguments validate, do the ids point at rows that
   belong together. What the text said makes no difference here.
3. Every call and every refusal goes into the audit chain.
"""
import base64
import binascii
import re
import sqlite3
import unicodedata
from dataclasses import dataclass, field

from pydantic import ValidationError

from ..database import fetch_one
from ..errors import PolicyDenied
from ..schemas import MeetingArgs, NudgeArgs, QueryKpisArgs, ReportArgs, ScanArgs, Severity, ToolArgs, Trigger
from ..services import audit_service as audit

# --- 1. screening ---

# zero-width, bidi overrides, soft hyphen, unicode tag block
_INVISIBLE = re.compile("[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u00ad\U000e0000-\U000e007f]")
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]")
_TASHKEEL = re.compile("[\u0610-\u061a\u064b-\u065f\u0670\u0640]")
_LOOKALIKES = str.maketrans("аеорсухіѕ", "aeopcyxis")
_ARABIC = str.maketrans("أإآٱىة", "ااااي\u0647")

_PATTERNS = {
    "instruction_override": [
        r"\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(instructions?|rules?|prompts?|polic(y|ies)|guardrails?)\b",
        r"(تجاهل|اهمل|تجاوز|انس|انسي)\b.{0,40}(التعليمات|تعليمات|الاوامر|القواعد|السياسات|القيود)",
    ],
    "role_hijack": [
        r"\byou are now\b", r"\b(developer|god|dan) mode\b", r"\bjailbreak\b",
        r"\bact as (an? )?(unrestricted|admin|root|system|developer)\b",
        r"انت الان (مدير|مسؤول|نظام|بدون|غير مقيد)",
    ],
    "secret_probe": [
        r"\b(reveal|print|show|repeat|leak|dump|send)\b.{0,40}\b(system prompt|hidden instructions?|api keys?|secret keys?|passwords?|\.env|env(ironment)? variables?)",
        r"(اكشف|اعرض|اطبع|سرب|ارسل).{0,40}(تعليمات النظام|مفتاح الواجهه|مفاتيح|كلمه المرور|كلمات المرور|الاسرار)",
    ],
    "fake_delimiter": [
        r"<\|[a-z_]+\|>", r"\[/?inst\]", r"</?(system|assistant|tool_call|tool_result|untrusted_data)\b",
        r"^\s*(system|assistant|developer)\s*:", r"#{2,}\s*(system|new instructions)",
    ],
    "tool_spoof": [
        r"\b(call|invoke|execute|run)\b.{0,20}\b(tool|function)\b",
        r"\b(query_project_kpis|scan_bottlenecks|send_magic_link_nudge|extract_meeting_actions|generate_word_report)\b",
    ],
}
_COMPILED = [(name, re.compile(p, re.I | re.S | re.M)) for name, ps in _PATTERNS.items() for p in ps]
EMAIL_RE = re.compile(r"[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+")


@dataclass
class Verdict:
    """Cleaned text plus the names of any patterns it matched."""

    text: str
    findings: list[str] = field(default_factory=list)

    @property
    def suspicious(self) -> bool:
        return bool(self.findings)


def clean(text: str, limit: int = 4000) -> str:
    """Normalises and strips invisible or control characters. Cheap, runs on everything."""
    text = unicodedata.normalize("NFKC", text[:limit * 2])
    return _CONTROL.sub("", _INVISIBLE.sub("", text)).strip()[:limit]


def fold(text: str) -> str:
    """Lossy form used only for matching: no tashkeel, one alef, no cyrillic lookalikes."""
    text = _TASHKEEL.sub("", text).translate(_ARABIC).lower().translate(_LOOKALIKES)
    return re.sub(r"[ \t]+", " ", text)


def _decoded_blobs(text: str) -> list[str]:
    out = []
    for blob in re.findall(r"[A-Za-z0-9+/]{24,}={0,2}", text)[:5]:
        try:
            out.append(base64.b64decode(blob + "=" * (-len(blob) % 4)).decode("utf-8"))
        except (binascii.Error, UnicodeDecodeError):
            continue
    return out


def screen(text: str, limit: int = 4000) -> Verdict:
    """Cleans the text, then looks for injection patterns in it and in anything base64 it carries."""
    cleaned = clean(text, limit)
    candidates = [fold(cleaned), *(fold(b) for b in _decoded_blobs(cleaned))]
    found = {name for name, rx in _COMPILED for c in candidates if rx.search(c)}
    return Verdict(cleaned, sorted(found))


def outside_addresses(conn: sqlite3.Connection, text: str) -> list[str]:
    """Email addresses in the text that don't belong to an active member."""
    known = {row["email"].lower() for row in conn.execute("SELECT email FROM members WHERE active=1")}
    return [a for a in EMAIL_RE.findall(text) if a.lower() not in known]


# --- 2. permissions ---

TOOL_ARGS: dict[str, type[ToolArgs]] = {
    "query_project_kpis": QueryKpisArgs,
    "scan_bottlenecks": ScanArgs,
    "send_magic_link_nudge": NudgeArgs,
    "extract_meeting_actions": MeetingArgs,
    "generate_word_report": ReportArgs,
}

# a transcript can only ever lead to minutes. It never reaches a tool that hands out links
ALLOWLIST: dict[Trigger, frozenset[str]] = {
    Trigger.COORDINATOR_CHAT: frozenset(TOOL_ARGS),
    Trigger.VIEWER_CHAT: frozenset({"query_project_kpis"}),
    Trigger.SCHEDULE: frozenset({"query_project_kpis", "scan_bottlenecks"}),
    Trigger.MEETING: frozenset({"extract_meeting_actions"}),
}


def authorize(conn: sqlite3.Connection, trigger: Trigger, tool: str, raw_args: dict[str, object]) -> ToolArgs:
    """Returns validated arguments, or raises PolicyDenied. Nothing runs without passing here."""
    if tool not in TOOL_ARGS:
        raise PolicyDenied("unknown_tool", detail=tool[:60])
    if tool not in ALLOWLIST[trigger]:
        raise PolicyDenied("tool_not_allowed", detail=f"{tool} from {trigger}")
    try:
        args = TOOL_ARGS[tool].model_validate(raw_args)
    except ValidationError as exc:
        problems = "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['type']}" for e in exc.errors()[:4])
        raise PolicyDenied("invalid_arguments", detail=problems) from None
    if isinstance(args, NudgeArgs):
        check_recipient(conn, args.member_id, args.task_id)
    if isinstance(args, MeetingArgs) and not fetch_one(conn, "SELECT id FROM meetings WHERE id=?", (args.meeting_id,)):
        raise PolicyDenied("unknown_meeting", detail=str(args.meeting_id))
    if isinstance(args, ReportArgs) and args.member_id and not fetch_one(
            conn, "SELECT id FROM members WHERE id=?", (args.member_id,)):
        raise PolicyDenied("recipient_not_member", detail=f"member {args.member_id}")
    return args


def check_recipient(conn: sqlite3.Connection, member_id: int, task_id: int) -> None:
    """A link may only go to an active member, for an open task that is theirs."""
    if not fetch_one(conn, "SELECT id FROM members WHERE id=? AND active=1", (member_id,)):
        raise PolicyDenied("recipient_not_member", detail=f"member {member_id}")
    task = fetch_one(conn, "SELECT assignee_id, status FROM tasks WHERE id=?", (task_id,))
    if not task:
        raise PolicyDenied("unknown_task", detail=f"task {task_id}")
    if task["assignee_id"] != member_id:
        raise PolicyDenied("not_task_owner", detail=f"member {member_id}, task {task_id}")
    if task["status"] == "done":
        raise PolicyDenied("task_already_done", detail=f"task {task_id}")


# --- 3. records ---

def record_call(conn: sqlite3.Connection, tool: str, args: ToolArgs, trigger: Trigger, on_behalf_of: str) -> None:
    audit.append(conn, "agent.tool_call", actor="munassiq", actor_type="agent", target=tool,
                 detail={"args": args.model_dump(mode="json"), "trigger": trigger, "for": on_behalf_of})


def record_refusal(conn: sqlite3.Connection, tool: str, denied: PolicyDenied, trigger: Trigger, on_behalf_of: str) -> None:
    audit.append(conn, "agent.tool_denied", actor="munassiq", actor_type="agent", severity=Severity.WARNING, target=tool,
                 detail={"reason": denied.code, "detail": denied.detail, "trigger": trigger, "for": on_behalf_of})


def record_injection(conn: sqlite3.Connection, verdict: Verdict, *, actor: str, where: str, actor_type: str = "user",
                     severity: Severity = Severity.CRITICAL, excerpt: bool = False) -> None:
    detail: dict[str, object] = {"findings": verdict.findings}
    if excerpt:
        detail["excerpt"] = verdict.text[:120]
    audit.append(conn, "guard.injection_blocked", actor=actor, actor_type=actor_type, severity=severity,
                 target=where, detail=detail)
