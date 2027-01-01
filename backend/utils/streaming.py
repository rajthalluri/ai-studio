"""
Server-Sent Events (SSE) streaming helpers.

Provides a clean way to stream text chunks to clients.
"""
from __future__ import annotations

import asyncio
import json
from typing import Any, AsyncIterator, Dict


async def sse_generator(
    iterator: AsyncIterator[Dict[str, Any]],
    event_type: str = "message",
    data_field: str = "text",
    done_message: str = "DONE",
    buffer_size: int = 1,
) -> AsyncIterator[str]:
    """
    Wrap an async iterator in SSE formatted lines.

    Args.
        iterator:.
        event_type: The SSE event type (e.g., "message", "error").
        data_field: The JSON field name for the data payload.
        done_message: Sent as the final event to signal completion.
        buffer_size: Number of items to buffer before sending.

    Yields.
        Formatted SSE lines.
    """
    buffer = []
    for item in iterator:
        buffer.append(item)
        if len(buffer) >= buffer_size:
            for chunk in buffer:
                yield _format_sse(event_type, {data_field: chunk})
            buffer = []

    # Flush any remaining items
    if buffer:
        for chunk in buffer:
            yield _format_sse(event_type, {data_field: chunk})

    # Signal completion
    yield _format_sse("done", {"message": done_message})


def _format_sse(event_type: str, data: Dict[str, Any]) -> str:
    """Format a single SSE event."""
    return f"event: {event_type}\ndata: {json.dumps(data)}\n\n"


async def merge_async_iterators(*iterators: AsyncIterator[Any]) -> AsyncIterator[Any]:
    """
    Merge multiple async iterators into one.

    Used when handling parallel uploads or multi-part streams.
    """
    queue: asyncio.Queue = asyncio.Queue()
    sent = object()

    async def _pipe(it: AsyncIterator[Any]):
        try:
            async for item in it:
                await queue.put(item)
        finally:
            await queue.put(sent)

    tasks = [asyncio.create_task(_pipe(it)) for it in iterators]

    while True:
        item = await queue.get()
        if item is sent:
            # One iterator finished; check if others are done
            all_done = all(t.done() for t in tasks)
            if all_done:
                break
            continue
        yield item

    # Ensure all tasks are cleaned up
    for t in tasks:
        t.cancel()