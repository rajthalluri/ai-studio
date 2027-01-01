"""
SessionStore: synchronous CRUD for chat sessions backed by PostgreSQL.

Async callers (main.py) should wrap these calls with asyncio.to_thread.
"""
from __future__ import annotations

import json
import logging
import uuid
from typing import Any, Dict, List, Optional

import psycopg.rows

import db

logger = logging.getLogger(__name__)

_SESSION_COLUMNS = "id, title, provider, model, pinned, created_at, updated_at"


def _session_row_to_dict(row) -> Dict[str, Any]:
    return {
        "id": str(row["id"]),
        "title": row["title"],
        "provider": row["provider"],
        "model": row["model"],
        "pinned": bool(row["pinned"]),
        "created_at": row["created_at"].isoformat() if row["created_at"] else None,
        "updated_at": row["updated_at"].isoformat() if row["updated_at"] else None,
    }


def create_session(provider: str, model: str = "", title: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """Create a new session. Returns the session dict or None if unavailable."""
    pool = db._get_pool()
    if pool is None:
        return None
    title = title or "New session"
    with pool.connection() as conn:
        with conn.cursor(row_factory=psycopg.rows.dict_row) as cur:
            cur.execute(
                f"""
                INSERT INTO sessions (title, provider, model)
                VALUES (%s, %s, %s)
                RETURNING {_SESSION_COLUMNS}
                """,
                (title, provider or "", model or ""),
            )
            row = cur.fetchone()
        conn.commit()
    return _session_row_to_dict(row) if row else None


def list_sessions() -> Optional[List[Dict[str, Any]]]:
    """List sessions newest-first with message_count and last_preview."""
    pool = db._get_pool()
    if pool is None:
        return None
    with pool.connection() as conn:
        with conn.cursor(row_factory=psycopg.rows.dict_row) as cur:
            cur.execute(
                """
                SELECT s.id, s.title, s.provider, s.model, s.pinned, s.created_at, s.updated_at,
                       (SELECT count(*) FROM messages m WHERE m.session_id = s.id) AS message_count,
                       COALESCE((
                           SELECT left(m.content, 80)
                           FROM messages m
                           WHERE m.session_id = s.id AND m.role IN ('user','assistant')
                           ORDER BY m.id DESC
                           LIMIT 1
                       ), '') AS last_preview
                FROM sessions s
                ORDER BY s.pinned DESC, s.updated_at DESC
                """
            )
            rows = cur.fetchall()
    result = []
    for row in rows:
        d = _session_row_to_dict(row)
        d["message_count"] = int(row["message_count"])
        d["last_preview"] = row["last_preview"] or ""
        result.append(d)
    return result


def get_session(session_id: str) -> Optional[Dict[str, Any]]:
    """Return (session, messages) or None when the session does not exist."""
    pool = db._get_pool()
    if pool is None:
        return None
    try:
        sid = uuid.UUID(str(session_id))
    except (ValueError, AttributeError, TypeError):
        return None
    with pool.connection() as conn:
        with conn.cursor(row_factory=psycopg.rows.dict_row) as cur:
            cur.execute(
                f"SELECT {_SESSION_COLUMNS} FROM sessions WHERE id = %s",
                (sid,),
            )
            session = cur.fetchone()
            if session is None:
                return None
            cur.execute(
                "SELECT role, content, images, created_at FROM messages WHERE session_id = %s ORDER BY id",
                (sid,),
            )
            message_rows = cur.fetchall()
    return {
        "session": _session_row_to_dict(session),
        "messages": [
            {
                "role": r["role"],
                "content": r["content"],
                "images": r["images"],
                "created_at": r["created_at"].isoformat() if r["created_at"] else None,
            }
            for r in message_rows
        ],
    }


def rename_session(session_id: str, title: str) -> bool:
    """Rename a session. Returns True when a row was updated."""
    pool = db._get_pool()
    if pool is None:
        return False
    try:
        sid = uuid.UUID(str(session_id))
    except (ValueError, AttributeError, TypeError):
        return False
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE sessions SET title = %s, updated_at = now() WHERE id = %s",
                (title, sid),
            )
            updated = cur.rowcount
        conn.commit()
    return bool(updated)


def set_pinned(session_id: str, pinned: bool) -> bool:
    """Pin or unpin a session. Returns True when a row was updated."""
    pool = db._get_pool()
    if pool is None:
        return False
    try:
        sid = uuid.UUID(str(session_id))
    except (ValueError, AttributeError, TypeError):
        return False
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE sessions SET pinned = %s WHERE id = %s",
                (bool(pinned), sid),
            )
            updated = cur.rowcount
        conn.commit()
    return bool(updated)


