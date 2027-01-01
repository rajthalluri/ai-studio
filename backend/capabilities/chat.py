"""
Chat completion capability.

Handles streaming chat completion for text-only conversations.
"""
from __future__ import annotations

import json
import os
import tomllib
from typing import Any, AsyncIterator, Dict, List, Optional

import httpx

from config import get_settings
from providers.registry import get_registry


class ChatCapability:
    """
    Chat completion capability.

    This is the primary way users interact with the system — sending
    messages and receiving streamed responses.
    """

    def __init__(self):
        self.settings = get_settings()
        self.registry = get_registry()

    async def _resolve_default_model(self, provider: str) -> str:
        """
        Resolve the model to use when the caller did not specify one.

        Prefers the configured default (e.g. ORCH_DEFAULT_MODEL) when it is
        actually available on the provider; otherwise falls back to the
        first model the provider reports.
        """
        default = self.settings.default_model
        models = await self.list_models(provider)
        if models:
            ids = [m.get("id") for m in models]
            if default and default in ids:
                return default
            return ids[0]
        return default

    async def chat_stream(
        self,
        messages: List[Dict[str, str]],
        provider: str = "lmstudio",
        model: str = "",
        **kwargs,
    ) -> AsyncIterator[Dict[str, Any]]:
        """
        Stream a chat completion.

        Args:.
            messages: List of message dicts with 'role' and 'content'.
            provider: Provider ID (e.g., "lmstudio", "ollama").
            model: Model name (optional, defaults to first available).

        Yields.
            {"text": "<chunk>"}
        """
        settings = get_settings()

        # The "codex" provider routes through the Codex SDK agent rather
        # than the plain OpenAI-compatible provider registry.
        if provider == "codex":
            try:
                from capabilities.codex_agent import codex_chat_stream
            except Exception as e:
                yield {"error": f"Failed to load Codex agent capability: {e}"}
                return
            async for chunk in codex_chat_stream(messages, model):
                yield chunk
            return

        # Get the provider instance
        try:
            provider_instance = self.registry.get_provider(provider)
        except Exception as e:
            yield {"error": str(e)}
            return

        # Determine model (configured default, validated against provider)
        if not model:
            model = await self._resolve_default_model(provider)

        try:
            # Stream the chat completion from the provider
            async for chunk in provider_instance.chat_stream(
                messages=messages,
                model=model,
                **kwargs,
            ):
                if "text" in chunk:
                    yield {"text": chunk["text"]}
                elif "error" in chunk:
                    yield {"error": chunk["error"]}
                else:
                    yield {"text": str(chunk)}

        except Exception as e:
            yield {"error": str(e)}

    async def chat(
        self,
        messages: List[Dict[str, str]],
        provider: str = "lmstudio",
        model: str = "",
        **kwargs,
    ) -> str:
        """
        Non-streaming chat completion.

        Args:.
            messages: List of message dicts with 'role' and 'content'.
            provider: Provider ID.
            model: Model name.

        Returns.
            The assistant's response text.
        """
        # Get the provider instance
        try:
            provider_instance = self.registry.get_provider(provider)
        except Exception as e:
            return f"Error: {str(e)}"

        # Determine model (configured default, validated against provider)
        if not model:
            model = await self._resolve_default_model(provider)

        try:
            full_response = ""
            async for chunk in provider_instance.chat_stream(
                messages=messages,
                model=model,
                **kwargs,
            ):
                if "text" in chunk:
                    full_response += chunk["text"]
                elif "error" in chunk:
                    return f"Error: {chunk['error']}"

            return full_response

        except Exception as e:
            return f"Error: {str(e)}"

    async def list_models(self, provider: str = "lmstudio") -> List[Dict[str, Any]]:
        """List available models for a provider."""
        if provider == "codex":
            # The Codex agent talks to whatever provider ~/.codex/config.toml
            # resolves (ORCH_CODEX_PROVIDER, default "local"). Query that
            # server's /models endpoint directly so the UI shows the real
            # list; fall back to the configured default if unreachable.
            models = await self._list_codex_models()
            if models:
                return models
            return [
                {
                    "id": self.settings.default_model,
                    "object": "model",
                    "created": 0,
                    "owned_by": "codex-agent",
                }
            ]
        try:
            provider_instance = self.registry.get_provider(provider)
            return await provider_instance.list_models()
        except Exception as e:
            return []

    async def _list_codex_models(self) -> List[Dict[str, Any]]:
        """Fetch the model list from the server the Codex agent is configured to use."""
        provider_name = os.environ.get("ORCH_CODEX_PROVIDER", "local")
        base_url = None
        config_path = os.path.expanduser("~/.codex/config.toml")
        try:
            with open(config_path, "rb") as f:
                config = tomllib.load(f)
            provider_cfg = config.get("model_providers", {}).get(provider_name, {})
            base_url = provider_cfg.get("base_url")
        except (OSError, tomllib.TOMLDecodeError):
            return []
        if not base_url:
            return []
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(10.0, connect=5.0)
            ) as client:
                resp = await client.get(f"{base_url.rstrip('/')}/models")
                resp.raise_for_status()
                data = resp.json()
            return [
                {
                    "id": m.get("id", "unknown"),
                    "object": m.get("object", "model"),
                    "created": m.get("created", 0),
                    "owned_by": m.get("owned_by", "codex-agent"),
                }
                for m in data.get("data", [])
            ]
        except Exception:
            return []
