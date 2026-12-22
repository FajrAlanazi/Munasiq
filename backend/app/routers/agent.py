"""Chat with the agent, and the scan button."""
import json
from typing import Any

from fastapi import APIRouter, Depends

from ..agent import core
from ..auth import Coordinator, Db, Viewer, limit
from ..database import fetch_all, iso, transaction
from ..schemas import ChatIn, ChatMessageOut, ChatOut, ToolResult, Trigger

router = APIRouter(tags=["agent"])


@router.get("/chat", response_model=list[ChatMessageOut])
def history(conn: Db, who: Viewer) -> Any:
    """Each role has its own thread."""
    messages = fetch_all(conn, "SELECT c.*, r.title_ar AS report_ar, r.title_en AS report_en, r.lang AS report_lang "
                               "FROM chat_messages c LEFT JOIN reports r ON r.id=c.report_id "
                               "WHERE actor=? ORDER BY c.id DESC LIMIT 60", (who.role,))
    for m in messages:
        m["trace"] = json.loads(m["trace"])
    return messages[::-1]


@router.post("/chat", response_model=ChatOut, dependencies=[Depends(limit("chat"))])
def chat(body: ChatIn, conn: Db, who: Viewer) -> Any:
    answer = core.chat(conn, who.role, body.message, body.lang)
    trace = json.dumps([s.model_dump(mode="json") for s in answer.trace], ensure_ascii=False)
    sql = "INSERT INTO chat_messages (role,text_ar,text_en,trace,report_id,blocked,actor,created_at) VALUES (?,?,?,?,?,?,?,?)"
    with transaction(conn):
        conn.execute(sql, ("user", body.message, body.message, "[]", None, answer.blocked, who.role, iso()))
        conn.execute(sql, ("assistant", answer.ar, answer.en, trace, answer.report and answer.report.id, answer.blocked,
                           who.role, iso()))
    return answer


@router.post("/agent/sweep", response_model=ToolResult, dependencies=[Depends(limit("chat"))])
def scan_now(conn: Db, who: Coordinator) -> Any:
    return core.run_tool(conn, Trigger.COORDINATOR_CHAT, who.role, "scan_bottlenecks", {"send_nudges": True, "max_nudges": 3})
