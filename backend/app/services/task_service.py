"""Task state changes. Each one updates history, writes audit, and lets the right people know."""
import sqlite3

from ..database import Row, fetch_all, fetch_one, iso, transaction
from ..errors import StateError
from . import audit_service as audit
from . import email_service as mailer
from . import kpi_service as kpi
from .email_service import p


def _get(conn: sqlite3.Connection, task_id: int) -> Row:
    task = fetch_one(conn, "SELECT t.*, m.name_ar, m.name_en FROM tasks t JOIN members m ON m.id=t.assignee_id WHERE t.id=?",
                     (task_id,))
    if not task:
        raise StateError("unknown_task", 404)
    return task


def _coordinators(conn: sqlite3.Connection) -> list[Row]:
    return fetch_all(conn, "SELECT id FROM members WHERE is_coordinator=1 AND active=1")


def _changed(conn: sqlite3.Connection, t: Row, status: str, progress: int, actor: str, actor_type: str) -> None:
    kpi.record(conn, t["id"], status, progress)
    audit.append(conn, "task.status_changed", actor=actor, actor_type=actor_type, target=t["code"],
                 detail={"from": t["status"], "to": status})


def complete(conn: sqlite3.Connection, task_id: int, *, actor: str, actor_type: str) -> None:
    t = _get(conn, task_id)
    if t["status"] == "done":
        raise StateError("already_done")
    with transaction(conn):
        conn.execute("UPDATE tasks SET status='done', progress=100, completed_at=?, blocker_ar=NULL, blocker_en=NULL, "
                     "blocked_at=NULL WHERE id=?", (iso(), task_id))
        conn.execute("UPDATE blockers SET resolved_at=? WHERE task_id=? AND resolved_at IS NULL", (iso(), task_id))
        _changed(conn, t, "done", 100, actor, actor_type)
        subject = (f"اكتملت {t['code']}: {t['title_ar']}", f"{t['code']} completed: {t['title_en']}")
        mailer.store(conn, t["assignee_id"], "task_done", subject,
                     [p(f"أكد {t['name_ar']} اكتمال المهمة.", f"{t['name_en']} confirmed the task is complete.")],
                     task_id=task_id, direction="in")
        for d in fetch_all(conn, "SELECT * FROM tasks WHERE depends_on=? AND status!='done'", (task_id,)):
            mailer.store(conn, d["assignee_id"], "dependency_cleared",
                         (f"يمكنك البدء في {d['code']}", f"You can start {d['code']}"),
                         [p(f"اكتملت {t['code']} التي كانت «{d['title_ar']}» تنتظرها.",
                            f"{t['code']} is complete, so “{d['title_en']}” is no longer waiting on it.")], task_id=d["id"])


def block(conn: sqlite3.Connection, task_id: int, *, actor: str, actor_type: str) -> None:
    t = _get(conn, task_id)
    if t["status"] in ("blocked", "done"):
        raise StateError("already_" + t["status"])
    with transaction(conn):
        conn.execute("UPDATE tasks SET status='blocked', blocked_at=?, blocker_ar=NULL, blocker_en=NULL WHERE id=?",
                     (iso(), task_id))
        conn.execute("INSERT INTO blockers (task_id, opened_at) VALUES (?,?)", (task_id, iso()))
        _changed(conn, t, "blocked", t["progress"], actor, actor_type)
        subject = (f"عائق في {t['code']}: {t['title_ar']}", f"Blocker in {t['code']}: {t['title_en']}")
        mailer.store(conn, t["assignee_id"], "blocker_raised", subject,
                     [p(f"أبلغ {t['name_ar']} عن عائق يوقف المهمة.", f"{t['name_en']} reported a blocker that stops the task.")],
                     task_id=task_id, direction="in")
        waiting = conn.execute("SELECT count(*) FROM tasks WHERE depends_on=? AND status!='done'", (task_id,)).fetchone()[0]
        for c in _coordinators(conn):
            mailer.store(conn, c["id"], "blocker_alert", subject,
                         [p(f"أبلغ {t['name_ar']} عن عائق في «{t['title_ar']}». عدد المهام التي تنتظرها: {waiting}.",
                            f"{t['name_en']} reported a blocker on “{t['title_en']}”. Tasks waiting on it: {waiting}.")],
                         task_id=task_id)


def blocker_note(conn: sqlite3.Connection, task_id: int, note: str, *, actor: str, actor_type: str) -> None:
    t = _get(conn, task_id)
    if t["status"] != "blocked":
        raise StateError("not_blocked")
    if not note:
        return
    with transaction(conn):
        conn.execute("UPDATE tasks SET blocker_ar=?, blocker_en=? WHERE id=?", (note, note, task_id))
        mailer.store(conn, t["assignee_id"], "blocker_note",
                     (f"تفاصيل العائق في {t['code']}", f"Blocker details for {t['code']}"), [p(note, note)],
                     task_id=task_id, direction="in")
        audit.append(conn, "task.note_added", actor=actor, actor_type=actor_type, target=t["code"])


def unblock(conn: sqlite3.Connection, task_id: int, *, actor: str, actor_type: str = "user") -> None:
    t = _get(conn, task_id)
    if t["status"] != "blocked":
        raise StateError("not_blocked")
    with transaction(conn):
        conn.execute("UPDATE tasks SET status='in_progress', blocker_ar=NULL, blocker_en=NULL, blocked_at=NULL WHERE id=?",
                     (task_id,))
        conn.execute("UPDATE blockers SET resolved_at=? WHERE task_id=? AND resolved_at IS NULL", (iso(), task_id))
        _changed(conn, t, "in_progress", t["progress"], actor, actor_type)
        mailer.store(conn, t["assignee_id"], "blocker_cleared",
                     (f"زال العائق عن {t['code']}", f"Blocker cleared on {t['code']}"),
                     [p(f"أُزيل العائق عن «{t['title_ar']}» ويمكنك المتابعة.",
                        f"The blocker on “{t['title_en']}” is cleared, you can carry on.")], task_id=task_id)
    mailer.flush(conn)
