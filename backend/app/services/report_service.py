"""Decides what goes in a report and freezes it as a snapshot. docx_service only lays it out."""
import json
import sqlite3
from dataclasses import asdict

from ..agent.guardrails import fold
from ..database import Row, fetch_all, fetch_one, get, iso, today, transaction
from . import audit_service as audit
from . import email_service as mailer
from . import kpi_service as kpi
from .email_service import p
from .kpi_service import Filters
from .text import day_ar, day_en, days_ar, days_en, tasks_ar, tasks_en

SECTIONS: dict[str, list[str]] = {
    "weekly": ["kpis", "risks", "tasks", "meeting"],
    "risks": ["risks", "kpis"],
    "workload": ["workload", "tasks"],
}
TITLES = {
    "weekly": ("التقرير التنفيذي الأسبوعي", "Weekly executive summary"),
    "risks": ("تقرير المخاطر والاختناقات", "Risk and bottleneck audit"),
    "workload": ("تقرير عبء عمل الفريق", "Team workload report"),
    "custom": ("تقرير مخصص", "Custom report"),
}
_WORDS = {
    "kpis": ("kpi", "metric", "indicator", "progress", "performance", "schedule", "مؤشر", "تقدم", "انجاز", "اداء"),
    "risks": ("risk", "blocker", "bottleneck", "delay", "late", "overdue", "مخاطر", "عائق", "عوائق", "اختناق", "تاخر", "تاخير", "متاخر"),
    "workload": ("workload", "team", "capacity", "people", "الفريق", "عبء", "اعباء", "الاعضاء"),
    "tasks": ("task", "milestone", "deliverable", "sla", "due", "مهام", "مهمه", "المهام", "معالم", "تسليم"),
    "meeting": ("meeting", "minutes", "decision", "action item", "اجتماع", "محضر", "قرارات", "بنود"),
}


def plan_from_prompt(prompt: str, members: list[Row]) -> Row:
    """Maps a free-text request to report settings. The text itself never goes into the document."""
    text = fold(prompt)
    sections = [s for s, words in _WORDS.items() if any(w in text for w in words)]
    member = next((m["id"] for m in members
                   if m["name_en"].split()[0].lower() in text.split() or fold(m["name_ar"]).split()[0] in text.split()), None)
    if not sections and not member:
        return {"kind": "weekly"}
    if member and not sections:
        sections = ["tasks", "risks"]
    if not member:
        if set(sections) == {"risks"}:
            return {"kind": "risks"}
        if set(sections) <= {"workload", "kpis"} and "workload" in sections:
            return {"kind": "workload"}
    return {"kind": "custom", "sections": sections, "member_id": member}


def reason_text(t: Row) -> tuple[str, str]:
    n = abs(t["days_left"])
    return {
        "overdue": (f"متأخرة {days_ar(n)}", f"{days_en(n)} late"),
        "blocked": ("متوقفة بسبب عائق", "Stopped by a blocker"),
        "dependency_blocked": (f"تنتظر {t['dep_code']} المتوقفة", f"Waiting on {t['dep_code']}, which is blocked"),
        "behind_plan": ("الإنجاز أقل من المخطط", "Progress is behind plan"),
        "due_soon": (f"موعدها خلال {days_ar(n)}" if n else "موعدها اليوم", f"Due in {days_en(n)}" if n else "Due today"),
        "on_track": ("ضمن الخطة", "On track"), "done": ("مكتملة", "Done"),
    }[t["reason"]]


def recommend(t: Row) -> tuple[str, str]:
    who_ar, who_en = t["name_ar"], t["name_en"]
    return {
        "overdue": (f"الاتفاق مع {who_ar} على موعد جديد أو تقليص النطاق.", f"Agree a new date with {who_en}, or cut the scope."),
        "blocked": (f"تحديد مسؤول عن إزالة العائق والمتابعة مع {who_ar} يوميًا.", f"Name an owner for the blocker and check in with {who_en} daily."),
        "dependency_blocked": (f"حل عائق {t['dep_code']} أولًا، أو فصل ما يمكن إنجازه دونه.", f"Clear {t['dep_code']} first, or split out what can go ahead without it."),
        "behind_plan": (f"مراجعة المتبقي مع {who_ar} ونقل جزء منه إن لزم.", f"Review what is left with {who_en} and move some of it if needed."),
        "due_soon": (f"تأكيد جاهزية التسليم مع {who_ar}.", f"Confirm with {who_en} that it will be ready."),
    }[t["reason"]]


def risks(tasks: list[Row]) -> list[Row]:
    rank = {"critical": 0, "high": 1, "medium": 2, "low": 3}
    found = [t for t in tasks if t["risk"] in ("high", "medium")]
    found.sort(key=lambda t: (t["risk"] != "high", rank[t["priority"]], t["days_left"]))
    return found


