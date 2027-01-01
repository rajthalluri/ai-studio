"""
Chat completion capability.

Handles streaming chat completion for text-only conversations.
"""
from __future__ import annotations

import json
from typing import Any, AsyncIterator, Dict, List, Optional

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
            # The Codex agent uses whatever model ~/.codex/config.toml +
            # ORCH_DEFAULT_MODEL resolve to; report the default as available.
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
