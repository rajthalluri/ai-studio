"""
Speech-to-Text capability.

Converts audio to text using local or cloud speech recognition.
"""
from __future__ import annotations

import io
import logging
import os
import tempfile
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional

from config import get_settings
from providers.registry import get_registry

logger = logging.getLogger(__name__)


class STTCapability:
    """
    Speech-to-Text capability.

    Supports local speech recognition via whisper.
    """

    def __init__(self):
        self.settings = get_settings()
        self.registry = get_registry()
        self._model = None

    async def transcribe(
        self,
        audio_path: str,
        provider: str = "whisper",
        model: str = "whisper-1",
        **kwargs,
    ) -> AsyncIterator[Dict[str, Any]]:
        """
        Transcribe audio to text.

        Args:.
            audio_path: Path to the audio file.
            provider: STT provider (whisper, etc.).
            model: Model ID.

        Yields.
            {"text": "<transcribed text>"}
        """
        # Dispatch to the appropriate provider
        if provider == "whisper":
            async for result in self._whisper(audio_path, model, **kwargs):
                yield result
        elif provider == "omlx":
            async for result in self._omlx_whisper(audio_path, model, **kwargs):
                yield result
        else:
            yield {"error": f"Unknown STT provider: {provider}"}

    async def _omlx_whisper(self, audio_path: str, model: str = "", **kwargs) -> AsyncIterator[Dict[str, Any]]:
        """
        Transcribe audio using the local oMLX server's Whisper STT endpoint
        (POST /v1/audio/transcriptions, OpenAI-compatible schema).
        """
        try:
            import httpx

            provider_cfg = self.settings.get_provider("omlx")
            if provider_cfg is None or not provider_cfg.enabled:
                yield {"error": "oMLX provider is not enabled"}
                return

            file_path = Path(audio_path)
            if not file_path.exists():
                yield {"error": f"Audio file not found: {audio_path}"}
                return

            model_id = model if model and model != "whisper-1" else self.settings.omlx_stt_model

            async with httpx.AsyncClient() as client:
                with open(audio_path, "rb") as f:
                    response = await client.post(
                        f"{provider_cfg.base_url}/audio/transcriptions",
                        files={"file": (file_path.name, f)},
                        data={"model": model_id},
                        timeout=120.0,
                    )

            if response.status_code == 200:
                result = response.json()
                yield {"text": result.get("text", "")}
            else:
                yield {"error": f"oMLX STT error ({response.status_code}): {response.text}"}

        except Exception as e:
            yield {"error": f"oMLX transcription failed: {str(e)}"}

    async def _whisper(self, audio_path: str, model: str, **kwargs) -> AsyncIterator[Dict[str, Any]]:
        """
        Transcribe audio using local whisper.

        This is fully offline but requires model download on first use.
        """
        try:
            import whisper

            # Load whisper model (downloads on first use)
            # Using "base" model by default, can be overridden
            model_name = model if model != "whisper-1" else "base"

            # Cache the model
            if self._model is None:
                self._model = whisper.load_model(model_name)

            # Transcribe
            result = self._model.transcribe(audio_path)

            yield {"text": result.get("text", "")}

        except ImportError:
            # If whisper not available, try openai API
            async for result in self._openai_whisper(audio_path, model, **kwargs):
                yield result

        except Exception as e:
            # Fallback to OpenAI API if available
            async for result in self._openai_whisper(audio_path, model, **kwargs):
                yield result

    async def _openai_whisper(self, audio_path: str, model: str, **kwargs) -> AsyncIterator[Dict[str, Any]]:
        """
        Transcribe audio using the OpenAI Whisper API.

        Requires OPENAI_API_KEY environment variable.
        """
        try:
            import httpx

            api_key = os.environ.get("OPENAI_API_KEY", "")
            if not api_key:
                yield {"error": "No STT available: Install openai-whisper or set OPENAI_API_KEY"}
                return

            # Prepare the file for upload
            file_path = Path(audio_path)
            if not file_path.exists():
                yield {"error": f"Audio file not found: {audio_path}"}
                return

            # OpenAI Whisper API has a 25MB limit
            if file_path.stat().st_size > 25 * 1024 * 1024:
                yield {"error": "Audio file too large (max 25MB)"}
                return

            async with httpx.AsyncClient() as client:
                with open(audio_path, "rb") as f:
                    response = await client.post(
                        "https://api.openai.com/v1/audio/transcriptions",
                        headers={"Authorization": f"Bearer {api_key}"},
                        files={"file": (file_path.name, f, "audio/mpeg")},
                        data={"model": model if model != "whisper-1" else "whisper-1"},
                        timeout=60.0,
                    )

                if response.status_code == 200:
                    result = response.json()
                    yield {"text": result.get("text", "")}
                else:
                    yield {"error": f"OpenAI API error: {response.text}"}

        except Exception as e:
            yield {"error": f"Transcription failed: {str(e)}"}

    def list_models(self) -> List[Dict[str, str]]:
        """List available Whisper models."""
        return [
            {"id": self.settings.omlx_stt_model, "name": "oMLX Whisper Large v3 Turbo", "description": "Local oMLX server (recommended)"},
            {"id": "tiny", "name": "Tiny (72.1M params)", "description": "Fastest, least accurate"},
            {"id": "base", "name": "Base (74M params)", "description": "Good balance of speed/accuracy"},
            {"id": "small", "name": "Small (244M params)", "description": "Better accuracy"},
            {"id": "medium", "name": "Medium (769M params)", "description": "High accuracy"},
            {"id": "large", "name": "Large (1550M params)", "description": "Most accurate"},
        ]
