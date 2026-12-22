"""Who is calling and how often: sessions, roles and rate limits.

Access is by one shared key per role. A session is a random token in an HttpOnly cookie, and the
database only holds its hash, same as magic links.
"""
import hashlib
import hmac
import secrets
import sqlite3
import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from typing import Annotated

from fastapi import Depends, HTTPException, Request

from .config import get_settings
from .database import fetch_one, get_db, iso, now, session
from .errors import AppError
from .schemas import Role, Severity
from .services import audit_service as audit

COOKIE = "munassiq_session"
RANK = {Role.VIEWER: 1, Role.COORDINATOR: 2}

Db = Annotated[sqlite3.Connection, Depends(get_db)]


@dataclass(frozen=True)
class Principal:
    role: Role


# --- sessions ---

def sha256(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def role_for_key(key: str) -> Role | None:
    """Compares against every configured key, so timing says nothing about which one was close."""
    s, role = get_settings(), None
    for name, secret in ((Role.COORDINATOR, s.coordinator_key), (Role.VIEWER, s.viewer_key)):
        expected = secret.get_secret_value()
        if expected and hmac.compare_digest(sha256(key), sha256(expected)):
            role = role or name
    return role


def open_session(conn: sqlite3.Connection, role: Role) -> str:
    token = secrets.token_urlsafe(32)
    conn.execute("DELETE FROM sessions WHERE expires_at < ?", (iso(),))
    conn.execute("INSERT INTO sessions VALUES (?,?,?)",
                 (sha256(token), role, iso(now() + timedelta(hours=get_settings().session_ttl_hours))))
    return token


def close_session(conn: sqlite3.Connection, token: str) -> None:
    conn.execute("DELETE FROM sessions WHERE token_hash=?", (sha256(token),))


def current(request: Request, conn: Db) -> Principal:
    token = request.cookies.get(COOKIE, "")
    row = fetch_one(conn, "SELECT role FROM sessions WHERE token_hash=? AND expires_at > ?", (sha256(token), iso()))
    if not row:
        raise AppError("sign_in_required", 401)
    return Principal(Role(row["role"]))


def require(role: Role) -> Callable[[Principal], Principal]:
    """Dependency that lets this role and anything above it through."""
    def dependency(who: Annotated[Principal, Depends(current)]) -> Principal:
        if RANK[who.role] < RANK[role]:
            raise AppError("not_allowed", 403)
        return who
    return dependency


Viewer = Annotated[Principal, Depends(require(Role.VIEWER))]
Coordinator = Annotated[Principal, Depends(require(Role.COORDINATOR))]


# --- rate limits ---

# (requests, seconds)
LIMITS: dict[str, tuple[int, int]] = {
    "login": (10, 300),
    "action": (20, 60),
    "chat": (20, 60),
    "meeting": (10, 60),
    "webhook": (30, 60),
    "write": (60, 60),
}


class SlidingWindow:
    """Counts hits per bucket and caller. Lives in memory, so each worker process has its own."""

    def __init__(self) -> None:
        self._hits: dict[tuple[str, str], deque[float]] = {}
        self._reported: dict[tuple[str, str], float] = {}
        self._lock = threading.Lock()

    def hit(self, bucket: str, who: str) -> tuple[bool, int, bool]:
        """Returns (allowed, retry_after, first_rejection_in_window)."""
        limit, window = LIMITS[bucket]
        t, key = time.monotonic(), (bucket, who)
        with self._lock:
            if len(self._hits) > 10_000:
                self._hits = {k: q for k, q in self._hits.items() if q and q[-1] > t - 600}
            q = self._hits.setdefault(key, deque())
            while q and q[0] <= t - window:
                q.popleft()
            if len(q) < limit:
                q.append(t)
                return True, 0, False
            first = self._reported.get(key, -1e9) < t - window
            if first:
                self._reported[key] = t
            return False, int(q[0] + window - t) + 1, first

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()
            self._reported.clear()


limiter = SlidingWindow()


def client_ip(request: Request) -> str:
    # X-Forwarded-For is ignored on purpose, anyone can send it. Behind a proxy use uvicorn --forwarded-allow-ips
    return request.client.host if request.client else "unknown"


def limit(bucket: str) -> Callable[[Request], None]:
    def dependency(request: Request) -> None:
        ip = client_ip(request)
        ok, retry, first = limiter.hit(bucket, ip)
        if ok:
            return
        if first:  # one row per window, a flood shouldn't also fill the audit table
            with session() as conn:
                audit.append(conn, "rate.limited", actor=ip, actor_type="network", severity=Severity.WARNING, target=bucket)
        raise HTTPException(429, "rate_limited", headers={"Retry-After": str(retry)})
    return dependency
