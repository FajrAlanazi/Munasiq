"""Agent outbox and optional SMTP delivery.

Bodies are stored as plain blocks, never HTML, and never with a live token in them. Mail is queued
inside the transaction that caused it and delivered after commit by `flush`.
"""
import html
import json
import logging
import smtplib
import sqlite3
import ssl
from email.message import EmailMessage
from typing import Any

from ..config import get_settings
from ..database import Row, fetch_all, get, iso
from . import audit_service as audit

log = logging.getLogger("munassiq.mail")


Block = dict[str, Any]


def p(ar: str, en: str) -> Block:
    return {"type": "p", "ar": ar, "en": en}


def bullets(items: list[tuple[str, str]]) -> Block:
    return {"type": "list", "items": [{"ar": a, "en": e} for a, e in items]}


LINK: Block = {"type": "link"}


def store(conn: sqlite3.Connection, member_id: int, kind: str, subject: tuple[str, str], blocks: list[Block], *,
          task_id: int | None = None, direction: str = "out", ts: str | None = None, actor: str = "munassiq") -> int:
    s = get_settings()
    delivery = "received" if direction == "in" else "queued" if s.smtp_host and not s.is_demo else "simulated"
    cur = conn.execute(
        "INSERT INTO emails (direction,member_id,kind,subject_ar,subject_en,body,delivery,task_id,created_at) "
        "VALUES (?,?,?,?,?,?,?,?,?)",
        (direction, member_id, kind, *subject, json.dumps(blocks, ensure_ascii=False), delivery, task_id, ts or iso()))
    if direction == "out":
        member = get(conn, "SELECT name_en FROM members WHERE id=?", (member_id,))
        audit.append(conn, "email.sent", actor=actor, actor_type="agent", target=member["name_en"],
                     detail={"kind": kind, "delivery": delivery}, ts=ts)
    return int(cur.lastrowid or 0)


def render_html(email: Row, member: Row, link: str | None) -> str:
    """Both languages in one message, the reader's own first. All text is escaped here."""
    def block(b: Block, lang: str) -> str:
        if b["type"] == "p":
            return f"<p>{html.escape(b[lang])}</p>"
        if b["type"] == "list":
            return "<ul>" + "".join(f"<li>{html.escape(i[lang])}</li>" for i in b["items"]) + "</ul>"
        label = {"ar": "فتح المهمة", "en": "Open task"}[lang]
        return f'<p><a href="{html.escape(link, quote=True)}">{label}</a></p>' if link else ""

    order = ("ar", "en") if member["lang"] == "ar" else ("en", "ar")
    parts = []
    for lang in order:
        body = "".join(block(b, lang) for b in email["blocks"])
        parts.append(f'<div lang="{lang}" dir="{"rtl" if lang == "ar" else "ltr"}" '
                     f'style="font-family:Tahoma,Arial,sans-serif;font-size:15px;line-height:1.7">{body}</div>')
    return "<hr>".join(parts)


def _send(email: Row, member: Row, link: str | None) -> None:
    s = get_settings()
    msg = EmailMessage()
    first, second = ("ar", "en") if member["lang"] == "ar" else ("en", "ar")
    msg["Subject"] = f"{email[f'subject_{first}']} | {email[f'subject_{second}']}".replace("\n", " ").replace("\r", " ")
    msg["From"], msg["To"] = s.smtp_from or s.smtp_user, member["email"]
    lines = [b[first] for b in email["blocks"] if b["type"] == "p"]
    msg.set_content("\n\n".join(lines + ([link] if link else [])))
    msg.add_alternative(render_html(email, member, link), subtype="html")
    with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=15) as smtp:
        smtp.starttls(context=ssl.create_default_context())
        if s.smtp_user:
            smtp.login(s.smtp_user, s.smtp_password.get_secret_value())
        smtp.send_message(msg)


def flush(conn: sqlite3.Connection, links: dict[int, str] | None = None) -> None:
    """Deliver queued mail. Call after commit so a slow SMTP server never holds the write lock.

    links maps email id to its URL. It only exists in memory; once this returns the raw token is gone.
    """
    links = links or {}
    for email in fetch_all(conn, "SELECT * FROM emails WHERE delivery='queued' ORDER BY id"):
        # claim it first, two workers could be flushing at once
        if not conn.execute("UPDATE emails SET delivery='sending' WHERE id=? AND delivery='queued'",
                            (email["id"],)).rowcount:
            continue
        email["blocks"] = json.loads(email["body"])
        needs_link = any(b["type"] == "link" for b in email["blocks"])
        state = "failed"
        if not needs_link or email["id"] in links:
            try:
                _send(email, get(conn, "SELECT * FROM members WHERE id=?", (email["member_id"],)), links.get(email["id"]))
                state = "sent"
            except (OSError, smtplib.SMTPException) as exc:
                log.warning("email %s failed: %s", email["id"], type(exc).__name__)
        conn.execute("UPDATE emails SET delivery=? WHERE id=?", (state, email["id"]))


def listing(conn: sqlite3.Connection) -> list[Row]:
    """Outbox and inbox, newest first, with the state of any link that went out."""
    out = fetch_all(conn, """
        SELECT e.*, m.name_ar, m.name_en, m.role_ar, m.role_en, m.email AS address, t.code AS task_code,
               l.expires_at, l.used_at, l.revoked_at, l.opened_at, substr(l.token_hash,1,12) AS hash_prefix
        FROM emails e JOIN members m ON m.id = e.member_id LEFT JOIN tasks t ON t.id = e.task_id
        LEFT JOIN magic_links l ON l.email_id = e.id
        ORDER BY e.created_at DESC, e.id DESC LIMIT 100""")
    ts = iso()
    for e in out:
        e["blocks"] = json.loads(e.pop("body"))
        e["link_state"] = (None if not e["expires_at"] else "used" if e["used_at"] else "revoked" if e["revoked_at"]
                           else "expired" if e["expires_at"] <= ts else "active")
    return out