def fork_session(session_id: str) -> Optional[Dict[str, Any]]:
    """
    Copy a session and its full message history into a new session.

    Returns the same {session, messages} shape as get_session for the new
    fork, or None when the source session does not exist.
    """
    pool = db._get_pool()
    if pool is None:
        return None
    try:
        sid = uuid.UUID(str(session_id))
    except (ValueError, AttributeError, TypeError):
        return None
    with pool.connection() as conn:
        with conn.cursor(row_factory=psycopg.rows.dict_row) as cur:
            cur.execute(
                f"SELECT {_SESSION_COLUMNS} FROM sessions WHERE id = %s",
                (sid,),
            )
            source = cur.fetchone()
            if source is None:
                return None
            cur.execute(
                "SELECT role, content, images FROM messages WHERE session_id = %s ORDER BY id",
                (sid,),
            )
            message_rows = cur.fetchall()
            title = f"Copy of {source['title'] or 'New session'}"
            cur.execute(
                f"""
                INSERT INTO sessions (title, provider, model)
                VALUES (%s, %s, %s)
                RETURNING {_SESSION_COLUMNS}
                """,
                (title, source["provider"] or "", source["model"] or ""),
            )
            fork = cur.fetchone()
            if message_rows:
                cur.executemany(
                    "INSERT INTO messages (session_id, role, content, images) VALUES (%s, %s, %s, %s::jsonb)",
                    [
                        (
                            fork["id"],
                            r["role"],
                            r["content"],
                            json.dumps(r["images"]) if r["images"] else None,
                        )
                        for r in message_rows
                    ],
                )
        conn.commit()
    return {
        "session": _session_row_to_dict(fork),
        "messages": [
            {
                "role": r["role"],
                "content": r["content"],
                "images": r["images"],
                "created_at": None,
            }
            for r in message_rows
        ],
    }


def delete_session(session_id: str) -> bool:
    """Delete a session (messages cascade). Returns True when a row was removed."""
    pool = db._get_pool()
    if pool is None:
        return False
    try:
        sid = uuid.UUID(str(session_id))
    except (ValueError, AttributeError, TypeError):
        return False
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM sessions WHERE id = %s", (sid,))
            deleted = cur.rowcount
        conn.commit()
    return bool(deleted)


def add_message(session_id: str, role: str, content: str, images: Optional[List[str]] = None) -> bool:
    """
    Append a message to a session.

    ``images`` is an optional list of base64 data-URL strings, stored as-is
    in the messages.images JSONB column.
    """
    pool = db._get_pool()
    if pool is None:
        return False
    try:
        sid = uuid.UUID(str(session_id))
    except (ValueError, AttributeError, TypeError):
        return False
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "INSERT INTO messages (session_id, role, content, images) VALUES (%s, %s, %s, %s::jsonb)",
                (sid, role, content, json.dumps(images) if images else None),
            )
        conn.commit()
    return True


def touch_session(session_id: str) -> bool:
    """Bump updated_at to now()."""
    pool = db._get_pool()
    if pool is None:
        return False
    try:
        sid = uuid.UUID(str(session_id))
    except (ValueError, AttributeError, TypeError):
        return False
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute("UPDATE sessions SET updated_at = now() WHERE id = %s", (sid,))
            updated = cur.rowcount
        conn.commit()
    return bool(updated)


def session_exists(session_id: str) -> bool:
    """Check whether a session exists."""
    pool = db._get_pool()
    if pool is None:
        return False
    try:
        sid = uuid.UUID(str(session_id))
    except (ValueError, AttributeError, TypeError):
        return False
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT 1 FROM sessions WHERE id = %s", (sid,))
            return cur.fetchone() is not None


def last_user_message(session_id: str) -> Optional[str]:
    """
    Content of the most recent user message in the session, or None.

    Used to avoid re-persisting history the frontend re-sends on resume.
    """
    pool = db._get_pool()
    if pool is None:
        return None
    try:
        sid = uuid.UUID(str(session_id))
    except (ValueError, AttributeError, TypeError):
        return None
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT content FROM messages WHERE session_id = %s AND role = 'user' ORDER BY id DESC LIMIT 1",
                (sid,),
            )
            row = cur.fetchone()
    return row[0] if row else None


def trim_trailing_messages(session_id: str, count: int) -> int:
    """
    Delete up to ``count`` most recent messages from a session.

    Used by the frontend's Regenerate / Edit & resend actions so a
    replaced turn does not linger as a duplicate in the persisted
    history. Returns the number of rows deleted (0 when the session is
    unknown or has no messages).
    """
    count = int(count)
    if count <= 0:
        return 0
    pool = db._get_pool()
    if pool is None:
        return 0
    try:
        sid = uuid.UUID(str(session_id))
    except (ValueError, AttributeError, TypeError):
        return 0
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                DELETE FROM messages WHERE id IN (
                    SELECT id FROM messages
                    WHERE session_id = %s
                    ORDER BY id DESC
                    LIMIT %s
                )
                """,
                (sid, count),
            )
            deleted = cur.rowcount
        conn.commit()
    return int(deleted or 0)
