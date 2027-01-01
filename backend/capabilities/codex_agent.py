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
import os
import queue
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
        return str(last.get("content", ""))

    prior = messages[:-1][-_MAX_CONTEXT_MESSAGES:]
    lines = ["Conversation so far:"]
    for msg in prior:
        role = msg.get("role", "user")
        speaker = "Assistant" if role == "assistant" else "User"
        lines.append(f"{speaker}: {msg.get('content', '')}")
    lines.append("")
    lines.append("Current user message:")
    lines.append(str(last.get("content", "")))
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
) -> None:
    """
    Blocking worker: spin up one Codex client, run one turn, stream deltas.

    Pushes tuples onto ``result_queue``:
      ("delta", text)   — incremental assistant text
      ("result", text)  — turn completed; text is the final response (may be None)
      ("error", detail) — turn failed or the SDK raised
      ("done", None)    — worker finished (always last)
    """
    try:
        with Codex(CodexConfig(cwd=cwd)) as codex:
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
        timeout = float(os.environ.get("ORCH_CODEX_TIMEOUT", "300"))
    except ValueError:
        timeout = 300.0

    prompt = _build_prompt(messages)
    if not prompt.strip():
        yield {"error": "No message content to send to the Codex agent"}
        return

    result_queue: "queue.Queue" = queue.Queue()
    worker = threading.Thread(
        target=_run_codex_turn,
        args=(result_queue, prompt, model_id, provider, cwd),
        name="codex-agent-turn",
        daemon=True,
    )
    worker.start()

    deadline = time.monotonic() + timeout
    streamed_any_delta = False

    try:
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise asyncio.TimeoutError
            kind, value = await asyncio.wait_for(
                asyncio.to_thread(result_queue.get), timeout=remaining
            )
            if kind == "delta":
                streamed_any_delta = True
                yield {"text": value}
            elif kind == "result":
                # Avoid duplicating text already streamed as deltas.
                if not streamed_any_delta and value:
                    yield {"text": value}
                return
            elif kind == "error":
                yield {"error": value}
                return
            else:  # "done"
                return
    except asyncio.TimeoutError:
        yield {"error": f"Codex agent timed out after {timeout:g}s"}
    except Exception as exc:  # noqa: BLE001
        yield {"error": str(exc)}
