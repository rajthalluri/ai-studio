"""
Provider module.

Exports the provider registry and base provider interface.
"""
from providers.base import BaseProvider
from providers.registry import ProviderRegistry, get_registry

__all__ = ["BaseProvider", "ProviderRegistry", "get_registry"]