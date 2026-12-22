"""Application entry point: wiring only. Start with `uvicorn app.main:app --app-dir backend`."""
import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .agent.core import run_tool
from .config import ROOT, get_settings
from .database import load_demo, migrate, session
from .errors import AppError, payload
from .middleware import Hardening, RedactTokens
from .routers import actions, agent, dashboard, meetings, reports, security
from .schemas import ErrorOut, Trigger
from .services.demo_service import replay_activity

log = logging.getLogger("munassiq")
DIST = ROOT / "frontend" / "dist"


def scan_once() -> None:
    with session() as conn:
        run_tool(conn, Trigger.SCHEDULE, "schedule", "scan_bottlenecks", {"send_nudges": True})


async def scan_forever(minutes: int) -> None:
    """The autonomous part: look at the plan every so often and nudge whoever is slipping."""
    while True:
        await asyncio.sleep(minutes * 60)
        try:
            await asyncio.to_thread(scan_once)
        except Exception:
            log.exception("scheduled scan failed")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    s = get_settings()
    with session() as conn:
        migrate(conn)
        if s.is_demo and load_demo(conn):
            replay_activity(conn)
    logging.getLogger("uvicorn.access").addFilter(RedactTokens())
    log.info("ready in %s mode, model provider: %s", s.app_mode, s.llm_provider)
    job = asyncio.create_task(scan_forever(s.sweep_minutes)) if s.sweep_minutes else None
    yield
    if job:
        job.cancel()


def add_error_handlers(app: FastAPI) -> None:
    """Every failure leaves as {"detail": code, "message": text}, whatever raised it."""

    @app.exception_handler(AppError)
    async def expected(_: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(payload(exc.code), exc.status)

    @app.exception_handler(HTTPException)
    async def http(_: Request, exc: HTTPException) -> JSONResponse:
        code = {404: "not_found", 405: "not_allowed"}.get(exc.status_code, str(exc.detail))
        return JSONResponse(payload(code), exc.status_code, headers=exc.headers)

    @app.exception_handler(RequestValidationError)
    async def invalid(_: Request, exc: RequestValidationError) -> JSONResponse:
        # field names only. The default handler echoes the submitted value, which could be a token
        return JSONResponse(payload("invalid_input", [str(e["loc"][-1]) for e in exc.errors()]), 422)

    @app.exception_handler(Exception)
    async def crashed(request: Request, exc: Exception) -> JSONResponse:
        log.error("%s %s failed", request.method, RedactTokens.scrub(request.url.path), exc_info=exc)
        return JSONResponse(payload("server_error"), 500)


def serve_frontend(app: FastAPI) -> None:
    if (DIST / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def page(path: str) -> FileResponse:
        if path.startswith("api/") or not (DIST / "index.html").is_file():
            raise AppError("not_found", 404)
        # fixed list, never a path built from the request
        return FileResponse(DIST / (path if path in ("favicon.svg", "theme.js") else "index.html"))


def create_app() -> FastAPI:
    s = get_settings()
    # no /docs: it pulls scripts from a CDN and lists every endpoint for free
    app = FastAPI(title="Munassiq", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(CORSMiddleware, allow_origins=s.origins, allow_credentials=True,
                       allow_methods=["GET", "POST"], allow_headers=["Content-Type"])
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=s.hosts)
    app.add_middleware(Hardening)
    add_error_handlers(app)
    for module in (security, dashboard, agent, actions, meetings, reports):
        app.include_router(module.router, prefix="/api", responses={"4XX": {"model": ErrorOut}})
    serve_frontend(app)
    return app


app = create_app()
