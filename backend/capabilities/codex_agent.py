"""
Codex agent chat capability.

Routes chat through the official Codex Python SDK (``openai-codex``),
spinning up a fresh SDK client for every chat call. The agent runs with
full sandbox access and no approval prompts, so it can use its shell
tool and create/modify files on the user's behalf. The model endpoint
itself is defined in ``~/.codex/config.toml`` (model_providers.local ->
the local oMLX server), which the SDK picks up via CODEX_HOME.
"""
from __future__ import annotations

import asyncio
import base64
import os
import queue
import re
import threading
import time
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List

from openai_codex import ApprovalMode, Codex, CodexConfig, Sandbox
from openai_codex.generated.v2_all import (
    AgentMessageDeltaNotification,
    AgentMessageThreadItem,
    ItemCompletedNotification,
    MessagePhase,
    ThreadItem,
    TurnCompletedNotification,
)

from config import get_settings

# Project root; default cwd for the agent.
PROJECT_ROOT = Path(__file__).resolve().parents[2]

# How many prior messages to include as conversation context.
_MAX_CONTEXT_MESSAGES = 12


# Matches an OpenAI-style image data URL: data:image/<subtype>;base64,<data>
_DATA_URL_RE = re.compile(r"^data:image/([a-z0-9.+-]+);base64,(.+)$", re.DOTALL | re.IGNORECASE)


def _content_text(content: Any) -> str:
    """
    Flatten message content to plain text.

    String content passes through. OpenAI-style multimodal lists are
    reduced to their text parts (image parts are handled separately by
    _materialize_message_images). Never raises.
    """
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for part in content:
            if isinstance(part, dict) and part.get("type") == "text":
                parts.append(str(part.get("text", "")))
            elif isinstance(part, str):
                parts.append(part)
        return "\n".join(p for p in parts if p.strip())
    return str(content)


def _content_image_urls(content: Any) -> List[str]:
    """Extract image data-URLs from string or multimodal-list content."""
    if not isinstance(content, list):
        return []
    urls = []
    for part in content:
        if isinstance(part, dict) and part.get("type") == "image_url":
            url = (part.get("image_url") or {}).get("url", "")
            if url:
                urls.append(str(url))
    return urls


def _materialize_images(data_urls: List[str], cwd: str) -> List[str]:
    """
    Decode base64 data-URL images to files under <cwd>/.attachments/.

    The Codex agent cannot receive data URLs directly, so images are
    written to disk inside its working directory and the caller includes
    the file paths in the prompt. Individual decode/write failures are
    skipped, never raised.
    """
    paths: List[str] = []
    for index, url in enumerate(data_urls):
        match = _DATA_URL_RE.match(url.strip())
        if not match:
            continue
        subtype = match.group(1).lower()
        if subtype == "jpeg":
            subtype = "jpg"
        try:
            data = base64.b64decode(match.group(2))
            att_dir = Path(cwd) / ".attachments"
            att_dir.mkdir(parents=True, exist_ok=True)
            path = att_dir / f"image_{int(time.time() * 1000)}_{index}.{subtype}"
            path.write_bytes(data)
            paths.append(str(path))
        except Exception:
            continue
    return paths


def _materialize_message_images(messages: List[Dict[str, Any]], cwd: str) -> List[Dict[str, Any]]:
    """
    Replace multimodal list content with text plus a note listing the
    on-disk paths of any decoded images, so the agent can open them.
    Plain-string messages are returned unchanged.
    """
    output = []
    changed = False
    for msg in messages:
        content = msg.get("content")
        if not isinstance(content, list):
            output.append(msg)
            continue
        changed = True
        text = _content_text(content)
        paths = _materialize_images(_content_image_urls(content), cwd)
        if paths:
            note = (
                "[The user attached image file(s) to this message. They were "
                "saved to disk for you to open and inspect: "
                + ", ".join(paths)
                + "]"
            )
            text = f"{text}\n\n{note}" if text.strip() else note
        output.append({**msg, "content": text})
    return output if changed else messages


def _build_prompt(messages: List[Dict[str, str]]) -> str:
    """
    Format the conversation into a single agent prompt.

    A single message is passed through directly. Otherwise prior messages
    are rendered as "User: …"/"Assistant: …" lines under a
    "Conversation so far:" header, followed by the current message.
    """
    if not messages:
        return ""

    last = messages[-1]
    if len(messages) == 1:
        return _content_text(last.get("content", ""))

    prior = messages[:-1][-_MAX_CONTEXT_MESSAGES:]
    lines = ["Conversation so far:"]
    for msg in prior:
        role = msg.get("role", "user")
        speaker = "Assistant" if role == "assistant" else "User"
        lines.append(f"{speaker}: {_content_text(msg.get('content', ''))}")
    lines.append("")
    lines.append("Current user message:")
    lines.append(_content_text(last.get("content", "")))
    return "\n".join(lines)


def _final_response_text(items: List[ThreadItem]) -> str | None:
    """Extract the agent's final assistant message from completed items."""
    last_unknown_phase: str | None = None
    for item in reversed(items):
        thread_item = item.root if hasattr(item, "root") else item
        if not isinstance(thread_item, AgentMessageThreadItem):
            continue
        if thread_item.phase == MessagePhase.final_answer:
            return thread_item.text
        if thread_item.phase is None and last_unknown_phase is None:
            last_unknown_phase = thread_item.text
    return last_unknown_phase


