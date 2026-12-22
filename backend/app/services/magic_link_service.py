"""Magic links: one person, one task, one use.

The raw token exists in two places only, the email and the member's browser. We keep its SHA-256
hash, so a copy of the database holds no working links. To check a token we hash what came in and
look that up; there is no secret to compare byte by byte, so nothing to leak through timing.
"""
import hashlib
import re
import secrets
import sqlite3
from datetime import timedelta

from ..agent.guardrails import EMAIL_RE, check_recipient, record_injection, screen
from ..config import get_settings
from ..database import Row, fetch_all, fetch_one, get, iso, now, transaction
from ..errors import AppError, LinkError
from ..schemas import LinkAction, Severity
from . import audit_service as audit
from . import email_service as mailer
from . import task_service as tasks
from .email_service import LINK, p
from .text import day_ar, day_en

_URL = re.compile(r"(https?://|www\.)\S+", re.I)


def hash_token(raw: str) -> str:
    """Plain SHA-256 is enough here: the input is 256 random bits, there is nothing to brute force."""
    return hashlib.sha256(raw.encode()).hexdigest()


def issue(conn: sqlite3.Connection, member_id: int, task_id: int, email_id: int | None = None) -> str:
    """Returns the raw token. This is the only moment it exists, the table keeps its hash."""
    check_recipient(conn, member_id, task_id)
    raw = secrets.token_urlsafe(32)
    with transaction(conn):
        # one live link per person and task, sending a new one kills the old one
        conn.execute("UPDATE magic_links SET revoked_at=? WHERE member_id=? AND task_id=? "
                     "AND used_at IS NULL AND revoked_at IS NULL", (iso(), member_id, task_id))
        conn.execute("INSERT INTO magic_links (token_hash,member_id,task_id,email_id,created_at,expires_at) "
                     "VALUES (?,?,?,?,?,?)",
                     (hash_token(raw), member_id, task_id, email_id, iso(),
                      iso(now() + timedelta(hours=get_settings().link_ttl_hours))))
    return raw


def url_for(raw: str) -> str:
    return f"{get_settings().public_url.rstrip('/')}/action/{raw}"


def strip_addresses(text: str) -> str:
    return EMAIL_RE.sub("", _URL.sub("", text)).strip()


def swap_for_demo(conn: sqlite3.Connection, email_id: int, actor: str) -> str:
    """Replaces the link behind an outbox email with one we can open.

    The original can't be shown because it was never kept. One row stays attached to the email, so
    the outbox shows the state of the link that actually works.
    """
    link = fetch_one(conn, "SELECT * FROM magic_links WHERE email_id=? ORDER BY id DESC LIMIT 1", (email_id,))
    if not link:
        raise AppError("not_found", 404)
    raw = issue(conn, link["member_id"], link["task_id"])
    with transaction(conn):
        conn.execute("UPDATE magic_links SET email_id=NULL WHERE email_id=?", (email_id,))
        conn.execute("UPDATE magic_links SET email_id=? WHERE token_hash=?", (email_id, hash_token(raw)))
        audit.append(conn, "link.demo_opened", actor=actor, target=f"email {email_id}")
    return raw


def send(conn: sqlite3.Connection, member_id: int, task_id: int, *, kind: str = "nudge", note: str = "",
         actor: str = "munassiq") -> int:
    check_recipient(conn, member_id, task_id)
    t = get(conn, "SELECT * FROM tasks WHERE id=?", (task_id,))
    m = get(conn, "SELECT * FROM members WHERE id=?", (member_id,))
    first_ar, first_en = m["name_ar"].split()[0], m["name_en"].split()[0]
    due_ar, due_en = day_ar(t["due_date"]), day_en(t["due_date"])
    if kind == "blocker_followup":
        subject = (f"متابعة العائق في {t['code']}", f"Following up on the blocker in {t['code']}")
        ask = p(f"مرحبًا {first_ar}، هل زال العائق عن «{t['title_ar']}»؟ إن اكتملت المهمة فحدّثها من الرابط، وإن بقي العائق فأضف ما تحتاجه.",
                f"Hi {first_en}, has the blocker on “{t['title_en']}” cleared? If the task is finished, update it from the link. If not, tell us what you need.")
    else:
        subject = (f"تحديث مطلوب: {t['code']}", f"Update needed: {t['code']}")
        ask = p(f"مرحبًا {first_ar}، نحتاج تحديثًا على «{t['title_ar']}». موعد التسليم {due_ar} والإنجاز المسجّل {t['progress']}٪.",
                f"Hi {first_en}, we need an update on “{t['title_en']}”. It is due {due_en} and is recorded at {t['progress']}%.")
    blocks = [ask]
    note = strip_addresses(screen(note, 300).text)
    if note:
        blocks.append(p(note, note))
    hours = get_settings().link_ttl_hours
    blocks += [LINK, p(f"الرابط خاص بك وبهذه المهمة فقط، وينتهي بعد {hours} ساعة.",
                       f"The link is only for you and this task. It expires in {hours} hours.")]
    with transaction(conn):
        email_id = mailer.store(conn, member_id, kind, subject, blocks, task_id=task_id, actor=actor)
        raw = issue(conn, member_id, task_id, email_id)
        audit.append(conn, "link.issued", actor=actor, actor_type="agent", target=t["code"],
                     detail={"member": m["name_en"], "token_hash": hash_token(raw)[:12]})
    mailer.flush(conn, {email_id: url_for(raw)})
    return email_id


