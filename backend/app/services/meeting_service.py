"""Transcripts in, minutes out.

Lines are screened as they are stored. The rules in `extract` cover offline use; with a hosted model
the agent tool asks it instead and falls back to these if the answer does not validate.
"""
import re
import sqlite3
from datetime import date, timedelta

from ..agent.guardrails import fold, screen
from ..database import Row, fetch_all, fetch_one, get, iso, today, transaction
from ..demo_data import CALL_SCRIPT
from ..errors import AppError
from ..schemas import ActionItem, Decision, Minutes, Severity
from . import audit_service as audit
from . import email_service as mailer
from . import kpi_service as kpi
from .email_service import bullets, p
from .text import day_ar, day_en

_DAYS = {"monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3, "friday": 4, "saturday": 5, "sunday": 6,
         "الاثنين": 0, "الثلاثاء": 1, "الاربعاء": 2, "الخميس": 3, "الجمعه": 4, "السبت": 5, "الاحد": 6}
_DECISION = re.compile(r"\b(we (have )?(decided|agreed)|approved|decision)\b|(قررنا|تقرر|اتفقنا|تم الاعتماد|اعتمدنا|معتمد)")
_ACTION = re.compile(r"\b(i will|i'll|i’ll|action item|needs? to|will (send|add|fix|prepare|finish|review|update))\b"
                     r"|(^|\s)(سوف |ساقوم|مطلوب من|سا(?!ع|بق|ري|ل|حه|دس|خن|هم)[\u0621-\u064a]{3,})")


def parse_due(text: str, base: date) -> date | None:
    text = fold(text)
    m = re.search(r"\b(20\d\d)-(\d\d)-(\d\d)\b", text)
    if m:
        try:
            return date(*map(int, m.groups()))
        except ValueError:
            return None
    if re.search(r"\btomorrow\b|(^|\s)غدا", text):
        return base + timedelta(days=1)
    for name, wd in _DAYS.items():
        if re.search(rf"(^|\W){name}(\W|$)", text):
            return base + timedelta(days=(wd - base.weekday()) % 7 or 7)
    return None


def _owner(line: Row, members: list[Row]) -> int | None:
    # first person wins ("I will..."), otherwise whoever is named in the sentence
    text = fold(f"{line['text_en']} {line['text_ar']}")
    speaker: int | None = line["member_id"]
    if re.search(r"\b(i will|i'll|i’ll)\b", text) or re.search(r"(^|\s)(سوف ا|سا[\u0621-\u064a])", text):
        return speaker
    for m in members:
        if re.search(rf"\b{re.escape(m['name_en'].split()[0].lower())}\b", text) or fold(m["name_ar"]).split()[0] in text.split():
            return int(m["id"])
    return speaker


def script_lines(conn: sqlite3.Connection, upto: int | None = None) -> list[Row]:
    """The simulated call as transcript lines."""
    names = {m["id"]: m for m in fetch_all(conn, "SELECT id, name_ar, name_en FROM members")}
    guest = {"name_ar": "ضيف خارجي", "name_en": "External guest"}
    return [{"member_id": mid, "speaker": who["name_en"], "name_ar": who["name_ar"], "name_en": who["name_en"], "text_ar": ar, "text_en": en}
            for mid, ar, en in CALL_SCRIPT[:upto] for who in [names.get(mid, guest) if mid else guest]]


def extract(lines: list[Row], members: list[Row], base: date) -> Minutes:
    minutes = Minutes()
    for line in lines:
        text = fold(f"{line['text_en']}\n{line['text_ar']}")
        if len(line["text_ar"]) < 3 or len(line["text_en"]) < 3:
            continue
        both = {"text_ar": line["text_ar"][:400], "text_en": line["text_en"][:400]}
        if _DECISION.search(text) and len(minutes.decisions) < 20:
            minutes.decisions.append(Decision(**both))
        elif _ACTION.search(text) and len(minutes.actions) < 20:
            minutes.actions.append(ActionItem(**both, owner_id=_owner(line, members),
                                              due_date=parse_due(line["text_en"], base) or parse_due(line["text_ar"], base)))
    return minutes


def ingest(conn: sqlite3.Connection, title: tuple[str, str], source: str, lines: list[Row], actor: str,
           actor_type: str = "user") -> int:
    """Stores a transcript. Lines that look like instructions to the agent are kept for review but quarantined."""
    by_name = {}
    members = fetch_all(conn, "SELECT * FROM members WHERE active=1")
    for m in members:
        by_name.update({fold(m["name_ar"]): m["id"], fold(m["name_en"]): m["id"]})
    ids = {m["id"] for m in members}
    with transaction(conn):
        titles = [screen(t, 160) for t in title]
        safe = [v.text if v.text and not v.suspicious else d for v, d in zip(titles, ("اجتماع", "Meeting"), strict=True)]
        meeting_id = conn.execute("INSERT INTO meetings (title_ar,title_en,source,created_at) VALUES (?,?,?,?)",
                                  (*safe, source, iso())).lastrowid or 0
        for line in lines:
            ar, en = screen(line["text_ar"], 1000), screen(line["text_en"], 1000)
            speaker = screen(line["speaker"], 80)
            member_id = line.get("member_id") if line.get("member_id") in ids else by_name.get(fold(speaker.text))
            findings = sorted({*ar.findings, *en.findings, *speaker.findings})
            conn.execute("INSERT INTO meeting_lines (meeting_id,member_id,speaker,text_ar,text_en,quarantined) VALUES (?,?,?,?,?,?)",
                         (meeting_id, member_id, speaker.text or "?", ar.text, en.text, bool(findings)))
            if findings:
                audit.append(conn, "guard.transcript_quarantined", actor=speaker.text or "unknown", actor_type="external",
                             severity=Severity.CRITICAL, target=f"meeting {meeting_id}",
                             detail={"findings": findings, "excerpt": en.text[:120]})
        audit.append(conn, "meeting.received", actor=actor, actor_type=actor_type, target=f"meeting {meeting_id}",
                     detail={"source": source, "lines": len(lines)})
    return meeting_id