def _run_codex_turn(
    result_queue: "queue.Queue",
    prompt: str,
    model: str,
    provider: str,
    cwd: str,
    cancel_event: threading.Event,
    client_box: Dict[str, Any],
) -> None:
    """
    Blocking worker: spin up one Codex client, run one turn, stream deltas.

    ``cancel_event`` is set by the consumer when the idle timeout fires; the
    stream loop checks it between events and bails out. ``client_box`` receives
    the live ``Codex`` client so the consumer can close it (killing the agent
    subprocess and cancelling the in-flight model request) from its own thread.

    Pushes tuples onto ``result_queue``:
      ("delta", text)   — incremental assistant text
      ("result", text)  — turn completed; text is the final response (may be None)
      ("error", detail) — turn failed or the SDK raised
      ("done", None)    — worker finished (always last)
    """
    try:
        with Codex(CodexConfig(cwd=cwd)) as codex:
            client_box["codex"] = codex
            thread = codex.thread_start(
                model=model,
                model_provider=provider,
                sandbox=Sandbox.full_access,
                approval_mode=ApprovalMode.deny_all,
            )
            handle = thread.turn(prompt)
            turn_id = handle.id

            items: List[ThreadItem] = []
            completed_turn = None

            for event in handle.stream():
                if cancel_event.is_set():
                    break
                payload = event.payload
                if isinstance(payload, AgentMessageDeltaNotification):
                    if payload.turn_id == turn_id and payload.delta:
                        result_queue.put(("delta", payload.delta))
                elif (
                    isinstance(payload, ItemCompletedNotification)
                    and payload.turn_id == turn_id
                ):
                    items.append(payload.item)
                elif (
                    isinstance(payload, TurnCompletedNotification)
                    and payload.turn.id == turn_id
                ):
                    completed_turn = payload

            if cancel_event.is_set():
                result_queue.put(("error", "cancelled"))
                return
            if completed_turn is None:
                result_queue.put(
                    ("error", "Codex turn ended without a completion event")
                )
                return

            turn = completed_turn.turn
            status = turn.status.value
            final_text = _final_response_text(items)

            if status == "completed":
                result_queue.put(("result", final_text))
            else:
                detail = f"Codex turn status: {status}"
                if turn.error is not None and turn.error.message:
                    detail += f" — {turn.error.message}"
                if final_text:
                    detail += f" (last response: {final_text})"
                result_queue.put(("error", detail))
    except Exception as exc:  # noqa: BLE001 — surface any SDK/runtime failure
        result_queue.put(("error", str(exc)))
    finally:
        result_queue.put(("done", None))


async def codex_chat_stream(
    messages: List[Dict[str, str]],
    model: str = "",
) -> AsyncIterator[Dict[str, Any]]:
    """
    Stream a chat completion through a per-call Codex SDK agent.

    Args:.
        messages: List of message dicts with 'role' and 'content'.
        model: Model name (optional; defaults to the configured default).

    Yields:.
        {"text": "<chunk>"} for incremental deltas (or the final response
        as a single chunk if no deltas arrived), or {"error": "…"} on
        failure or timeout.
    """
    settings = get_settings()
    model_id = model or settings.default_model
    provider = os.environ.get("ORCH_CODEX_PROVIDER", "local")
    cwd = os.environ.get("ORCH_AGENT_CWD", "") or str(PROJECT_ROOT)
    try:
        timeout = float(os.environ.get("ORCH_CODEX_TIMEOUT", "3600"))
    except ValueError:
        timeout = 3600.0

    # Multimodal (list) content can't go to the SDK as data URLs: decode any
    # images to files inside the agent cwd and reference them in the prompt.
    prompt = _build_prompt(_materialize_message_images(messages, cwd))
    if not prompt.strip():
        yield {"error": "No message content to send to the Codex agent"}
        return

    result_queue: "queue.Queue" = queue.Queue()
    cancel_event = threading.Event()
    client_box: Dict[str, Any] = {}
    worker = threading.Thread(
        target=_run_codex_turn,
        args=(result_queue, prompt, model_id, provider, cwd, cancel_event, client_box),
        name="codex-agent-turn",
        daemon=True,
    )
    worker.start()

    # Idle timeout: the deadline resets on every event from the agent, so only
    # a truly stalled turn times out (not one that is steadily making progress).
    deadline = time.monotonic() + timeout
    streamed_any_delta = False

    def _cancel_turn() -> None:
        """Best-effort teardown: drop the pending model request."""
        cancel_event.set()
        client = client_box.get("codex")
        if client is not None:
            try:
                client.close()
            except Exception:  # noqa: BLE001 — best-effort teardown
                pass

    try:
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise asyncio.TimeoutError
            kind, value = await asyncio.wait_for(
                asyncio.to_thread(result_queue.get), timeout=remaining
            )
            deadline = time.monotonic() + timeout
            if kind == "delta":
                streamed_any_delta = True
                yield {"text": value}
            elif kind == "result":
                # Avoid duplicating text already streamed as deltas.
                if not streamed_any_delta and value:
                    yield {"text": value}
                return
            elif kind == "error":
                if value == "cancelled":
                    continue
                yield {"error": value}
                return
            else:  # "done"
                return
    except asyncio.TimeoutError:
        # Cancel the in-flight turn: close the SDK client so the agent
        # subprocess is torn down and the pending model request is dropped.
        _cancel_turn()
        yield {"error": f"Codex agent idle for more than {timeout:g}s; turn cancelled"}
    except Exception as exc:  # noqa: BLE001
        _cancel_turn()
        yield {"error": str(exc)}
