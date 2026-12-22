"""Outgoing email and the one-click page behind a magic link.

The two /action routes take the token in the body, so it stays out of URLs and access logs. They need
no session: the token is the permission, for one task.
"""
import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, Request

from ..auth import Coordinator, Db, client_ip, limit
from ..config import get_settings
from ..errors import AppError, LinkError, PolicyDenied, StateError
from ..schemas import ActionCard, ActionResult, Created, EmailOut, LinkActionIn, LinkPath, SendEmailIn, Severity, TokenIn
from ..services import audit_service as audit
from ..services import email_service, magic_link_service

router = APIRouter(tags=["actions"])


@router.get("/emails", response_model=list[EmailOut])
def emails(conn: Db, who: Coordinator) -> Any:
    return email_service.listing(conn)


@router.post("/emails", response_model=Created, dependencies=[Depends(limit("write"))])
def send_email(body: SendEmailIn, conn: Db, who: Coordinator) -> Any:
    if body.kind == "message":
        return {"id": magic_link_service.send_message(conn, body.member_id, body.note, actor=who.role)}
    if not body.task_id:
        raise AppError("task_required", 422)
    try:
        return {"id": magic_link_service.send(conn, body.member_id, body.task_id, kind=body.kind, note=body.note, actor=who.role)}
    except PolicyDenied as denied:
        audit.append(conn, "policy.recipient_blocked", actor=who.role, severity=Severity.WARNING, target="email panel",
                     detail={"reason": denied.code})
        raise


@router.post("/emails/{email_id}/demo-link", response_model=LinkPath, dependencies=[Depends(limit("write"))])
def open_as_recipient(email_id: int, conn: Db, who: Coordinator) -> Any:
    """Demo only: it lets a coordinator act as a team member, which must not exist in live mode."""
    if not get_settings().is_demo:
        raise AppError("not_found", 404)
    return {"path": f"/action/{magic_link_service.swap_for_demo(conn, email_id, who.role)}"}


@router.post("/action/open", response_model=ActionCard, dependencies=[Depends(limit("action"))])
def open_link(body: TokenIn, request: Request, conn: Db) -> Any:
    try:
        return magic_link_service.card(conn, body.token)
    except LinkError as exc:
        _record_rejection(conn, request, exc)
        raise


@router.post("/action/submit", response_model=ActionResult, dependencies=[Depends(limit("action"))])
def submit(body: LinkActionIn, request: Request, conn: Db) -> Any:
    try:
        magic_link_service.act(conn, body.token, body.action, body.note)
    except (LinkError, StateError) as exc:
        _record_rejection(conn, request, exc)
        raise
    return {"action": body.action}


def _record_rejection(conn: sqlite3.Connection, request: Request, exc: AppError) -> None:
    audit.append(conn, "link.rejected", actor=client_ip(request), actor_type="network", severity=Severity.WARNING,
                 target="action", detail={"reason": exc.code.removeprefix("link_")})
