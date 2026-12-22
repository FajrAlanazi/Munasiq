"""Create reports and download them as Word files."""
import json
from typing import Any

from fastapi import APIRouter, Depends, Response

from ..agent.guardrails import record_injection, screen
from ..auth import Coordinator, Db, Viewer, limit
from ..database import Row, fetch_all, fetch_one
from ..errors import AppError
from ..schemas import Lang, ReportIn, ReportKind, ReportOut, ReportRef
from ..services import audit_service as audit
from ..services import docx_service, report_service
from ..services.kpi_service import Filters

router = APIRouter(tags=["reports"])

DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


@router.get("/reports", response_model=list[ReportOut])
def list_reports(conn: Db, who: Viewer) -> Any:
    return fetch_all(conn, "SELECT id, kind, lang, title_ar, title_en, created_at FROM reports ORDER BY id DESC LIMIT 30")


@router.post("/reports", response_model=ReportRef, dependencies=[Depends(limit("write"))])
def create_report(body: ReportIn, conn: Db, who: Coordinator) -> Any:
    settings: Row = {"kind": body.kind}
    if body.kind is ReportKind.CUSTOM:
        verdict = screen(body.prompt, 500)
        if verdict.suspicious:
            record_injection(conn, verdict, actor=who.role, where="report prompt")
            raise AppError("prompt_rejected", 422)
        members = fetch_all(conn, "SELECT id, name_ar, name_en FROM members")
        settings = report_service.plan_from_prompt(verdict.text, members)
    filters = Filters(body.phase, body.member, body.priority, body.weeks)
    return report_service.build(conn, lang=body.lang, filters=filters, actor=who.role, **settings)


@router.get("/reports/{report_id}/docx", response_class=Response)
def download_report(report_id: int, conn: Db, who: Viewer, lang: Lang | None = None) -> Response:
    r = fetch_one(conn, "SELECT * FROM reports WHERE id=?", (report_id,))
    if not r:
        raise AppError("not_found", 404)
    language = lang or r["lang"]
    data = docx_service.render({**json.loads(r["payload"]), "title_ar": r["title_ar"], "title_en": r["title_en"]}, language)
    audit.append(conn, "report.downloaded", actor=who.role, target=r["title_en"], detail={"lang": language})
    name = f"munassiq-{r['kind']}-{r['created_at'][:10]}-{language}.docx"
    return Response(data, media_type=DOCX, headers={"Content-Disposition": f'attachment; filename="{name}"'})
