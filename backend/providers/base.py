"""
Abstract base class for all model providers.

Every provider (LM Studio, Ollama, LocalAI, etc.) implements this interface,
which allows the orchestrator to swap providers without changing downstream code.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, AsyncIterable, AsyncIterator, Dict, List

from config import ProviderConfig


class BaseProvider(ABC):
    """
    Minimum contract a provider must fulfill.

    The orchestrator and all capability modules depend only on this interface,
    never on any specific provider implementation.
    """

    def __init__(self, provider_config: ProviderConfig):
        self.config = provider_config
        self.provider_name = provider_config.name
        self._client = None  # Set by subclasses if using an HTTP client

    @property
    @abstractmethod
    def default_base_url(self) -> str:
        """Default base URL for this provider, used when no config is provided."""
        ...

    @abstractmethod
    async def list_models(self) -> List[Dict[str, Any]]:
        """List models available on this provider."""
        ...

    @abstractmethod
    async def chat_stream(
        self,
        messages: List[Dict[str, Any]],
        model: str,
        **kwargs,
    ) -> AsyncIterator[Dict[str, Any]]:
        """
        Stream a chat completion.

        Yields.
        {"text": "<chunk>"}
        """
        ...

    async def chat(self, messages: List[Dict[str, Any]], model: str, **kwargs) -> str:
        """
        Non-streaming chat completion.

        Defaults to aggregating chat_stream() if the subclass does not
        override this.
        """
        raise NotImplementedError

    async def embed(self, text: str, model: str) -> List[float]:
        """
        Optional: produce an embedding vector for a text string.

        Most providers implement this; raise NotImplementedError if not supported.
        """
        raise NotImplementedError(f"{self.provider_name} does not support embeddings.")

    async def health_check(self) -> bool:
        """
        Optional: check if the provider is reachable.

        Default implementation tries a model list request. Subclasses can
        override for a lighter reachability check.
        """
        try:
            models = await self.list_models()
            return len(models) > 0
        except Exception:
            return False

    def _build_messages(self, messages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """
        Helper to normalize a message list into the provider's format.

        This is a no-op for OpenAI-compatible providers; other providers
        may override it.
        """
        return messages