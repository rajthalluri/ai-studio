"""
Text-to-Speech capability.

Converts text to spoken audio using different TTS engines.
"""
from __future__ import annotations

import asyncio
import hashlib
import io
import json
import logging
import os
import subprocess
import tempfile
import wave
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional

from config import get_settings
from providers.registry import get_registry

logger = logging.getLogger(__name__)


class TTSCapability:
    """
    Text-to-Speech capability.

    Supports multiple TTS engines with pluggable backends.
    """

    def __init__(self):
        self.settings = get_settings()
        self.registry = get_registry()
        self._engines: Dict[str, Any] = {}

    async def text_to_speech(
        self,
        text: str,
        provider: str = "edge-tts",
        model: str = "en-US-JennyNeural",
        **kwargs,
    ) -> AsyncIterator[bytes]:
        """
        Convert text to speech audio.

        Args:.
            text: The text to convert to speech.
            provider: TTS provider (edge-tts, pyttsx3, openai, etc.).
            model: Model/voice ID.

        Yields.
            Audio bytes.
        """
        # Dispatch to the appropriate engine
        if provider == "edge-tts":
            async for audio in self._edge_tts(text, model, **kwargs):
                yield audio
        elif provider == "pyttsx3":
            async for audio in self._pyttsx3(text, model, **kwargs):
                yield audio
        elif provider == "openai":
            async for audio in self._openai_tts(text, model, **kwargs):
                yield audio
        elif provider == "omlx":
            # Pass everything through as kwargs: `voice` is a named parameter
            # of _omlx_kokoro and `model` is read from kwargs there.
            async for audio in self._omlx_kokoro(text, **kwargs):
                yield audio
        else:
            # Fallback to pyttsx3
            async for audio in self._pyttsx3(text, model, **kwargs):
                yield audio

    async def _omlx_kokoro(self, text: str, voice: str = "", **kwargs) -> AsyncIterator[bytes]:
        """
        Text-to-speech using the local oMLX server's Kokoro TTS endpoint
        (POST /v1/audio/speech, OpenAI-compatible schema).
        """
        import httpx

        provider_cfg = self.settings.get_provider("omlx")
        if provider_cfg is None or not provider_cfg.enabled:
            raise RuntimeError("oMLX provider is not enabled")

        model_id = kwargs.get("model") or self.settings.omlx_tts_model
        voice_id = voice if voice and voice != "default" else self.settings.omlx_tts_voice
        fmt = kwargs.get("format", "wav")

        # Kokoro speech rate multiplier (OpenAI-compatible "speed" param)
        try:
            speed = float(kwargs.get("speed", 1.0))
        except (TypeError, ValueError):
            speed = 1.0
        speed = max(0.5, min(2.0, speed))

        async with httpx.AsyncClient() as client:
            response = await client.post(
                f"{provider_cfg.base_url}/audio/speech",
                json={
                    "model": model_id,
                    "voice": voice_id,
                    "input": text[:4096],
                    "response_format": fmt,
                    "speed": speed,
                },
                timeout=120.0,
            )
            response.raise_for_status()
            yield response.content

    async def _edge_tts(self, text: str, voice: str, **kwargs) -> AsyncIterator[bytes]:
        """
        Text-to-speech using Edge TTS (free, high quality, multiple voices).

        Uses Microsoft Edge's online TTS service. No API key needed.
        """
        try:
            import edge_tts

            # edge_tts requires the voice to be specified as "voice"
            # The voice format is like "en-US-JennyNeural"
            communicate = edge_tts.Communicate(text, voice)

            # Collect audio chunks
            audio_data = b""
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    audio_data += chunk["data"]

            # Convert to WAV for better browser compatibility
            if audio_data:
                wav_data = self._mp3_to_wav(audio_data)
                yield wav_data

        except Exception as e:
            # Fallback to pyttsx3 if edge-tts fails
            async for audio in self._pyttsx3(text, voice, **kwargs):
                yield audio

    async def _pyttsx3(self, text: str, voice: str, **kwargs) -> AsyncIterator[bytes]:
        """
        Text-to-speech using pyttsx3 (local, offline).

        This is fully offline but lower quality than cloud TTS.
        """
        try:
            import pyttsx3

            # Create a temporary file to save the audio
            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
                temp_path = f.name

            # Initialize TTS
            engine = pyttsx3.init()

            # Set voice if specified (pyttsx3 uses voice IDs which are system-dependent)
            if voice and voice != "default":
                # Try to find a matching voice
                for v in engine.getProperty("voices"):
                    if voice.lower() in v.id.lower() or voice.lower() in v.name.lower():
                        engine.setProperty("voice", v.id)
                        break
                else:
                    # If no match, just use the first voice
                    voices = engine.getProperty("voices")
                    if voices:
                        engine.setProperty("voice", voices[0].id)

            # Set speech rate
            rate = kwargs.get("rate", 200)
            engine.setProperty("rate", rate)

            # Save to file
            engine.save_to_file(text, temp_path)
            engine.runAndWait()
            engine.stop()

            # Read the audio file
            if os.path.exists(temp_path):
                with open(temp_path, "rb") as f:
                    yield f.read()

            # Clean up
            try:
                os.unlink(temp_path)
            except Exception:
                pass

        except Exception as e:
            # If pyttsx3 fails, we cannot really do anything
            # Since we try both engines, this should rarely happen
            pass

    async def _openai_tts(self, text: str, voice: str, **kwargs) -> AsyncIterator[bytes]:
        """
        Text-to-speech using the OpenAI TTS API.

        Requires OPENAI_API_KEY environment variable.
        """
        try:
            import httpx

            api_key = os.environ.get("OPENAI_API_KEY", "")
            if not api_key:
                # Fallback to pyttsx3
                async for audio in self._pyttsx3(text, voice, **kwargs):
                    yield audio
                return

            # OpenAI TTS takes a voice like "alloy", "echo", "fable", etc.
            # Map common names to OpenAI voices if needed
            voice_map = {
                "en-US-JennyNeural": "alloy",
                "en-US-AriaNeural": "nova",
                "en-US-GuyNeural": "echo",
            }
            openai_voice = voice_map.get(voice, "alloy")

            async with httpx.AsyncClient() as client:
                response = await client.post(
                    "https://api.openai.com/v1/audio/speech",
                    headers={"Authorization": f"Bearer {api_key}"},
                    json={
                        "model": "tts-1",
                        "input": text[:4096],  # OpenAI has a limit
                        "voice": openai_voice,
                        "response_format": "mp3",
                    },
                    timeout=30.0,
                )
                response.raise_for_status()
                yield response.content

        except Exception as e:
            # Fallback
            async for audio in self._pyttsx3(text, voice, **kwargs):
                yield audio

    def _mp3_to_wav(self, mp3_data: bytes) -> bytes:
        """
        Convert MP3 data to WAV format.

        WAV is more broadly recognized by some clients.
        """
        try:
            import io
            from pydub import AudioSegment

            # Load MP3 from bytes
            audio = AudioSegment.from_mp3(io.BytesIO(mp3_data))

            # Convert to WAV
            wav_io = io.BytesIO()
            audio.export(wav_io, format="wav")
            return wav_io.getvalue()

        except ImportError:
            # If pydub not available, just return the MP3 data
            # (most modern clients can handle MP3)
            return mp3_data
        except Exception:
            return mp3_data

    def list_voices(self) -> List[Dict[str, str]]:
        """List available voices for each TTS engine."""
        voices = {
            "edge-tts": [
                {"id": "en-US-JennyNeural", "name": "Jenny (US English)", "locale": "en-US"},
                {"id": "en-US-AriaNeural", "name": "Aria (US English)", "locale": "en-US"},
                {"id": "en-US-GuyNeural", "name": "Guy (US English)", "locale": "en-US"},
                {"id": "en-GB-SoniaNeural", "name": "Sonia (UK English)", "locale": "en-GB"},
                {"id": "en-GB-RyanNeural", "name": "Ryan (UK English)", "locale": "en-GB"},
            ],
            "pyttsx3": {
                "id": "default",
                "name": "Default System Voice",
                "description": "Uses the default system voice",
            },
        }

        return voices
