"""KPI maths.

Every figure is worked out from task_history for a given day, so filters, trends and week-on-week
changes all come from the same data.

    completion  = earned effort / total effort
    planned     = effort that should be earned by that day, assuming even progress from start to due
    SPI         = earned / planned, below 1 is behind schedule
    on time     = finished by the due date / everything that was due or finished
    resolution  = average days from blocker raised to cleared
"""
import sqlite3
from bisect import bisect_right
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta

from ..database import Row, fetch_all, today


@dataclass(frozen=True)
class Filters:
    """The dashboard slicers. None means no filter."""

    phase: int | None = None
    member: int | None = None
    priority: str | None = None
    weeks: int | None = None


TASK_SQL = """
SELECT t.*, m.name_ar, m.name_en, m.role_ar, m.role_en, w.name_ar AS phase_ar, w.name_en AS phase_en,
       d.code AS dep_code, d.status AS dep_status
FROM tasks t JOIN members m ON m.id = t.assignee_id JOIN workstreams w ON w.id = t.workstream_id
LEFT JOIN tasks d ON d.id = t.depends_on
"""


def planned_share(task: Row, day: date) -> float:
    start, due = date.fromisoformat(task["start_date"]), date.fromisoformat(task["due_date"])
    if day >= due:
        return 1.0
    if day < start:
        return 0.0
    return (day - start).days / max((due - start).days, 1)


def assess(task: Row, day: date | None = None) -> tuple[str, str, int]:
    """(risk, reason, days left). Negative days means late."""
    day = day or today()
    left = (date.fromisoformat(task["due_date"]) - day).days
    if task["status"] == "done":
        return "none", "done", left
    if left < 0:
        return "high", "overdue", left
    if task["status"] == "blocked":
        return "high", "blocked", left
    if task.get("dep_status") == "blocked" and left <= 10:
        return "high", "dependency_blocked", left
    if planned_share(task, day) * 100 - task["progress"] > 20:
        return "medium", "behind_plan", left
    if left <= 3 and task["progress"] < 70:
        return "medium", "due_soon", left
    return "low", "on_track", left


def load_tasks(conn: sqlite3.Connection, f: Filters = Filters()) -> list[Row]:
    where: list[str] = []
    params: list[str | int] = []
    if f.phase:
        where.append("t.workstream_id = ?")
        params.append(f.phase)
    if f.member:
        where.append("t.assignee_id = ?")
        params.append(f.member)
    if f.priority:
        where.append("t.priority = ?")
        params.append(f.priority)
    if f.weeks:
        # in play during the window: already started, and not finished before it opened
        where.append("t.start_date <= ? AND (t.completed_at IS NULL OR substr(t.completed_at,1,10) >= ?)")
        params += [today().isoformat(), (today() - timedelta(weeks=f.weeks)).isoformat()]
    # the clauses above are fixed strings, only the values come from outside
    sql = TASK_SQL + (" WHERE " + " AND ".join(where) if where else "") + " ORDER BY t.due_date, t.id"
    tasks = fetch_all(conn, sql, params)
    for t in tasks:
        t["risk"], t["reason"], t["days_left"] = assess(t)
    return tasks


