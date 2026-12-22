"""Three ways in for a transcript (demo call, paste, signed webhook) and one way out: minutes."""
import hashlib
import hmac
import sqlite3
import time
from typing import Any, NoReturn

from fastapi import APIRouter, Depends, Request
from pydantic import ValidationError

from ..agent.core import run_tool
from ..auth import Coordinator, Db, Viewer, client_ip, limit
from ..config import get_settings
from ..database import Row, fetch_all, iso
from ..errors import AppError
from ..schemas import CallIn, LineIn, MeetingAccepted, MeetingOut, ScriptLine, Severity, TaskCode, TranscriptIn, Trigger
from ..services import audit_service as audit
from ..services import meeting_service

router = APIRouter(tags=["meetings"])

MAX_CLOCK_SKEW = 300


@router.get("/meetings", response_model=list[MeetingOut])
def list_meetings(conn: Db, who: Viewer) -> Any:
    return [meeting_service.detail(conn, m["id"]) for m in fetch_all(conn, "SELECT id FROM meetings ORDER BY id DESC LIMIT 20")]


@router.get("/meetings/script", response_model=list[ScriptLine])
def call_script(conn: Db, who: Viewer) -> Any:
    return meeting_service.script_lines(conn)


@router.post("/meetings/call", response_model=MeetingOut, dependencies=[Depends(limit("meeting"))])
def finish_call(body: CallIn, conn: Db, who: Coordinator) -> Any:
    lines = meeting_service.script_lines(conn, body.script_lines) + _same_text(body.extra)
    if not lines:
        raise AppError("empty_transcript", 422)
    return _process(conn, ("متابعة تجربة خط 3", "Line 3 pilot check-in"), "call", lines, who.role)


@router.post("/meetings/transcript", response_model=MeetingOut, dependencies=[Depends(limit("meeting"))])
def paste_transcript(body: TranscriptIn, conn: Db, who: Coordinator) -> Any:
    return _process(conn, _title(body), "transcript", _same_text(body.lines), who.role)


@router.post("/meetings/items/{item_id}/plan", response_model=TaskCode, dependencies=[Depends(limit("write"))])
def add_to_plan(item_id: int, conn: Db, who: Coordinator) -> Any:
    return {"code": meeting_service.add_to_plan(conn, item_id, who.role)}


@router.post("/webhooks/meeting", response_model=MeetingAccepted, status_code=202, dependencies=[Depends(limit("webhook"))])
async def meeting_webhook(request: Request, conn: Db) -> Any:
    """X-Munassiq-Signature = hex(hmac_sha256(secret, timestamp + "." + delivery + "." + body))."""
    secret = get_settings().webhook_secret.get_secret_value()
    if not secret:
        raise AppError("webhook_not_configured", 503)
    raw = await request.body()
    timestamp, signature = request.headers.get("x-munassiq-timestamp", ""), request.headers.get("x-munassiq-signature", "")
    delivery = request.headers.get("x-munassiq-delivery", "")[:100]
    expected = hmac.new(secret.encode(), f"{timestamp}.{delivery}.".encode() + raw, hashlib.sha256).hexdigest()
    fresh = timestamp.isascii() and timestamp.isdigit() and abs(time.time() - int(timestamp)) <= MAX_CLOCK_SKEW

    def refuse(code: str, status: int) -> NoReturn:
        audit.append(conn, "webhook.rejected", actor=client_ip(request), actor_type="network", severity=Severity.WARNING,
                     target="meeting webhook", detail={"reason": code})
        raise AppError(code, status)

    if not delivery or not fresh or not hmac.compare_digest(signature.encode(), expected.encode()):
        refuse("bad_signature", 401)
    try:
        body = TranscriptIn.model_validate_json(raw)
    except ValidationError:
        refuse("bad_payload", 422)
    # signature is good, so a repeated id is a replay
    if not conn.execute("INSERT OR IGNORE INTO webhook_deliveries VALUES (?,?)", (delivery, iso())).rowcount:
        refuse("replayed", 409)
    meeting = _process(conn, _title(body), "webhook", _same_text(body.lines), "webhook", "network")
    return {"meeting_id": meeting["id"]}


def _title(body: TranscriptIn) -> tuple[str, str]:
    return body.title or "اجتماع", body.title or "Meeting"


def _same_text(lines: list[LineIn]) -> list[Row]:
    return [{"speaker": x.speaker, "text_ar": x.text, "text_en": x.text} for x in lines]


def _process(conn: sqlite3.Connection, title: tuple[str, str], source: str, lines: list[Row], actor: str,
             actor_type: str = "user") -> Row:
    meeting_id = meeting_service.ingest(conn, title, source, lines, actor, actor_type)
    run_tool(conn, Trigger.MEETING, actor, "extract_meeting_actions", {"meeting_id": meeting_id})
    return meeting_service.detail(conn, meeting_id)
