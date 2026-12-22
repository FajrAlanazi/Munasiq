"""Append-only audit trail.

Each row carries an HMAC over its own content and the hash of the row before it, so changing one row
breaks every row after it. The position of the last row is signed separately; without that, cutting
rows off the end would leave a chain that still adds up.
"""
import hashlib
import hmac
import json
import sqlite3

from ..config import get_settings
from ..database import Row, fetch_all, fetch_one, iso, transaction
from ..schemas import Severity

GENESIS = "0" * 64
FIELDS = ("seq", "ts", "actor", "actor_type", "event", "severity", "target", "detail", "prev_hash")


def _mac(message: str) -> str:
    return hmac.new(get_settings().signing_key(), message.encode(), hashlib.sha256).hexdigest()


def _row_hash(row: Row) -> str:
    # JSON array instead of a joined string, otherwise "a|b"+"c" and "a"+"b|c" collide
    return _mac(json.dumps([row[f] for f in FIELDS], ensure_ascii=False))


def append(conn: sqlite3.Connection, event: str, *, actor: str, actor_type: str = "user",
           severity: Severity = Severity.INFO, target: str = "", detail: Row | None = None, ts: str | None = None) -> int:
    """Adds one entry. Call it inside the transaction of the change it describes."""
    with transaction(conn):
        last = fetch_one(conn, "SELECT seq, hash FROM audit_log ORDER BY seq DESC LIMIT 1")
        row: Row = {
            "seq": (last["seq"] if last else 0) + 1,
            "ts": ts or iso(),
            "actor": actor[:80], "actor_type": actor_type, "event": event, "severity": severity,
            "target": target[:160],
            "detail": json.dumps(detail or {}, ensure_ascii=False, sort_keys=True)[:2000],
            "prev_hash": last["hash"] if last else GENESIS,
        }
        row["hash"] = _row_hash(row)
        conn.execute(
            "INSERT INTO audit_log (seq,ts,actor,actor_type,event,severity,target,detail,prev_hash,hash) "
            "VALUES (:seq,:ts,:actor,:actor_type,:event,:severity,:target,:detail,:prev_hash,:hash)", row)
        # signed head, so chopping rows off the end is caught too
        conn.execute("INSERT INTO audit_head (id,seq,mac) VALUES (1,?,?) "
                     "ON CONFLICT(id) DO UPDATE SET seq=excluded.seq, mac=excluded.mac",
                     (row["seq"], _mac(f"head:{row['seq']}:{row['hash']}")))
    return int(row["seq"])


def verify(conn: sqlite3.Connection) -> Row:
    """Walks the whole chain and reports the first entry that does not match."""
    prev, count = GENESIS, 0
    for stored in conn.execute("SELECT * FROM audit_log ORDER BY seq"):
        row = dict(stored)
        count += 1
        if row["seq"] != count or row["prev_hash"] != prev or not hmac.compare_digest(row["hash"], _row_hash(row)):
            return {"ok": False, "checked": count, "broken_at": row["seq"]}
        prev = row["hash"]
    head = fetch_one(conn, "SELECT seq, mac FROM audit_head WHERE id=1")
    if count and (not head or not hmac.compare_digest(head["mac"], _mac(f"head:{count}:{prev}"))):
        return {"ok": False, "checked": count, "broken_at": count + 1}
    return {"ok": True, "checked": count, "broken_at": None}


def latest(conn: sqlite3.Connection, limit: int = 200) -> list[Row]:
    out = fetch_all(conn, "SELECT * FROM audit_log ORDER BY seq DESC LIMIT ?", (limit,))
    for r in out:
        r["detail"] = json.loads(r["detail"]) if r["detail"].endswith("}") else {"raw": r["detail"]}
    return out
