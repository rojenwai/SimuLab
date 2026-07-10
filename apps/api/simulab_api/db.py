"""SQLite storage.

Deliberately stdlib `sqlite3` rather than an ORM: the schema is one table, and
Docker/Postgres are not available here. The connection is shared across
FastAPI's threadpool workers, so every statement goes through a lock.

Owner tokens are never stored in the clear -- only their SHA-256 -- so a dump
of the database does not hand out edit rights.
"""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from typing import Any

_lock = threading.Lock()
_conn: sqlite3.Connection | None = None

SCHEMA = """
CREATE TABLE IF NOT EXISTS sims (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    description  TEXT NOT NULL DEFAULT '',
    source       TEXT NOT NULL,
    spec         TEXT NOT NULL,
    scheduler    TEXT NOT NULL,
    topology     TEXT NOT NULL,
    rule_count   INTEGER NOT NULL,
    entity_count INTEGER NOT NULL,
    owner_hash   TEXT NOT NULL,
    forked_from  TEXT,
    forks        INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sims_updated ON sims (updated_at DESC);
CREATE INDEX IF NOT EXISTS sims_forked_from ON sims (forked_from);
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def connect(path: str | None = None) -> sqlite3.Connection:
    global _conn
    with _lock:
        if _conn is not None:
            return _conn
        db_path = path or os.environ.get("SIMULAB_DB", "simulab.db")
        _conn = sqlite3.connect(db_path, check_same_thread=False)
        _conn.row_factory = sqlite3.Row
        _conn.executescript(SCHEMA)
        _conn.commit()
        return _conn


def reset(path: str) -> sqlite3.Connection:
    """Point the module at a fresh database. Used by tests."""
    close()
    return connect(path)


def close() -> None:
    """Release the file handle. Windows will not delete an open database."""
    global _conn
    with _lock:
        if _conn is not None:
            _conn.close()
        _conn = None


def _summary_fields(spec: dict[str, Any]) -> tuple[str, str, int, int]:
    program = spec["program"]
    return (
        program["meta"]["scheduler"],
        program["topology"].get("kind", "none"),
        len(program["rules"]),
        int(program["capacity"]),
    )


def create(spec: dict[str, Any], source: str, owner: str, forked_from: str | None = None) -> str:
    conn = connect()
    sim_id = uuid.uuid4().hex[:12]
    scheduler, topology, rule_count, entity_count = _summary_fields(spec)
    ts = now()

    with _lock:
        conn.execute(
            """INSERT INTO sims (id, name, description, source, spec, scheduler, topology,
                                 rule_count, entity_count, owner_hash, forked_from, forks,
                                 created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,?)""",
            (
                sim_id,
                spec["name"],
                spec.get("description", ""),
                source,
                json.dumps(spec, separators=(",", ":")),
                scheduler,
                topology,
                rule_count,
                entity_count,
                hash_token(owner),
                forked_from,
                ts,
                ts,
            ),
        )
        if forked_from:
            conn.execute("UPDATE sims SET forks = forks + 1 WHERE id = ?", (forked_from,))
        conn.commit()
    return sim_id


def get(sim_id: str) -> sqlite3.Row | None:
    conn = connect()
    with _lock:
        return conn.execute("SELECT * FROM sims WHERE id = ?", (sim_id,)).fetchone()


def listing(limit: int, offset: int, q: str | None) -> list[sqlite3.Row]:
    conn = connect()
    with _lock:
        if q:
            like = f"%{q}%"
            return conn.execute(
                """SELECT * FROM sims WHERE name LIKE ? OR description LIKE ?
                   ORDER BY updated_at DESC LIMIT ? OFFSET ?""",
                (like, like, limit, offset),
            ).fetchall()
        return conn.execute(
            "SELECT * FROM sims ORDER BY updated_at DESC LIMIT ? OFFSET ?",
            (limit, offset),
        ).fetchall()


def update(sim_id: str, spec: dict[str, Any], source: str) -> None:
    conn = connect()
    scheduler, topology, rule_count, entity_count = _summary_fields(spec)
    with _lock:
        conn.execute(
            """UPDATE sims SET name=?, description=?, source=?, spec=?, scheduler=?, topology=?,
                               rule_count=?, entity_count=?, updated_at=?
               WHERE id=?""",
            (
                spec["name"],
                spec.get("description", ""),
                source,
                json.dumps(spec, separators=(",", ":")),
                scheduler,
                topology,
                rule_count,
                entity_count,
                now(),
                sim_id,
            ),
        )
        conn.commit()


def delete(sim_id: str) -> None:
    conn = connect()
    with _lock:
        conn.execute("DELETE FROM sims WHERE id = ?", (sim_id,))
        conn.commit()


def owns(row: sqlite3.Row, owner: str | None) -> bool:
    return bool(owner) and row["owner_hash"] == hash_token(owner or "")
