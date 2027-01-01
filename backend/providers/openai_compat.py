"""
OpenAI-compatible chat provider.

Works with any server that exposes an OpenAI-compatible /v1/chat/completions
endpoint: LM Studio, Ollama, LocalAI, vLLM, etc.
"""
from __future__ import annotations

import json
from typing import Any, AsyncIterator, Dict, List

import httpx

from config import ProviderConfig
from providers.base import BaseProvider


class OpenAICompatProvider(BaseProvider):
    """
    A provider that talks to an OpenAI-compatible HTTP API.

    This is the workhorse provider for LM Studio, Ollama, LocalAI, and any
    other server that exposes /v1/chat/completions.
    """

    def __init__(self, provider_config: ProviderConfig):
        super().__init__(provider_config)
        self.base_url = provider_config.base_url.rstrip("/")
        self.api_key = provider_config.api_key or "not-needed"
        # Timeout in seconds for HTTP requests. Local servers can be slow on
        # first token, so we use a generous default.
        self.timeout = 120.0

        # Build an httpx client keyed to this provider's base_url
        self._client = httpx.AsyncClient(
            base_url=self.base_url,
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
            },
            timeout=httpx.Timeout(self.timeout, connect=10.0),
        )

    @property
    def default_base_url(self) -> str:
        return self.base_url

    async def list_models(self) -> List[Dict[str, Any]]:
        """List models from the OpenAI-compatible endpoint."""
        try:
            resp = await self._client.get("/models")
            resp.raise_for_status()
            data = resp.json()
            models = data.get("data", [])
            return [
                {
                    "id": m.get("id", "unknown"),
                    "object": m.get("object", "model"),
                    "created": m.get("created", 0),
                    "owned_by": m.get("owned_by", "unknown"),
                }
                for m in models
            ]
        except Exception:
            return []

    async def chat_stream(
        self,
        messages: List[Dict[str, Any]],
        model: str,
        **kwargs,
    ) -> AsyncIterator[Dict[str, Any]]:
        """
        Stream a chat completion from the OpenAI-compatible endpoint.

        Yields.
        {"text": "<chunk>"}
        """
        payload = {
            "model": model,
            "messages": self._normalize_messages(messages),
            "stream": True,
            **{k: v for k, v in kwargs.items() if v is not None},
        }

        async with self._client.stream(
            "POST", "/chat/completions", json=payload
        ) as response:
            if response.status_code >= 400:
                error_body = await response.aread()
                raise RuntimeError(
                    f"Provider error {response.status_code}: "
                    + self._extract_error_message(error_body)
                )

            async for line in response.aiter_lines():
                if not line.startswith("data: "):
                    continue
                data_str = line[6:].strip()
                if data_str == "[DONE]":
                    break
                try:
                    chunk = json.loads(data_str)
                    choice = chunk.get("choices", [{}])[0]
                    delta = choice.get("delta", {})
                    text = delta.get("content", "")
                    if text:
                        yield {"text": text}
                except json.JSONDecodeError:
                    continue

    async def chat(self, messages: List[Dict[str, Any]], model: str, **kwargs) -> str:
        """
        Non-streaming chat completion.

        Aggregates the stream into a single string.
        """
        payload = {
            "model": model,
            "messages": self._normalize_messages(messages),
            "stream": False,
            **{k: v for k, v in kwargs.items() if v is not None},
        }

        resp = await self._client.post("/chat/completions", json=payload)
        if resp.status_code >= 400:
            raise RuntimeError(
                f"Provider error {resp.status_code}: "
                + self._extract_error_message(resp.content)
            )
        data = resp.json()
        return data["choices"][0]["message"]["content"]

    @staticmethod
    def _extract_error_message(body: bytes) -> str:
        """
        Pull a human-readable message out of a provider error body.

        OpenAI-compatible servers usually return
        {"error": {"message": "..."}}; fall back to the raw (trimmed) body.
        """
        text = body.decode(errors="replace").strip()
        try:
            parsed = json.loads(text)
        except (json.JSONDecodeError, ValueError):
            return text[:500]
        error = parsed.get("error") if isinstance(parsed, dict) else None
        if isinstance(error, dict) and error.get("message"):
            return str(error["message"])[:500]
        if isinstance(error, str) and error:
            return error[:500]
        if isinstance(parsed, dict) and parsed.get("message"):
            return str(parsed["message"])[:500]
        return text[:500]

    def _normalize_messages(self, messages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """
        Normalize messages to the OpenAI format.

        Handles the conversion from internal message representations.
        """
        normalized = []
        for msg in messages:
            if isinstance(msg, dict):
                if "role" in msg and "content" in msg:
                    normalized.append({"role": msg["role"], "content": msg["content"]})
                elif "role" in msg:
                    normalized.append({"role": msg["role"], "content": ""})
            else:
                # If a string is passed, treat it as a user message
                normalized.append({"role": "user", "content": str(msg)})
        return normalized

    async def embed(self, text: str, model: str) -> List[float]:
        """
        Create an embedding vector for a text string.

        Some OpenAI-compatible providers support embeddings.
        """
        payload = {"model": model, "input": text}
        resp = await self._client.post("/embeddings", json=payload)
        resp.raise_for_status()
        data = resp.json()
        return data["data"][0]["embedding"]

    async def health_check(self) -> bool:
        """Check if the provider is reachable."""
        try:
            models = await self.list_models()
            return len(models) > 0
        except Exception:
            return False