class History:
    """Answers "what did these tasks look like on that day"."""

    def __init__(self, conn: sqlite3.Connection, tasks: list[Row]) -> None:
        self.tasks = tasks
        ids = {t["id"] for t in tasks}
        self.points: dict[int, list[tuple[str, str, int]]] = defaultdict(list)
        for r in fetch_all(conn, "SELECT * FROM task_history ORDER BY task_id, day"):
            if r["task_id"] in ids:
                self.points[r["task_id"]].append((r["day"], r["status"], r["progress"]))
        self.days = {k: [p[0] for p in v] for k, v in self.points.items()}
        self.fixed = [b for b in fetch_all(conn, "SELECT * FROM blockers WHERE resolved_at IS NOT NULL") if b["task_id"] in ids]

    def at(self, task_id: int, day: date) -> tuple[str, int]:
        i = bisect_right(self.days.get(task_id, []), day.isoformat())
        return self.points[task_id][i - 1][1:] if i else ("todo", 0)

    def metrics(self, day: date) -> Row:
        total = sum(t["effort_days"] for t in self.tasks) or 1
        earned = planned = 0.0
        blocked = due = on_time = 0
        for t in self.tasks:
            status, progress = self.at(t["id"], day)
            earned += t["effort_days"] * progress / 100
            planned += t["effort_days"] * planned_share(t, day)
            blocked += status == "blocked"
            finished = t["completed_at"][:10] if t["completed_at"] else None
            if t["due_date"] < day.isoformat() or (finished and finished <= day.isoformat()):
                due += 1
                on_time += bool(finished and finished <= day.isoformat() and finished <= t["due_date"])
        spans = [(date.fromisoformat(b["resolved_at"][:10]) - date.fromisoformat(b["opened_at"][:10])).days
                 for b in self.fixed if b["resolved_at"][:10] <= day.isoformat()]
        return {
            "completion": round(earned / total * 100, 1),
            "planned": round(planned / total * 100, 1),
            "spi": round(earned / planned, 2) if planned else None,
            "on_time": round(on_time / due * 100, 1) if due else None,
            "resolution": round(sum(spans) / len(spans), 1) if spans else None,
            "blocked": blocked,
        }


def overview(conn: sqlite3.Connection, f: Filters = Filters()) -> Row:
    project = fetch_all(conn, "SELECT * FROM projects LIMIT 1")[0]
    tasks = load_tasks(conn, f)
    hist = History(conn, tasks)
    t0 = today()
    start = max(date.fromisoformat(project["start_date"]), t0 - timedelta(weeks=f.weeks) if f.weeks else date.min)
    current, previous = hist.metrics(t0), hist.metrics(t0 - timedelta(days=7))
    spark = [hist.metrics(t0 - timedelta(weeks=w)) for w in range(7, -1, -1)]
    kpis = [{"key": k, "value": current[k], "previous": previous[k],
             "delta": None if current[k] is None or previous[k] is None else round(current[k] - previous[k], 2),
             "spark": [s[k] for s in spark]}
            for k in ("completion", "spi", "on_time", "resolution")]

    days = [start + timedelta(days=i) for i in range((t0 - start).days + 1)]
    trend = [{"day": d.isoformat(), **{k: m[k] for k in ("planned", "completion", "blocked")}}
             for d in days for m in [hist.metrics(d)]]

    load: dict[int, Row] = {}
    for t in tasks:
        m = load.setdefault(t["assignee_id"], {
            "member_id": t["assignee_id"], **{k: t[k] for k in ("name_ar", "name_en", "role_ar", "role_en")},
            "safe": 0.0, "at_risk": 0.0, "open": 0, "late": 0, "blocked": 0})
        if t["status"] == "done":
            continue
        remaining = t["effort_days"] * (100 - t["progress"]) / 100
        m["at_risk" if t["risk"] in ("high", "medium") else "safe"] += remaining
        m["open"] += 1
        m["late"] += t["reason"] == "overdue"
        m["blocked"] += t["status"] == "blocked"
    workload = sorted(({**m, "safe": round(m["safe"], 1), "at_risk": round(m["at_risk"], 1)} for m in load.values()),
                      key=lambda m: (-m["at_risk"], -m["safe"]))
    return {
        "project": project, "as_of": t0.isoformat(), "kpis": kpis, "planned": current["planned"],
        "blocked": current["blocked"], "overdue": sum(t["reason"] == "overdue" for t in tasks),
        "at_risk": sum(t["risk"] in ("high", "medium") for t in tasks),
        "trend": trend, "workload": workload, "tasks": tasks,
        "breakdown": {s: sum(t["status"] == s for t in tasks) for s in ("done", "in_progress", "todo", "blocked")},
    }


def record(conn: sqlite3.Connection, task_id: int, status: str, progress: int) -> None:
    conn.execute("INSERT INTO task_history VALUES (?,?,?,?) ON CONFLICT(task_id, day) "
                 "DO UPDATE SET status=excluded.status, progress=excluded.progress",
                 (task_id, today().isoformat(), status, progress))
