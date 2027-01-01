"""
Vision capability — image understanding and analysis.

Handles image uploads, optimizations, and AI analysis of images.
"""
from __future__ import annotations

import base64
import json
import logging
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional

from config import get_settings
from providers.registry import get_registry

logger = logging.getLogger(__name__)


class VisionCapability:
    """
    Vision capability for analyzing images with AI.

    Supports image upload, optional compression, and analysis with any
    vision-capable model.
    """

    def __init__(self):
        self.settings = get_settings()
        self.registry = get_registry()

    async def analyze_image(
        self,
        image_path: str,
        prompt: str = "What do you see in this image?",
        provider: str = "lmstudio",
        model: str = "",
        **kwargs,
    ) -> str:
        """
        Analyze an image with vision model.

        Args:.
            image_path: Path to the image file.
            prompt: The prompt for the model.
            provider: Provider ID.
            model: Model ID (optional).

        Returns.
            The model's response about the image.
        """
        # Get the provider instance
        try:
            provider_instance = self.registry.get_provider(provider)
        except Exception as e:
            return f"Error: {str(e)}"

        # Determine model
        if not model:
            model = self.settings.default_model

        try:
            # Read image base64
            image_b64 = self._encode_image(image_path)

            # Build vision message
            messages = self._build_vision_messages(image_b64, prompt)

            # Get response
            response = ""
            async for chunk in provider_instance.chat_stream(
                messages=messages,
                model=model,
                **kwargs,
            ):
                if "text" in chunk:
                    response += chunk["text"]
                elif "error" in chunk:
                    return f"Error: {chunk['error']}"

            return response or "No response generated"

        except Exception as e:
            return f"Error: {str(e)}"

    async def analyze_image_stream(
        self,
        image_path: str,
        prompt: str = "What do you see in this image?",
        provider: str = "lmstudio",
        model: str = "",
        **kwargs,
    ) -> AsyncIterator[Dict[str, Any]]:
        """
        Stream an image analysis.

        Args:.
            image_path: Path to the image file.
            prompt: The prompt for the model.
            provider: Provider ID.
            model: Model ID.

        Yields.
            {"text": "<chunk>"}
        """
        # Get the provider instance
        try:
            provider_instance = self.registry.get_provider(provider)
        except Exception as e:
            yield {"error": str(e)}
            return

        # Determine model
        if not model:
            model = self.settings.default_model

        try:
            # Read image base64
            image_b64 = self._encode_image(image_path)

            # Build vision message
            messages = self._build_vision_messages(image_b64, prompt)

            # Stream the response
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

    async def _resolve_model(self, provider_id: str, model: str) -> str:
        """
        Resolve the model to use for vision when the caller did not specify one.

        Prefers the configured default when it is actually available on the
        provider; otherwise falls back to the first model the provider lists.
        """
        default = self.settings.default_model
        try:
            models = await self.registry.list_models(provider_id)
            ids = [m.get("id") for m in models if m.get("id")]
            if ids:
                if default in ids:
                    return default
                return ids[0]
        except Exception:
            pass
        return default

    async def analyze_image_base64(
        self,
        image_b64: str,
        prompt: str = "What do you see in this image?",
        provider: str = "",
        model: str = "",
        **kwargs,
    ) -> AsyncIterator[Dict[str, Any]]:
        """
        Stream an analysis of a base64-encoded image (no file on disk).

        Args:.
            image_b64: Base64-encoded image bytes (no data: prefix).
            prompt: The prompt for the model.
            provider: Provider ID (empty falls back to the default VLM provider).
            model: Model ID (empty resolves against the provider's model list).

        Yields.
            {"text": "<chunk>"} or {"error": "<message>"}
        """
        if not provider:
            provider = "omlx"

        try:
            provider_instance = self.registry.get_provider(provider)
        except Exception as e:
            yield {"error": str(e)}
            return

        if not model:
            model = await self._resolve_model(provider, model)

        try:
            messages = self._build_vision_messages(image_b64, prompt)
            async for chunk in provider_instance.chat_stream(
                messages=messages,
                model=model,
                **kwargs,
            ):
                if "text" in chunk:
                    yield {"text": chunk["text"]}
                elif "error" in chunk:
                    yield {"error": chunk["error"]}
        except Exception as e:
            yield {"error": str(e)}

    def _encode_image(self, image_path: str) -> str:
        """Encode an image to base64 string."""
        image_path = Path(image_path)
        if not image_path.exists():
            raise FileNotFoundError(f"Image file not found: {image_path}")

        with open(image_path, "rb") as f:
            return base64.b64encode(f.read()).decode()

    @staticmethod
    def _detect_mime(image_b64: str) -> str:
        """Guess the image MIME type from the base64 payload prefix."""
        if image_b64.startswith("iVBOR"):
            return "image/png"
        if image_b64.startswith("/9j/"):
            return "image/jpeg"
        if image_b64.startswith("R0lGOD"):
            return "image/gif"
        if image_b64.startswith("UklGR"):
            return "image/webp"
        return "image/jpeg"

    def _build_vision_messages(self, image_b64: str, prompt: str) -> List[Dict]:
        """Build a messages list with image data."""
        mime = self._detect_mime(image_b64)
        return [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:{mime};base64,{image_b64}"},
                    },
                ],
            }
        ]

    def get_supported_formats(self) -> List[str]:
        """List the supported image formats."""
        return (
            self.settings.vision.get("supported_formats", ["jpeg", "png", "gif", "webp", "tiff", "bmp"])
            if hasattr(self.settings, "vision")
            else ["jpeg", "png", "gif", "webp", "tiff", "bmp"]
        )

    def optimize_image(
        self,
        image_data: bytes,
        filename: str = "image.jpg",
        max_width: int = 1920,
        max_height: int = 1080,
    ) -> bytes:
        """
        Optimize image: convert to JPEG, resize if dimensions are too large.

        Args:.
            image_data: Original image bytes
            filename: Original filename (used to detect extension)
            max_width: Maximum width in pixels
            max_height: Maximum height in pixels

        Returns.
            Optimized image bytes (JPEG)
        """
        from PIL import Image
        import io

        img = Image.open(io.BytesIO(image_data))

        # Convert to RGB if necessary (for PNG with transparency, etc.)
        if img.mode in ("RGBA", "P", "LA"):
            # Create white background for transparency
            background = Image.new("RGB", img.size, (255, 255, 255))
            if img.mode == "P":
                img = img.convert("RGBA")
            background.paste(img, mask=img.split()[-1] if "A" in img.mode else None)
            img = background
        elif img.mode != "RGB":
            img = img.convert("RGB")

        # Resize if dimensions are too large
        w, h = img.size
        if w > max_width or h > max_height:
            # Calculate new dimensions maintaining aspect ratio
            ratio = min(max_width / w, max_height / h)
            new_w = int(w * ratio)
            new_h = int(h * ratio)
            img = img.resize((new_w, new_h), Image.Resampling.LANCZOS)

        # Save to bytes in JPEG format
        output = io.BytesIO()
        img.save(output, format="JPEG", quality=85, optimize=True)
        return output.getvalue()
