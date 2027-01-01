"""
Provider registry and factory.

Manages provider instances and provides a unified interface for the orchestrator.
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional

from config import ProviderConfig, get_settings
from providers.base import BaseProvider
from providers.openai_compat import OpenAICompatProvider


class ProviderRegistry:
    """
    Registry of available providers.

    Handles provider instantiation, caching, and model management.
    """

    def __init__(self):
        self._providers: Dict[str, BaseProvider] = {}
        self._settings = get_settings()

    def _get_provider_instance(self, provider_id: str) -> BaseProvider:
        """Get a provider instance by ID."""
        config = self._settings.get_provider(provider_id)
        if not config:
            raise ValueError(f"Unknown provider: {provider_id}")

        key = f"{provider_id}:{config.base_url}:{config.api_key}"
        if key not in self._providers:
            self._providers[key] = OpenAICompatProvider(config)

        return self._providers[key]

    def list_providers(self) -> List[Dict[str, Any]]:
        """List all available providers."""
        return [
            {
                "id": p.id,
                "name": p.name,
                "base_url": p.base_url,
                "enabled": p.enabled,
            }
            for p in self._settings.list_providers()
        ]

    def get_provider(self, provider_id: str) -> BaseProvider:
        """Get a provider by ID, instantiate if needed."""
        return self._get_provider_instance(provider_id)

    async def list_models(self, provider_id: str) -> List[Dict[str, Any]]:
        """List models for a specific provider."""
        provider = self._get_provider_instance(provider_id)
        return await provider.list_models()

    def check_health(self, provider_id: str) -> bool:
        """Check if a provider is healthy."""
        try:
            provider = self._get_provider_instance(provider_id)
            return provider.health_check()
        except Exception:
            return False


# Global registry instance
_registry: Optional[ProviderRegistry] = None


def get_registry() -> ProviderRegistry:
    """Get the global provider registry."""
    global _registry
    if _registry is None:
        _registry = ProviderRegistry()
    return _registry