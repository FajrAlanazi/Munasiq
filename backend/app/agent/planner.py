"""Offline stand-in for a hosted model. It picks tools from keywords and goes through the same loop and policy."""
import json
import re
import sqlite3
from typing import Any

from ..database import fetch_all, fetch_one
from ..services.kpi_service import load_tasks
from ..services.report_service import plan_from_prompt, risks
from .guardrails import fold
from .providers import Call, Message, ToolSpec, Turn


def _has(text: str, *words: str) -> bool:
    return any(w in text for w in words)


class DemoPlanner:
    def __init__(self, conn: sqlite3.Connection) -> None:
        self.conn = conn

    def complete(self, system: str, messages: list[Message], tools: list[ToolSpec]) -> Turn:
        results: list[dict[str, Any]] = []
        for m in reversed(messages):
            if m["role"] != "tool":
                break
            results.insert(0, m["result"])
        if results:
            return Turn(json.dumps({k: "\n\n".join(r["summary"][k] for r in results) for k in ("ar", "en")}, ensure_ascii=False))
        calls, reply = self.plan(messages[-1]["text"])
        if calls:
            return Turn("", [Call(f"call_{i}", n, a) for i, (n, a) in enumerate(calls, 1)])
        return Turn(json.dumps(reply, ensure_ascii=False))

    def plan(self, raw: str) -> tuple[list[tuple[str, dict[str, Any]]], dict[str, str] | None]:
        """Returns tool calls, or a direct reply when nothing matches."""
        text = fold(raw)
        members = fetch_all(self.conn, "SELECT * FROM members WHERE active=1")
        named = [m for m in members if m["name_en"].split()[0].lower() in re.findall(r"[a-z]+", text)
                 or re.search(rf"(^|\s)[لوب]?{fold(m['name_ar']).split()[0]}(\W|$)", text)]
        negated = bool(re.search(r"\b(don't|don’t|do not|without)\b|(^|\s)(لا|بدون|دون) ", text))
        code = re.search(r"\bpm-(\d+)\b", text)
        wants_report = _has(text, "report", "word", "docx", "تقرير", "وورد")
        sends = _has(text, "send", "email", "link", "remind", "ارسل", "ارسال", "رابط", "ذكر ", "ذكري", "راسل", "بريد")
        calls: list[tuple[str, dict[str, Any]]] = []

        if wants_report:
            wanted = {k: v for k, v in plan_from_prompt(raw, members).items() if v}
            english = _has(text, "in english", "بالانجليزي") or (self._latin(raw) and not _has(text, "in arabic", "arabic report"))
            calls.append(("generate_word_report", {**wanted, "language": "en" if english else "ar"}))
        elif named and sends and not negated:
            for m in named[:3]:
                task = self._pick_task(m["id"], code and code.group(0).upper())
                if not task:
                    return [], {"ar": f"لا توجد مهام مفتوحة لدى {m['name_ar']}.", "en": f"{m['name_en']} has no open tasks."}
                calls.append(("send_magic_link_nudge", {"member_id": m["id"], "task_id": task}))
        elif _has(text, "nudge", "remind", "risk", "late", "overdue", "delay", "blocker", "نبه", "ذكر", "مخاطر", "تاخر", "متاخر", "عائق", "عوائق"):
            push = _has(text, "nudge", "remind", "send", "email", "نبه", "ذكر", "ارسل", "راسل") and not negated
            calls.append(("scan_bottlenecks", {"send_nudges": push}))
        elif _has(text, "meeting", "minutes", "اجتماع", "محضر"):
            last = fetch_one(self.conn, "SELECT id FROM meetings ORDER BY id DESC LIMIT 1")
            if last:
                calls.append(("extract_meeting_actions", {"meeting_id": last["id"]}))
        if _has(text, "kpi", "status", "progress", "how are we", "spi", "مؤشر", "الوضع", "تقدم", "انجاز", "وضع المشروع") and not wants_report:
            calls.insert(0, ("query_project_kpis", {}))
        if calls:
            return calls, None
        return [], {
            "ar": "أستطيع عرض المؤشرات، وفحص المخاطر وتنبيه أصحاب المهام، وإرسال رابط مهمة لأحد أعضاء الفريق، وإعداد تقرير وورد، واستخراج محضر الاجتماع. اكتب ما تحتاجه.",
            "en": "I can show the indicators, check risks and nudge task owners, email a task link to someone on the team, prepare a Word report, or pull minutes from the last meeting. Tell me which one you need."}

    @staticmethod
    def _latin(text: str) -> bool:
        return len(re.findall(r"[A-Za-z]", text)) > len(re.findall(r"[\u0621-\u064a]", text))

    def _pick_task(self, member_id: int, code: str | None) -> int | None:
        if code:
            row = fetch_one(self.conn, "SELECT id FROM tasks WHERE code=?", (code,))
            return int(row["id"]) if row else None  # policy checks that it really is theirs
        mine = [t for t in load_tasks(self.conn) if t["assignee_id"] == member_id and t["status"] != "done"]
        urgent = risks(mine) or mine
        return urgent[0]["id"] if urgent else None
