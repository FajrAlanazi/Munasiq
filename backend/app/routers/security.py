"""Sign in, sign out, and the audit trail."""
from typing import Any

from fastapi import APIRouter, Depends, Request, Response

from ..auth import COOKIE, Coordinator, Db, Viewer, client_ip, close_session, limit, open_session, role_for_key
from ..config import get_settings
from ..errors import AppError
from ..schemas import AuditOut, LoginIn, Ok, RoleOut, Severity
from ..services import audit_service as audit

router = APIRouter(tags=["security"])


@router.post("/login", response_model=RoleOut, dependencies=[Depends(limit("login"))])
def login(body: LoginIn, request: Request, response: Response, conn: Db) -> Any:
    s = get_settings()
    role = body.demo_role if s.is_demo and body.demo_role else role_for_key(body.key)
    if not role:
        audit.append(conn, "auth.failed", actor=client_ip(request), actor_type="network", severity=Severity.WARNING, target="login")
        raise AppError("wrong_key", 401)
    response.set_cookie(COOKIE, open_session(conn, role), max_age=s.session_ttl_hours * 3600, httponly=True,
                        samesite="strict", secure=s.cookie_secure, path="/")
    audit.append(conn, "auth.login", actor=role, target="dashboard")
    return {"role": role}


@router.post("/logout", response_model=Ok)
def logout(request: Request, response: Response, conn: Db) -> Any:
    close_session(conn, request.cookies.get(COOKIE, ""))
    response.delete_cookie(COOKIE, path="/")
    return Ok()


@router.get("/me", response_model=RoleOut)
def me(who: Viewer) -> Any:
    return {"role": who.role}


@router.get("/audit", response_model=AuditOut)
def audit_trail(conn: Db, who: Coordinator) -> Any:
    return {"chain": audit.verify(conn), "entries": audit.latest(conn)}
