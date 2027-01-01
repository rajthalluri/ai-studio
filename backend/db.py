"""
PostgreSQL connection pool and schema management for persistent chat sessions.

All DB access is synchronous (psycopg 3); async callers should wrap calls
with asyncio.to_thread. If the pool cannot be created, db_available is set
to False and session endpoints return HTTP 503 — the app never crashes on
startup because of the database.
"""
from __future__ import annotations

import logging
import os
import threading

logger = logging.getLogger(__name__)

DATABASE_URL = os.environ.get(
    "ORCH_DATABASE_URL",
    "postgresql://orchestrator:orchestrator@127.0.0.1:5432/orchestrator",
)

_pool = None
_pool_lock = threading.Lock()
db_available = False


def _get_pool():
    """Lazily create the connection pool. Returns the pool or None on failure."""
    global _pool, db_available
    if _pool is not None:
        return _pool
    with _pool_lock:
        if _pool is not None:
            return _pool
        try:
            from psycopg_pool import ConnectionPool

            _pool = ConnectionPool(
                conninfo=DATABASE_URL,
                min_size=1,
                max_size=5,
                timeout=5,
                open=True,
            )
            db_available = True
            logger.info("PostgreSQL connection pool opened")
        except Exception as e:
            _pool = None
            db_available = False
            logger.warning(
                "PostgreSQL unavailable (%s); session storage disabled", e
            )
        return _pool


def is_available() -> bool:
    """Check DB availability, attempting to open the pool once if needed."""
    if _pool is None:
        _get_pool()
    return db_available


def init_schema() -> bool:
    """
    Create the sessions/messages tables and indexes if they do not exist.

    Returns True when the schema is ready, False when the DB is unreachable.
    Never raises.
    """
    pool = _get_pool()
    if pool is None:
        return False
    try:
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS sessions (
                        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                        title text NOT NULL DEFAULT 'New session',
                        provider text NOT NULL DEFAULT '',
                        model text NOT NULL DEFAULT '',
                        created_at timestamptz NOT NULL DEFAULT now(),
                        updated_at timestamptz NOT NULL DEFAULT now()
                    )
                    """
                )
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS messages (
                        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                        session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                        role text NOT NULL CHECK (role IN ('user','assistant','system')),
                        content text NOT NULL DEFAULT '',
                        images jsonb,
                        created_at timestamptz NOT NULL DEFAULT now()
                    )
                    """
                )
                cur.execute(
                    "CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, id)"
                )
                cur.execute(
                    "CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(updated_at DESC)"
                )
                cur.execute(
                    "ALTER TABLE sessions ADD COLUMN IF NOT EXISTS pinned boolean NOT NULL DEFAULT false"
                )
                cur.execute(
                    "ALTER TABLE messages ADD COLUMN IF NOT EXISTS images jsonb"
                )
                cur.execute(
                    "CREATE INDEX IF NOT EXISTS idx_sessions_pinned ON sessions(pinned DESC, updated_at DESC)"
                )
            conn.commit()
        db_available = True
        return True
    except Exception as e:
        db_available = False
        logger.warning("Failed to initialize DB schema: %s", e)
        return False
