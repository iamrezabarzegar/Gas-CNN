"""SQLite schema and access helpers.

Plain stdlib ``sqlite3`` with WAL enabled and parameterised statements throughout —
no string-built SQL anywhere in this codebase.
"""
from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from typing import Any, Iterable, Iterator, Sequence

from .config import DB_PATH

_local = threading.local()


def connect() -> sqlite3.Connection:
    """One connection per thread; FastAPI runs handlers on a worker pool."""
    conn = getattr(_local, "conn", None)
    if conn is None:
        conn = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA synchronous=NORMAL")
        _local.conn = conn
    return conn


@contextmanager
def tx() -> Iterator[sqlite3.Connection]:
    conn = connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def query(sql: str, params: Sequence[Any] = ()) -> list[dict]:
    return [dict(r) for r in connect().execute(sql, params).fetchall()]


def query_one(sql: str, params: Sequence[Any] = ()) -> dict | None:
    row = connect().execute(sql, params).fetchone()
    return dict(row) if row else None


def execute(sql: str, params: Sequence[Any] = ()) -> int:
    with tx() as conn:
        cur = conn.execute(sql, params)
        return cur.lastrowid


def executemany(sql: str, rows: Iterable[Sequence[Any]]) -> None:
    with tx() as conn:
        conn.executemany(sql, rows)


SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('viewer','operator','engineer','admin')),
    password_hash BLOB NOT NULL,
    job_title     TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    last_login    TEXT,
    is_active     INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS sites (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    slug       TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    location   TEXT NOT NULL,
    process    TEXT NOT NULL,
    fuel       TEXT NOT NULL,
    stack_h_m  REAL NOT NULL,
    commissioned TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    site_id       INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    serial        TEXT NOT NULL UNIQUE,
    label         TEXT NOT NULL,
    camera        TEXT NOT NULL,
    compute       TEXT NOT NULL,
    firmware      TEXT NOT NULL,
    status        TEXT NOT NULL CHECK (status IN ('online','degraded','offline','maintenance')),
    last_seen     TEXT NOT NULL,
    last_nuc      TEXT NOT NULL,
    path_length_m REAL NOT NULL,
    model_version TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS readings (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    ts        TEXT NOT NULL,
    gas       TEXT NOT NULL,
    ppm       REAL NOT NULL,
    confidence REAL NOT NULL,
    sigma_ppm REAL NOT NULL,
    source    TEXT NOT NULL DEFAULT 'cnn'
);
CREATE INDEX IF NOT EXISTS idx_readings_lookup ON readings(device_id, gas, ts);

CREATE TABLE IF NOT EXISTS process_log (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    ts        TEXT NOT NULL,
    air_fuel_ratio REAL NOT NULL,
    excess_o2_pct  REAL NOT NULL,
    firing_rate_pct REAL NOT NULL,
    flue_temp_c    REAL NOT NULL,
    load_pct       REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_process_lookup ON process_log(device_id, ts);

CREATE TABLE IF NOT EXISTS alert_rules (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id  INTEGER REFERENCES devices(id) ON DELETE CASCADE,
    gas        TEXT NOT NULL,
    level      TEXT NOT NULL CHECK (level IN ('warning','critical')),
    threshold_ppm REAL NOT NULL,
    dwell_sec  INTEGER NOT NULL DEFAULT 30,
    enabled    INTEGER NOT NULL DEFAULT 1,
    basis      TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT 'system',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS alert_events (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id    INTEGER REFERENCES alert_rules(id) ON DELETE SET NULL,
    device_id  INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    gas        TEXT NOT NULL,
    level      TEXT NOT NULL,
    peak_ppm   REAL NOT NULL,
    threshold_ppm REAL NOT NULL,
    started_at TEXT NOT NULL,
    ended_at   TEXT,
    acknowledged_by TEXT,
    acknowledged_at TEXT,
    note       TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_alert_events_ts ON alert_events(started_at);

CREATE TABLE IF NOT EXISTS calibration_runs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ran_at      TEXT NOT NULL,
    operator    TEXT NOT NULL,
    recipe      TEXT NOT NULL,
    gases_json  TEXT NOT NULL,
    path_length_m REAL NOT NULL,
    delta_t_k   REAL NOT NULL,
    background  TEXT NOT NULL,
    frames      INTEGER NOT NULL,
    analyzer    TEXT NOT NULL,
    notes       TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS advisories (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id   INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL,
    severity    TEXT NOT NULL CHECK (severity IN ('info','advisory','urgent')),
    confidence  REAL NOT NULL,
    title       TEXT NOT NULL,
    body        TEXT NOT NULL,
    rule_id     TEXT NOT NULL,
    evidence_json TEXT NOT NULL,
    citations_json TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'open'
                CHECK (status IN ('open','acknowledged','actioned','dismissed')),
    actioned_by TEXT,
    actioned_at TEXT,
    generator   TEXT NOT NULL DEFAULT 'rules+rag'
);

CREATE TABLE IF NOT EXISTS kb_documents (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_key  TEXT NOT NULL UNIQUE,
    title    TEXT NOT NULL,
    source   TEXT NOT NULL,
    category TEXT NOT NULL,
    body     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    ts      TEXT NOT NULL DEFAULT (datetime('now')),
    actor   TEXT NOT NULL,
    action  TEXT NOT NULL,
    target  TEXT NOT NULL DEFAULT '',
    detail  TEXT NOT NULL DEFAULT '',
    ip      TEXT NOT NULL DEFAULT '',
    outcome TEXT NOT NULL DEFAULT 'ok'
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts DESC);

CREATE TABLE IF NOT EXISTS login_attempts (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    key      TEXT NOT NULL,
    ts       REAL NOT NULL,
    success  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_key ON login_attempts(key, ts);

CREATE TABLE IF NOT EXISTS refresh_tokens (
    jti        TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    issued_at  TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked    INTEGER NOT NULL DEFAULT 0
);
"""


def init_db() -> None:
    with tx() as conn:
        conn.executescript(SCHEMA)


def audit(actor: str, action: str, target: str = "", detail: str = "",
          ip: str = "", outcome: str = "ok") -> None:
    execute(
        "INSERT INTO audit_log (actor, action, target, detail, ip, outcome)"
        " VALUES (?,?,?,?,?,?)",
        (actor, action, target, detail, ip, outcome),
    )
