"""
Conversation session management.

Handles persistent conversation storage across restarts.
"""
from __future__ import annotations

import json
import logging
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from config import get_settings

logger = logging.getLogger(__name__)


class SessionManager:
    """
    Manages conversation sessions.

    Each session has an ID and a directory for storing history.
    """

    def __init__(self):
        self.settings = get_settings()

    def _get_session_dir(self, session_id: str) -> Path:
        """Get the directory for a session."""
        session_dir = Path(self.settings.conversations_dir) / session_id
        session_dir.mkdir(parents=True, exist_ok=True)
        return session_dir

    def create_session(self, provider: str, model: str) -> Dict[str, Any]:
        """Create a new session and return its ID."""
        session_id = str(uuid.uuid4())[:8]
        session_dir = self._get_session_dir(session_id)

        # Write initial session config
        session_config = {
            "id": session_id,
            "provider": provider,
            "model": model,
            "created": str(Path(__file__).stat().st_mtime),
        }
        with open(session_dir / "config.json", "w") as f:
            json.dump(session_config, f)

        # Create empty history
        with open(session_dir / "history.jsonl", "w") as f:
            pass

        return session_config

    def list_sessions(self) -> List[Dict[str, Any]]:
        """List all sessions."""
        sessions_dir = Path(self.settings.conversations_dir)
        if not sessions_dir.exists():
            return []

        sessions = []
        for session_dir in sessions_dir.iterdir():
            if session_dir.is_dir():
                config_file = session_dir / "config.json"
                if config_file.exists():
                    try:
                        config = json.loads(config_file.read_text())
                        # Get last message preview
                        last_file = session_dir / "history.jsonl"
                        preview = ""
                        if last_file.exists():
                            with open(last_file, "r") as f:
                                lines = f.readlines()
                                if lines:
                                    # Get last user message
                                    for line in reversed(lines):
                                        try:
                                            msg = json.loads(line)
                                            if msg.get("role") == "user":
                                                content = msg.get("content", "")
                                                preview = content[:50] + "..." if len(content) > 50 else content
                                                break
                                        except json.JSONDecodeError:
                                            continue
                        config["preview"] = preview
                        config["timestamp"] = self._get_file_mtime(session_dir)
                        sessions.append(config)
                    except Exception:
                        continue

        # Sort by most recent
        sessions.sort(key=lambda x: x.get("timestamp", 0), reverse=True)
        return sessions

    def get_history(self, session_id: str) -> List[Dict[str, Any]]:
        """Get conversation history for a session."""
        history_file = self._get_session_dir(session_id) / "history.jsonl"
        if not history_file.exists():
            return []

        messages = []
        with open(history_file, "r") as f:
            for line in f:
                line = line.strip()
                if line:
                    try:
                        message = json.loads(line)
                        messages.append(message)
                    except json.JSONDecodeError:
                        continue

        return messages

    def append_to_history(self, session_id: str, role: str, content: str) -> None:
        """
        Append a message to the session history.

        Args:.
            session_id: The session ID.
            role: The role ("user" or "assistant").
            content: The message content.
        """
        session_dir = self._get_session_dir(session_id)
        history_file = session_dir / "history.jsonl"

        # Write to history in JSONL format
        message = {"role": role, "content": content}
        with open(history_file, "a") as f:
            f.write(json.dumps(message) + "\n")

    def _get_file_mtime(self, path: Path) -> float:
        """Get file_mtime without throwing errors. Handle race conditions."""
        try:
            return path.stat().st_mtime
        except Exception:
            return 0


# Global session manager instance
_session_manager: Optional[SessionManager] = None


def get_session_manager() -> SessionManager:
    """Get the global session manager."""
    global _session_manager
    if _session_manager is None:
        _session_manager = SessionManager()
    return _session_manager