def resolve(conn: sqlite3.Connection, raw: str) -> Row:
    """Looks the link up by hash and checks it still means what it meant when it was sent."""
    link = fetch_one(conn, "SELECT * FROM magic_links WHERE token_hash=?", (hash_token(raw),))
    if not link:
        raise LinkError("link_invalid", 404)
    if link["used_at"]:
        raise LinkError("link_used")
    task = get(conn, "SELECT assignee_id, status FROM tasks WHERE id=?", (link["task_id"],))
    member = get(conn, "SELECT active FROM members WHERE id=?", (link["member_id"],))
    # reassigned task or someone who left: the old link must not keep working
    if link["revoked_at"] or task["assignee_id"] != link["member_id"] or not member["active"]:
        raise LinkError("link_revoked")
    if link["expires_at"] <= iso():
        raise LinkError("link_expired")
    if task["status"] == "done":
        raise LinkError("link_used")
    return link


def card(conn: sqlite3.Connection, raw: str) -> Row:
    """What the action page shows. Only marks the link as opened, mail scanners follow links too."""
    link = resolve(conn, raw)
    m = get(conn, "SELECT * FROM members WHERE id=?", (link["member_id"],))
    t = get(conn, "SELECT t.*, w.name_ar AS phase_ar, w.name_en AS phase_en FROM tasks t "
                  "JOIN workstreams w ON w.id=t.workstream_id WHERE t.id=?", (link["task_id"],))
    if not link["opened_at"]:
        with transaction(conn):
            conn.execute("UPDATE magic_links SET opened_at=? WHERE id=?", (iso(), link["id"]))
            audit.append(conn, "link.opened", actor=m["name_en"], actor_type="member", target=t["code"])
    return {
        "member": m,
        "task": t,
        "waiting": fetch_all(conn, "SELECT t.code, t.title_ar, t.title_en, m.name_ar, m.name_en FROM tasks t "
                              "JOIN members m ON m.id=t.assignee_id WHERE t.depends_on=? AND t.status!='done'",
                        (link["task_id"],)),
        "expires_at": link["expires_at"],
    }


def act(conn: sqlite3.Connection, raw: str, action: LinkAction, note: str = "") -> None:
    """Applies the member's click.

    active --complete--> used      every other live link for the task is revoked with it
    active --block-----> active    the same link finishes the task later
    active --note------> active    only while the task is blocked
    """
    link = resolve(conn, raw)
    member = get(conn, "SELECT * FROM members WHERE id=?", (link["member_id"],))
    who: str = member["name_en"]
    verdict = screen(note, 500)
    if verdict.suspicious:
        record_injection(conn, verdict, actor=who, actor_type="member", where="blocker note", severity=Severity.WARNING)
        raise LinkError("link_note_rejected", 422)
    with transaction(conn):
        if action is LinkAction.COMPLETE:
            # the WHERE is what stops a double click or a replay racing us
            claimed = conn.execute("UPDATE magic_links SET used_at=? WHERE id=? AND used_at IS NULL AND revoked_at IS NULL",
                                   (iso(), link["id"])).rowcount
            if not claimed:
                raise LinkError("link_used")
            conn.execute("UPDATE magic_links SET revoked_at=? WHERE task_id=? AND used_at IS NULL AND revoked_at IS NULL",
                         (iso(), link["task_id"]))
            tasks.complete(conn, link["task_id"], actor=who, actor_type="member")
        elif action is LinkAction.BLOCK:
            tasks.block(conn, link["task_id"], actor=who, actor_type="member")
        else:
            tasks.blocker_note(conn, link["task_id"], verdict.text, actor=who, actor_type="member")
        audit.append(conn, "link.action", target=f"link {link['id']}", detail={"action": action}, actor=who, actor_type="member")
    mailer.flush(conn)


def send_message(conn: sqlite3.Connection, member_id: int, note: str, actor: str) -> int:
    """A plain note to one member, no link in it."""
    if not fetch_one(conn, "SELECT id FROM members WHERE id=? AND active=1", (member_id,)):
        raise AppError("recipient_not_member", 422)
    text = strip_addresses(screen(note, 300).text)
    if not text:
        raise AppError("message_needs_text", 422)
    email_id = mailer.store(conn, member_id, "message", ("رسالة من منسّق المشروع", "A message from the project coordinator"),
                            [p(text, text)], actor=actor)
    mailer.flush(conn)
    return email_id
