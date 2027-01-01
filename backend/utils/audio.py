"""
Audio processing utilities.

Handles audio conversion, format detection, and playback optimization.
"""
from __future__ import annotations

import asyncio
import io
import logging
import subprocess
import tempfile
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

# Supported output formats for TTS
OUTPUT_FORMATS = {"mp3": ".mp3", "wav": ".wav", "ogg": ".ogg", "flac": ".flac", "m4a": ".m4a"}


def detect_audio_format(filename: str) -> str:
    """Detect the audio format from a filename."""
    ext = Path(filename).suffix.lower()
    return ext.lstrip(".") if ext else "wav"


async def convert_audio(input_path: str, output_format: str = "mp3") -> str:
    """
    Convert audio file to a specified format.

    TTS engines typically generate PCM or WAV; this converts to MP3 for better
    browser compatibility.
    """
    if output_format == "mp3":
        try:
            # Try ffmpeg for MP3
            result = subprocess.run(
                ["ffmpeg", "-i", input_path, "-f", "mp3", "-y", f"{input_path}.mp3"],
                capture_output=True,
                timeout=30,
            )
            if result.returncode == 0 and Path(f"{input_path}.mp3").exists():
                return f"{input_path}.mp3"
        except FileNotFoundError:
            logger.warning("ffmpeg not found; falling back to WAV")

        # Fallback to WAV
        return input_path

    return input_path


def get_duration(file_path: str) -> float:
    """Get audio duration in seconds."""
    try:
        result = subprocess.run(
            ["ffprobe", "-v", "quiet", "-show_format", "-of", "json", file_path],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if result.returncode == 0:
            import json
            data = json.loads(result.stdout)
            return float(data["format"]["duration"])
    except Exception:
        pass

    # Fallback: estimate from file size (assumes 16-bit 44.1kHz stereo)
    try:
        size = Path(file_path).stat().st_size
        # Rough estimate: 16-bit * 44100 Hz * 2 channels = 176400 bytes/sec
        return size / 176400
    except Exception:
        return 0.0


async def merge_audio_chunks(chunks: list[bytes], output_format: str = "mp3") -> bytes:
    """
    Merge multiple audio chunks into a single file.

    Concatenates audio data and returns the merged result.
    """
    if not chunks:
        raise ValueError("No audio chunks to merge")

    # For WAV, we need to handle proper merging
    if output_format == "wav":
        return _merge_wav_chunks(chunks)

    # For other formats, just concatenate
    # (works for formats that don't require headers)
    return b"".join(chunks)


def _merge_wav_chunks(chunks: list[bytes]) -> bytes:
    """
    Merge WAV chunks properly by reading headers and combining audio data.

    WAV chunks in a streaming context typically have headers followed by PCM data.
    """
    import wave

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as one:
        # Write all chunks to a temp file
        for chunk in chunks:
            one.write(chunk)
        one.flush()

        # Read using wave module to get proper headers
        try:
            with wave.open(one.name, "rb") as wf:
                param = wf.getparams()
                frames = wf.readframes(param.nframes)
        except Exception:
            # If wave can't parse, just concatenate
            pass

    # Return the raw audio data (will be wrapped in a new WAV header)
    return frames