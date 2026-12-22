"""Overview figures, the team directory, and clearing a blocker."""
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends

from ..auth import Coordinator, Db, Viewer, limit
from ..config import get_settings
from ..database import fetch_all
from ..schemas import ConfigOut, DirectoryOut, Ok, OverviewOut, Priority, Role
from ..services import kpi_service, task_service
from ..services.kpi_service import Filters

router = APIRouter(tags=["dashboard"])


@router.get("/config", response_model=ConfigOut)
def public_config() -> Any:
    """Read before sign-in. The frontend also uses it to tell whether a server is there at all."""
    s = get_settings()
    return {"demo": s.is_demo, "provider": "demo" if s.llm_provider == "demo" else "hosted"}


def slicers(phase: int | None = None, member: int | None = None, priority: Priority | None = None,
            weeks: Literal["4", "8"] | None = None) -> Filters:
    return Filters(phase, member, priority, int(weeks) if weeks else None)


@router.get("/overview", response_model=OverviewOut)
def overview(conn: Db, who: Viewer, filters: Annotated[Filters, Depends(slicers)]) -> Any:
    return kpi_service.overview(conn, filters)


@router.get("/directory", response_model=DirectoryOut)
def directory(conn: Db, who: Viewer) -> Any:
    members = fetch_all(conn, "SELECT * FROM members WHERE active=1 ORDER BY id")
    if who.role is not Role.COORDINATOR:
        for m in members:
            name, _, domain = m["email"].partition("@")
            m["email"] = f"{name[0]}***@{domain}"
    return {"members": members, "phases": fetch_all(conn, "SELECT * FROM workstreams ORDER BY id"),
            "tasks": kpi_service.load_tasks(conn)}


@router.post("/tasks/{task_id}/unblock", response_model=Ok, dependencies=[Depends(limit("write"))])
def unblock(task_id: int, conn: Db, who: Coordinator) -> Any:
    task_service.unblock(conn, task_id, actor=who.role)
    return Ok()
