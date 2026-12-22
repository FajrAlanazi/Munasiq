"""HTTP hardening that applies to every response, plus the access-log filter."""
import logging
import re

from starlette.datastructures import Headers, MutableHeaders
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import get_settings
from .errors import payload

MAX_BODY = 256 * 1024

SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; "
        "connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    # magic links live in the path, so never hand the URL to another site
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "microphone=(self), camera=(), geolocation=(), payment=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
}


class Hardening:
    """Security headers, body size cap and a same-origin check on writes."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        settings, headers, path = get_settings(), Headers(scope=scope), scope["path"]
        seen = 0

        async def send_hardened(message: Message) -> None:
            if message["type"] == "http.response.start":
                out = MutableHeaders(scope=message)
                for k, v in SECURITY_HEADERS.items():
                    out[k] = v
                if settings.cookie_secure:
                    out["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
                if path.startswith(("/api", "/action")):
                    out["Cache-Control"] = "no-store"
            await send(message)

        async def receive_capped() -> Message:
            # counts real bytes, a chunked request has no Content-Length to check
            nonlocal seen
            message = await receive()
            seen += len(message.get("body", b""))
            if seen > MAX_BODY:
                raise HTTPException(413, "body_too_large")
            return message

        async def reject(status: int, code: str) -> None:
            await JSONResponse(payload(code), status)(scope, receive, send_hardened)

        length = headers.get("content-length", "0")
        if not length.isdigit() or int(length) > MAX_BODY:
            return await reject(413, "body_too_large")
        if scope["method"] not in ("GET", "HEAD", "OPTIONS") and not path.startswith("/api/webhooks/"):
            origin = headers.get("origin")
            allowed = {*settings.origins, settings.public_url.rstrip("/")}
            if (origin and origin not in allowed) or headers.get("sec-fetch-site") == "cross-site":
                return await reject(403, "bad_origin")
        await self.app(scope, receive_capped, send_hardened)


class RedactTokens(logging.Filter):
    """Keeps raw magic tokens out of the access log."""
    _rx = re.compile(r"/action/[\w-]+")

    @classmethod
    def scrub(cls, text: str) -> str:
        return cls._rx.sub("/action/[redacted]", text)

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            record.args = tuple(self.scrub(a) if isinstance(a, str) else a
                                for a in record.args)
        return True
