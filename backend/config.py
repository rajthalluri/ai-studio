"""
Configuration and provider registry.

Holds runtime configuration for all providers (LM Studio, Ollama, etc.)
and capability settings. Loaded from environment variables with sensible
defaults so the app works out of the box.
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import Dict, List, Optional


def _env(key: str, default: str) -> str:
    return os.environ.get(key, default)


def _env_bool(key: str, default: bool) -> bool:
    val = os.environ.get(key)
    if val is None:
        return default
    return val.lower() in ("1", "true", "yes", "on")


@dataclass
class ProviderConfig:
    """Configuration for a single model provider (an OpenAI-compatible endpoint)."""
    id: str
    name: str
    base_url: str
    api_key: str = "not-needed"  # Local servers don't require a key
    enabled: bool = True
    # Optional: restrict to specific models, or leave empty to allow all
    allowed_models: List[str] = field(default_factory=list)


@dataclass
class Settings:
    """Global application settings."""
    host: str = _env("ORCH_HOST", "127.0.0.1")
    port: int = int(_env("ORCH_PORT", "8000"))
    data_dir: str = _env("ORCH_DATA_DIR", os.path.expanduser("~/.ai-studio"))

    # Provider endpoints. Users can point these at any OpenAI-compatible server:
    #   - LM Studio:   http://localhost:1234/v1
    #   - Ollama:      http://localhost:11434/v1
    #   - vLLM:        http://localhost:8000/v1
    #   - Any other:   set via env vars
    providers: Dict[str, ProviderConfig] = field(default_factory=dict)

    # Default model used when none is specified (override via ORCH_DEFAULT_MODEL)
    default_model: str = _env("ORCH_DEFAULT_MODEL", "Qwen4-35B-A3B-oQ6e-mtp")

    # Request settings
    request_timeout: float = float(_env("ORCH_REQUEST_TIMEOUT", "120"))
    max_tokens: int = int(_env("ORCH_MAX_TOKENS", "4096"))
    temperature: float = float(_env("ORCH_TEMPERATURE", "0.7"))

    # Feature toggles
    enable_tts: bool = _env_bool("ORCH_ENABLE_TTS", True)
    enable_stt: bool = _env_bool("ORCH_ENABLE_STT", True)

    # oMLX audio models (served by the local oMLX server's
    # OpenAI-compatible /v1/audio/* endpoints)
    omlx_stt_model: str = _env("OMLX_STT_MODEL", "whisper-large-v3-turbo-asr-fp16")
    omlx_tts_model: str = _env("OMLX_TTS_MODEL", "Kokoro-82M-bf16")
    omlx_tts_voice: str = _env("OMLX_TTS_VOICE", "af_heart")
    enable_image_gen: bool = _env_bool("ORCH_ENABLE_IMAGE_GEN", True)
    enable_vision: bool = _env_bool("ORCH_ENABLE_VISION", True)
    enable_docs: bool = _env_bool("ORCH_ENABLE_DOCS", True)

    # Storage paths
    @property
    def uploads_dir(self) -> str:
        return os.path.join(self.data_dir, "uploads")

    @property
    def outputs_dir(self) -> str:
        return os.path.join(self.data_dir, "outputs")

    @property
    def conversations_dir(self) -> str:
        return os.path.join(self.data_dir, "conversations")

    @property
    def models_cache_path(self) -> str:
        return os.path.join(self.data_dir, "models_cache.json")

    @property
    def tts_cache_path(self) -> str:
        return os.path.join(self.data_dir, "tts_cache.json")

    def ensure_dirs(self) -> None:
        """Create all required data directories."""
        for d in (
            self.data_dir,
            self.uploads_dir,
            self.outputs_dir,
            self.conversations_dir,
        ):
            os.makedirs(d, exist_ok=True)

    def get_provider(self, provider_id: str) -> Optional[ProviderConfig]:
        return self.providers.get(provider_id)

    def list_providers(self) -> List[ProviderConfig]:
        return [p for p in self.providers.values() if p.enabled]


# ---------------------------------------------------------------------------
# Default provider definitions
# -------------------------------------------------------------------
# These can be overridden via environment variables so users can point to
# their own local or remote OpenAI-compatible servers.
DEFAULT_PROVIDERS: List[ProviderConfig] = [
    ProviderConfig(
        id="lmstudio",
        name="LM Studio",
        base_url=_env("LMSTUDIO_BASE_URL", "http://localhost:1234/v1"),
        api_key=_env("LMSTUDIO_API_KEY", "not-needed"),
        enabled=_env_bool("LMSTUDIO_ENABLED", True),
    ),
    ProviderConfig(
        id="ollama",
        name="Ollama",
        base_url=_env("OLLAMA_BASE_URL", "http://localhost:11434/v1"),
        api_key=_env("OLLAMA_API_KEY", "not-needed"),
        enabled=_env_bool("OLLAMA_ENABLED", True),
    ),
    ProviderConfig(
        id="omlx",
        name="oMLX",
        base_url=_env("OMLX_BASE_URL", "http://127.0.0.1:9000/v1"),
        api_key=_env("OMLX_API_KEY", "not-needed"),
        enabled=_env_bool("OMLX_ENABLED", True),
    ),
    ProviderConfig(
        id="localai",
        name="LocalAI",
        base_url=_env("LOCALAI_BASE_URL", "http://localhost:8080/v1"),
        api_key=_env("LOCALAI_API_KEY", "not-needed"),
        enabled=_env_bool("LOCALAI_ENABLED", False),
    ),
    ProviderConfig(
        id="janai",
        name="Jan",
        base_url=_env("JAN_BASE_URL", "http://localhost:1337/v1"),
        api_key=_env("JAN_API_KEY", "not-needed"),
        enabled=_env_bool("JAN_ENABLED", False),
    ),
    ProviderConfig(
        id="openai",
        name="OpenAI",
        base_url=_env("OPENAI_BASE_URL", "https://api.openai.com/v1"),
        api_key=_env("OPENAI_API_KEY", ""),
        enabled=_env_bool("OPENAI_ENABLED", False),
    ),
]


def load_settings() -> Settings:
    """Build a Settings object from defaults + environment variables."""
    providers = {p.id: p for p in DEFAULT_PROVIDERS}

    # Allow override via a JSON config file if the user wants a persistent setup
    config_path = os.environ.get("ORCH_CONFIG_PATH", "")
    if config_path and os.path.isfile(config_path):
        try:
            import json
            with open(config_path, "r") as f:
                user_cfg = json.load(f)
            for pid, cfg in user_cfg.get("providers", {}).items():
                if pid in providers:
                    for k, v in cfg.items():
                        if hasattr(providers[pid], k):
                            setattr(providers[pid], k, v)
        except Exception:
            pass  # If config is malformed, ignore and use defaults

    settings = Settings(providers=providers)

    # Pick a default model if none is set
    if not settings.default_model:
        # Try to pick a sensible default from the first enabled provider
        for p in settings.list_providers():
            models = _list_models_quietly(p)
            if models:
                settings.default_model = models[0]
                break

    # Fallback if something goes wrong
    if not settings.default_model:
        settings.default_model = "local-model"

    return settings


def _list_models_quietly(provider: ProviderConfig) -> List[str]:
    """List models without raising on error (synchronous wrapper)."""
    try:
        from providers.openai_compat import OpenAICompatProvider
        import asyncio
        p = OpenAICompatProvider(provider)
        # Run the async method in a new event loop
        loop = asyncio.new_event_loop()
        try:
            models = loop.run_until_complete(p.list_models())
            return [m.get("id", "") for m in models if isinstance(m, dict) and m.get("id")]
        finally:
            loop.close()
    except Exception:
        return []


# Global settings instance (initialized on import via load_settings())
_settings: Optional[Settings] = None


def get_settings() -> Settings:
    global _settings
    if _settings is None:
        _settings = load_settings()
        _settings.ensure_dirs()
    return _settings
