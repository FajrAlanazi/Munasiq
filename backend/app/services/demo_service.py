"""Gives a fresh demo some history by running real actions through the real code paths."""
import sqlite3

from ..agent.core import run_tool
from ..database import demo_time, transaction
from ..schemas import Severity, Trigger
from . import audit_service as audit
from . import email_service as mailer
from . import magic_link_service as links
from . import meeting_service as meetings
from .email_service import p


def replay_activity(conn: sqlite3.Connection) -> None:
    """A blocker raised last week, a couple of bad sign-ins, one meeting and one nudge."""
    title = ("عائق في PM-103: ربط بوابة خط 3 بالشبكة الصناعية", "Blocker in PM-103: Connect the line 3 gateway to the plant network")
    stranger = "203.0.113.44"
    with transaction(conn):
        audit.append(conn, "auth.login", actor="coordinator", target="dashboard", ts=demo_time(-5, 5))
        audit.append(conn, "task.status_changed", actor="Yasser Alzahrani", actor_type="member", target="PM-103",
                     detail={"from": "in_progress", "to": "blocked"}, ts=demo_time(-5))
        mailer.store(conn, 6, "blocker_raised", title,
                     [p("أبلغ ياسر الزهراني عن عائق يوقف المهمة: البوابة تفقد البيانات عند تشغيل محرك السير.",
                        "Yasser Alzahrani reported a blocker: the gateway drops data when the conveyor motor starts.")],
                     task_id=3, direction="in", ts=demo_time(-5))
        mailer.store(conn, 1, "blocker_alert", title,
                     [p("أبلغ ياسر الزهراني عن عائق في «ربط بوابة خط 3 بالشبكة الصناعية». عدد المهام التي تنتظرها: 1.",
                        "Yasser Alzahrani reported a blocker on “Connect the line 3 gateway to the plant network”. Tasks waiting on it: 1.")],
                     task_id=3, ts=demo_time(-5, 9, 1))
        audit.append(conn, "auth.failed", actor=stranger, actor_type="network", severity=Severity.WARNING, target="login",
                     ts=demo_time(-2, 2, 14))
        audit.append(conn, "link.rejected", actor=stranger, actor_type="network", severity=Severity.WARNING, target="action",
                     detail={"reason": "invalid"}, ts=demo_time(-2, 2, 15))
    meeting_id = meetings.ingest(conn, ("متابعة تجربة خط 3", "Line 3 pilot check-in"), "call", meetings.script_lines(conn), "coordinator")
    run_tool(conn, Trigger.MEETING, "coordinator", "extract_meeting_actions", {"meeting_id": meeting_id})
    links.send(conn, 2, 7)
