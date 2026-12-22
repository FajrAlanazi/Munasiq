"""SQLite access: connections, transactions, small query helpers, migrations and the demo rows.

Queries across the app are plain SQL with bound parameters. Nothing here, or anywhere else, builds
SQL out of request values.
"""
import logging
import sqlite3
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any

from .config import get_settings
from .demo_data import BLOCKERS, MEMBERS, PHASES, PROJECT, TASKS

log = logging.getLogger("munassiq.db")

Row = dict[str, Any]
Params = Sequence[Any] | Mapping[str, Any]
MIGRATIONS = Path(__file__).parent / "migrations"


# --- time helpers, kept here because every stored timestamp goes through them ---

def now() -> datetime:
    return datetime.now(timezone.utc)


def iso(moment: datetime | None = None) -> str:
    return (moment or now()).isoformat(timespec="seconds")


def today() -> date:
    return date.today()


# --- connections ---

def connect() -> sqlite3.Connection:
    """Opens a connection in autocommit mode; writes are grouped explicitly with `transaction`."""
    path = get_settings().database_path
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, isolation_level=None, check_same_thread=False, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


@contextmanager
def session() -> Iterator[sqlite3.Connection]:
    """A connection that is always closed. Use it outside a request."""
    conn = connect()
    try:
        yield conn
    finally:
        conn.close()


def get_db() -> Iterator[sqlite3.Connection]:
    """FastAPI dependency: one connection per request."""
    with session() as conn:
        yield conn


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """Commits on success, rolls back on any error.

    Joins an outer transaction when there is one, so a state change and its audit row land together.
    """
    if conn.in_transaction:
        yield conn
        return
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    conn.execute("COMMIT")


# --- queries ---

def fetch_one(conn: sqlite3.Connection, sql: str, params: Params = ()) -> Row | None:
    row = conn.execute(sql, params).fetchone()
    return dict(row) if row else None


def fetch_all(conn: sqlite3.Connection, sql: str, params: Params = ()) -> list[Row]:
    return [dict(r) for r in conn.execute(sql, params)]


def get(conn: sqlite3.Connection, sql: str, params: Params = ()) -> Row:
    """Like fetch_one, for rows that have to exist. A miss is a bug, not a 404."""
    row = fetch_one(conn, sql, params)
    if row is None:
        raise LookupError("expected a row and found none")
    return row


# --- schema ---

def migrate(conn: sqlite3.Connection) -> None:
    """Runs migrations/NNN_*.sql in order. PRAGMA user_version remembers how far this file got."""
    done: int = conn.execute("PRAGMA user_version").fetchone()[0]
    for path in sorted(MIGRATIONS.glob("[0-9]*.sql")):
        number = int(path.name.split("_")[0])
        if number > done:
            conn.executescript(f"BEGIN;\n{path.read_text()}\nPRAGMA user_version={number};\nCOMMIT;")
            log.info("applied migration %s", path.name)


# --- demo rows ---

def load_demo(conn: sqlite3.Connection) -> bool:
    """Fills an empty database with the sample project. Returns False if there is already a project.

    Dates are offsets from today, so the board looks mid-flight whenever it is started.
    """
    if fetch_one(conn, "SELECT id FROM projects LIMIT 1"):
        return False
    with transaction(conn):
        conn.execute("INSERT INTO projects VALUES (1,?,?,?,?,?,?,?)", (*PROJECT, _day(-63), _day(28)))
        conn.executemany(
            "INSERT INTO members (id,project_id,name_ar,name_en,role_ar,role_en,scope_ar,scope_en,email,lang,is_coordinator) "
            "VALUES (?,1,?,?,?,?,?,?,?,?,?)", [(*m[:7], f"{m[7]}@alwaha.example", *m[8:]) for m in MEMBERS])
        conn.executemany("INSERT INTO workstreams VALUES (?,?,?)", PHASES)
        for (tid, ar, en, done_ar, done_en, phase, owner, priority, status, progress, start, due, effort, dep, end) in TASKS:
            blocked = status == "blocked"
            conn.execute("INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                         (tid, f"PM-{100 + tid}", ar, en, done_ar, done_en, phase, owner, priority, status, progress,
                          _day(start), _day(due), effort, dep,
                          "البوابة تفقد البيانات عند تشغيل محرك السير" if blocked else None,
                          "The gateway drops data when the conveyor motor starts" if blocked else None,
                          demo_time(-5) if blocked else None, demo_time(end, 13) if end is not None else None))
            _load_history(conn, tid, status, progress, start, end if end is not None else 0)
        for tid, opened, closed in BLOCKERS:
            conn.execute("INSERT INTO blockers (task_id,opened_at,resolved_at) VALUES (?,?,?)",
                         (tid, demo_time(opened), demo_time(closed) if closed is not None else None))
    return True


def demo_time(offset: int, hour: int = 9, minute: int = 0) -> str:
    """A timestamp `offset` days from today, never in the future."""
    stamp = datetime.combine(today() + timedelta(days=offset), time(hour, minute), timezone.utc)
    return iso(min(stamp, now() - timedelta(minutes=1)))


def _day(offset: int) -> str:
    return (today() + timedelta(days=offset)).isoformat()


def _load_history(conn: sqlite3.Connection, task_id: int, status: str, progress: int, start: int, end: int) -> None:
    """Rebuilds a believable daily curve: steady work, flat while blocked."""
    span = [o for o in range(start, end + 1) if o <= 0]
    stuck = {o for t, a, b in BLOCKERS if t == task_id for o in range(a, b if b is not None else 1)}
    working = [o for o in span if o not in stuck] or [0]
    for offset in span:
        done = sum(w <= offset for w in working)
        finished = status == "done" and offset == end
        state = "done" if finished else "blocked" if offset in stuck else "in_progress"
        value = progress if finished else min(round(progress * done / len(working)), 99)
        conn.execute("INSERT INTO task_history VALUES (?,?,?,?)", (task_id, _day(offset), state, value))
    if not span:
        conn.execute("INSERT INTO task_history VALUES (?,?,'todo',0)", (task_id, _day(0)))