def build(conn: sqlite3.Connection, kind: str = "weekly", lang: str = "ar", sections: list[str] | None = None,
          member_id: int | None = None, filters: Filters | None = None, actor: str = "munassiq") -> Row:
    """Builds and stores a report. Downloading it later shows the project as it was at this moment."""
    f = filters or Filters()
    if member_id:
        f = Filters(**{**asdict(f), "member": member_id})
    data = kpi.overview(conn, f)
    member = fetch_one(conn, "SELECT * FROM members WHERE id=?", (f.member,)) if f.member else None
    title_ar, title_en = TITLES[kind]
    if member:
        title_ar, title_en = f"{title_ar}: {member['name_ar']}", f"{title_en}: {member['name_en']}"
    meeting = fetch_one(conn, "SELECT * FROM meetings WHERE status='processed' ORDER BY processed_at DESC, id DESC LIMIT 1")
    items = fetch_all(conn, "SELECT i.*, m.name_ar, m.name_en FROM meeting_items i LEFT JOIN members m ON m.id=i.owner_id "
                       "WHERE meeting_id=? ORDER BY i.id", (meeting["id"],)) if meeting else []
    lead = get(conn, "SELECT name_ar, name_en FROM members WHERE is_coordinator=1 ORDER BY id LIMIT 1")

    def slim(t: Row) -> Row:
        ar, en = reason_text(t)
        row = {k: t[k] for k in ("code", "title_ar", "title_en", "name_ar", "name_en", "status", "progress", "priority",
                                 "due_date", "risk", "reason")} | {"reason_ar": ar, "reason_en": en}
        if t["risk"] in ("high", "medium"):
            row["fix_ar"], row["fix_en"] = recommend(t)
        return row

    phase = fetch_one(conn, "SELECT * FROM workstreams WHERE id=?", (f.phase,)) if f.phase else None
    payload = {
        "sections": (sections or SECTIONS.get(kind) or SECTIONS["weekly"]),
        "project": data["project"], "as_of": data["as_of"], "lead": lead,
        "scope": {"phase_ar": phase and phase["name_ar"], "phase_en": phase and phase["name_en"],
                  "priority": f.priority, "weeks": f.weeks},
        "kpis": data["kpis"], "planned": data["planned"], "overdue": data["overdue"], "blocked": data["blocked"],
        "at_risk": data["at_risk"],
        "risks": [slim(t) for t in risks(data["tasks"])],
        "tasks": [slim(t) for t in data["tasks"] if t["status"] != "done"],
        "workload": data["workload"],
        "meeting": meeting and {**{k: meeting[k] for k in ("title_ar", "title_en", "processed_at")}, "items": items},
    }
    with transaction(conn):
        report_id = conn.execute("INSERT INTO reports (kind,lang,title_ar,title_en,payload,created_at) VALUES (?,?,?,?,?,?)",
                                 (kind, lang, title_ar, title_en, json.dumps(payload, ensure_ascii=False), iso())).lastrowid
        audit.append(conn, "report.created", actor=actor, actor_type="agent" if actor == "munassiq" else "user",
                     target=title_en, detail={"kind": kind, "lang": lang})
    return {"id": report_id, "kind": kind, "lang": lang, "title_ar": title_ar, "title_en": title_en, **payload}


def headline(r: Row) -> tuple[str, str]:
    done, spi = r["kpis"][0]["value"], r["kpis"][1]["value"]
    late, blocked = r["overdue"], r["blocked"]
    ar = f"الإنجاز {done}٪ مقابل {r['planned']}٪ مخطط، ومؤشر أداء الجدول {spi if spi is not None else 'غير متاح'}. المتأخر: {tasks_ar(late)}. المتوقف: {tasks_ar(blocked)}."
    en = f"Completion is {done}% against {r['planned']}% planned, with a schedule performance index of {spi if spi is not None else 'n/a'}. Late: {tasks_en(late)}. Blocked: {tasks_en(blocked)}."
    return ar, en


def email_out(conn: sqlite3.Connection, report: Row) -> int:
    people = fetch_all(conn, "SELECT id FROM members WHERE is_coordinator=1 AND active=1")
    ar, en = headline(report)
    for c in people:
        mailer.store(conn, c["id"], "report",
                     (f"{report['title_ar']} - {day_ar(today())}", f"{report['title_en']} - {day_en(today())}"),
                     [p(ar, en), p("ملف وورد متاح في صفحة التقارير.", "The Word file is on the reports page.")])
    mailer.flush(conn)
    return len(people)