def clean_lines(conn: sqlite3.Connection, meeting_id: int) -> list[Row]:
    return fetch_all(conn, "SELECT * FROM meeting_lines WHERE meeting_id=? AND quarantined=0 ORDER BY id", (meeting_id,))


def save_minutes(conn: sqlite3.Connection, meeting_id: int, minutes: Minutes) -> Row:
    """Stores the minutes and emails them, in both languages, to every member who spoke."""
    members = {m["id"]: m for m in fetch_all(conn, "SELECT * FROM members WHERE active=1")}
    meeting = get(conn, "SELECT * FROM meetings WHERE id=?", (meeting_id,))
    with transaction(conn):
        # added-to-plan items stay, everything else is replaced when minutes are re-run
        conn.execute("DELETE FROM meeting_items WHERE meeting_id=? AND task_id IS NULL", (meeting_id,))
        for d in minutes.decisions:
            conn.execute("INSERT INTO meeting_items (meeting_id,kind,text_ar,text_en) VALUES (?,'decision',?,?)",
                         (meeting_id, d.text_ar, d.text_en))
        for a in minutes.actions:
            conn.execute("INSERT INTO meeting_items (meeting_id,kind,text_ar,text_en,owner_id,due_date) VALUES (?,'action',?,?,?,?)",
                         (meeting_id, a.text_ar, a.text_en, a.owner_id if a.owner_id in members else None,
                          a.due_date.isoformat() if a.due_date else None))
        conn.execute("UPDATE meetings SET status='processed', processed_at=? WHERE id=?", (iso(), meeting_id))

        def owned(a: ActionItem) -> tuple[str, str]:
            o = members.get(a.owner_id)
            ar = f"{o['name_ar']}: {a.text_ar}" if o else a.text_ar
            en = f"{o['name_en']}: {a.text_en}" if o else a.text_en
            return (f"{ar} ({day_ar(a.due_date)})", f"{en} ({day_en(a.due_date)})") if a.due_date else (ar, en)

        blocks = [p("القرارات", "Decisions"), bullets([(d.text_ar, d.text_en) for d in minutes.decisions]),
                  p("بنود العمل", "Action items"), bullets([owned(a) for a in minutes.actions])]
        attended = fetch_all(conn, "SELECT DISTINCT member_id AS id FROM meeting_lines WHERE meeting_id=? AND member_id IS NOT NULL",
                        (meeting_id,))
        for person in attended:
            mailer.store(conn, person["id"], "minutes",
                         (f"محضر: {meeting['title_ar']}", f"Minutes: {meeting['title_en']}"), blocks)
    mailer.flush(conn)
    return {"meeting_id": meeting_id, "decisions": len(minutes.decisions), "actions": len(minutes.actions),
            "emailed": len(attended)}


def detail(conn: sqlite3.Connection, meeting_id: int) -> Row:
    m = get(conn, "SELECT * FROM meetings WHERE id=?", (meeting_id,))
    m["lines"] = fetch_all(conn, "SELECT l.*, m.name_ar, m.name_en FROM meeting_lines l LEFT JOIN members m ON m.id=l.member_id "
                                "WHERE l.meeting_id=? ORDER BY l.id", (meeting_id,))
    m["items"] = fetch_all(conn, "SELECT i.*, m.name_ar, m.name_en, t.code AS task_code FROM meeting_items i "
                                "LEFT JOIN members m ON m.id=i.owner_id LEFT JOIN tasks t ON t.id=i.task_id "
                                "WHERE i.meeting_id=? ORDER BY i.id", (meeting_id,))
    return m


def add_to_plan(conn: sqlite3.Connection, item_id: int, actor: str) -> str:
    """A person has to press the button for this one. The agent can suggest work, not create it."""
    with transaction(conn):
        item = fetch_one(conn, "SELECT * FROM meeting_items WHERE id=? AND kind='action' AND task_id IS NULL", (item_id,))
        if not item or not item["owner_id"]:
            raise AppError("item_not_available", 409)
        nxt = conn.execute("SELECT max(id) FROM tasks").fetchone()[0] + 1
        phase = fetch_one(conn, "SELECT workstream_id AS id, count(*) n FROM tasks WHERE assignee_id=? GROUP BY 1 ORDER BY n DESC",
                    (item["owner_id"],)) or get(conn, "SELECT id FROM workstreams LIMIT 1")
        code = f"PM-{100 + nxt}"
        due = max(item["due_date"] or (today() + timedelta(days=7)).isoformat(), today().isoformat())
        conn.execute("INSERT INTO tasks (id,code,title_ar,title_en,workstream_id,assignee_id,priority,status,start_date,due_date,effort_days) "
                     "VALUES (?,?,?,?,?,?,'medium','todo',?,?,2)",
                     (nxt, code, item["text_ar"][:200], item["text_en"][:200], phase["id"], item["owner_id"],
                      today().isoformat(), due))
        kpi.record(conn, nxt, "todo", 0)
        conn.execute("UPDATE meeting_items SET task_id=? WHERE id=?", (nxt, item_id))
        audit.append(conn, "task.created", actor=actor, target=code, detail={"from": f"meeting {item['meeting_id']}"})
    return code
