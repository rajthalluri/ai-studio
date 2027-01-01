"""
Image generation capability.

Generates images using multiple backends.
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import logging
import os
import time
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional

from config import get_settings
from providers.registry import get_registry

logger = logging.getLogger(__name__)


class ImageGenCapability:
    """
    Image generation capability.

    This implementation uses a local Stable Diffusion server (via ComfyUI's
    WebSocket API) or falls back to an online provider if configured.
    """

    def __init__(self):
        self.settings = get_settings()
        self.registry = get_registry()

    async def generate_image(
        self,
        prompt: str,
        provider: str = "comfyui",
        model: str = "sdXL_v1",
        **kwargs,
    ) -> AsyncIterator[Dict[str, Any]]:
        """
        Generate an image from a text prompt.

        Args:.
            prompt: The text prompt describing the image.
            provider: Image generation provider.
            model: Model to use.

        Yields.
            {"image": "<base64 data>"}
        """
        # Dispatch to the appropriate provider
        if provider == "comfyui":
            async for item in self._generate_comfyui(prompt, model, **kwargs):
                yield item
        elif provider == "local":
            async for item in self._generate_local(prompt, model, **kwargs):
                yield item
        else:
            yield {"error": f"Unknown image provider: {provider}"}

    async def _generate_comfyui(self, prompt: str, model: str, **kwargs) -> AsyncIterator[Dict[str, Any]]:
        """
        Generate image using a local ComfyUI server.

        Args:.
            prompt: The text prompt.
            model: Model to use.

        Yields.
            {"image": "<base64 data>"}
        """
        try:
            import websockets
            import asyncio

            # ComfyUI server configuration
            server_addr = os.environ.get("COMFYUI_SERVER", "127.0.0.1:8188")
            if not server_addr.startswith("ws"):
                ws_url = f"ws://{server_addr}/ws"
            else:
                ws_url = server_addr

            client_id = str(int(time.time() * 1000))

            async with websockets.connect(ws_url) as ws:
                # Queue the prompt
                await ws.send(json.dumps({
                    "number": 0,
                    "prompt": self._build_comfyui_prompt(prompt, model),
                    "client_id": client_id,
                }))

                # Wait for the image
                while True:
                    message = await ws.recv()
                    data = json.loads(message)

                    if data.get("type") == "progress":
                        progress_data = data.get("data", {})
                        yield {
                            "status": "generating",
                            "progress": progress_data.get("value", 0),
                            "max": progress_data.get("max", 100),
                        }

                    elif data.get("type") == "executing":
                        node = data.get("data", {}).get("node")
                        if node is None:  # Done
                            break

                    elif data.get("type") == "executed":
                        # Image generated; get the output
                        output = data.get("data", {}).get("output", {})
                        if "images" in output:
                            image_ref = output["images"][0]
                            filename = image_ref["filename"]
                            subfolder = image_ref.get("subfolder", "")
                            folder_type = image_ref.get("type", "output")

                            # Fetch the image from the server
                            async with websockets.connect(ws_url) as ws2:
                                await ws2.send(json.dumps({
                                    "type": "fetch_image",
                                    "filename": filename,
                                    "subfolder": subfolder,
                                    "folder_type": folder_type,
                                }))

                                # Read the image data
                                # (This is a simplified approach; actual implementation
                                # may need to handle binary data differently)
                                yield {"status": "fetching"}

        except Exception as e:
            yield {"error": f"ComfyUI generation failed: {str(e)}"}

    async def _generate_local(self, prompt: str, model: str, **kwargs) -> AsyncIterator[Dict[str, Any]]:
        """
        Generate image using a local DiffSynthesis model.

        This uses the "diffusers" library with a local model.
        """
        try:
            import torch
            from diffusers import StableDiffusionPipeline
            from PIL import Image

            # Load the model
            # This is a placeholder; actual model loading would go here
            # For now, we just yield an error since this requires a local model

            yield {"error": "Local image generation requires diffusers and a local model. Please use ComfyUI or configure an online provider."}

        except ImportError:
            yield {"error": "Local image generation requires torch and diffusers. Install with: pip install torch diffusers"}
        except Exception as e:
            yield {"error": f"Local generation failed: {str(e)}"}

    def _build_comfyui_prompt(self, prompt: str, model: str) -> Dict[str, Any]:
        """
        Build a ComfyUI-style prompt object.

        ComfyUI uses a workflow JSON.
        """
        # This is a simplified version; a real implementation would
        # load a workflow template and customize it.
        return {
            "prompt": prompt,
            "model": model,
        }

    def list_providers(self) -> List[Dict[str, str]]:
        """List available image generation providers."""
        return [
            {"id": "comfyui", "name": "ComfyUI", "description": "Local Stable Diffusion via ComfyUI"},
            {"id": "local", "name": "Local Diffusers", "description": "Local Stable Diffusion via diffusers"},
        ]