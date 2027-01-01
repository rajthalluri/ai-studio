"""
Task router and orchestrator.

Routes incoming requests to the appropriate capability modules.
"""
from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from config import get_settings
from capabilities.chat import ChatCapability
from capabilities.vision import VisionCapability
from capabilities.pdf import PDFCapability
from capabilities.excel import ExcelCapability
from capabilities.tts import TTSCapability
from capabilities.stt import STTCapability
from capabilities.image_gen import ImageGenCapability

logger = logging.getLogger(__name__)


class TaskRouter:
    """
    Routes tasks to the appropriate capability.

    Matches text to a capability.
    """

    def __init__(self):
        self.settings = get_settings()
        self.chat = ChatCapability()
        self.vision = VisionCapability()
        self.pdf = PDFCapability()
        self.excel = ExcelCapability()
        self.tts = TTSCapability()
        self.stt = STTCapability()
        self.image_gen = ImageGenCapability()

    async def process(self, request: Dict[str, Any]) -> Any:
        """
        Route to the appropriate capability.

        Args:.
            request: The request dict.

        Returns.
            The result from the capability.
        """
        capability = request.get("capability", "")
        provider = request.get("provider", "auto")
        params = request.get("params", {})

        # Handle images
        if capability == "image":
            return await self._handle_image(params, provider)

        # Handle documents
        elif capability == "document":
            return await self._handle_document(params, provider)

        # Handle audio
        elif capability == "audio":
            return await self._handle_audio(params, provider)

        # Handle chat
        elif capability == "chat":
            return await self._handle_chat(params, provider)

        else:
            return {"error": f"Unknown capability: {capability}"}

    async def _handle_chat(self, params: Dict[str, Any], provider: str) -> Any:
        """Handle a chat request."""
        messages = params.get("messages", [])
        model = params.get("model", "")

        if not messages:
            yield {"error": "No messages provided"}
            return

        # Get stream or non-stream response
        if params.get("stream", True):
            async for chunk in self.chat.chat_stream(messages, provider, model):
                yield chunk
        else:
            # Non-streaming
            response = ""
            async for chunk in self.chat.chat_stream(messages, provider, model):
                if "text" in chunk:
                    response += chunk["text"]
                elif "error" in chunk:
                    yield {"error": chunk["error"]}
                    return
            yield {"response": response}

    async def _handle_image(self, params: Dict[str, Any], provider: str) -> Any:
        """Handle an image or image analysis request."""
        action = params.get("action", "")

        if action == "generate":
            # Image generation
            image = params.get("image", "")
            model = params.get("model", "sd-xl")
            result = {}
            async for chunk in self.image_gen.generate_image(image, model):
                if "error" in chunk:
                    yield {"error": chunk["error"]}
                    return
                if "status" in chunk:
                    result["status"] = chunk["status"]
                    result["progress"] = chunk.get("progress", "")
                if "image" in chunk:
                    result["image"] = chunk["image"]
            if not result:
                yield {"error": "Image generation failed"}
            else:
                yield result

        elif action == "analyze":
            # Image analysis
            filepath = params.get("filepath")
            if not filepath:
                yield {"error": "No filepath provided"}
                return
            question = params.get("question", "What do you see in this image?")
            model = params.get("model", "gpt-4-vision-preview")

            # Get the response
            response = ""
            async for chunk in self.vision.analyze_image_stream(filepath, question, model):
                if "error" in chunk:
                    yield {"error": chunk["error"]}
                    return
                if "text" in chunk:
                    response += chunk["text"]
            yield {"response": response, "type": "image_analysis"}

        else:
            yield {"error": f"Unknown image action: {action}"}

    async def _handle_document(self, params: Dict[str, Any], provider: str) -> Any:
        """Handle a document request."""
        # Get the document path
        doc_path = params.get("filepath")
        if not doc_path:
            yield {"error": "No filepath provided"}
            return

        # Get the document type
        doc_type = params.get("type", "auto")
        if doc_type == "auto":
            ext = Path(doc_path).suffix.lower()
            if ext in [".pdf"]:
                doc_type = "pdf"
            elif ext in [".xlsx", ".xls", ".csv"]:
                doc_type = "excel"
            else:
                doc_type = "text"

        # Handle PDFs
        if doc_type == "pdf":
            model = params.get("model", "gpt-4")

            try:
                # Extract text from PDF
                content = await self.pdf._extract_text(doc_path)
                if not content:
                    yield {"error": "Could not extract text from PDF"}
                    return

                # Summarize or extract text from PDF
                async for chunk in self.pdf.read_pdf(doc_path, model):
                    if "error" in chunk:
                        yield {"error": chunk["error"]}
                        return
                    if "text" in chunk:
                        # Yield each text chunk
                        yield {"text": chunk["text"]}

            except Exception as e:
                yield {"error": str(e)}

        # Handle Excel
        elif doc_type == "excel":
            model = params.get("model", "gpt-4")

            try:
                # Extract data from Excel
                content = await self.excel._extract_data(doc_path)
                if not content:
                    yield {"error": "Could not extract data from Excel"}
                    return

                # Summarize or extract text from Excel
                async for chunk in self.excel.read_excel(doc_path, model):
                    if "error" in chunk:
                        yield {"error": chunk["error"]}
                        return
                    if "text" in chunk:
                        # Yield each text chunk
                        yield {"text": chunk["text"]}

            except Exception as e:
                yield {"error": str(e)}

        else:
            yield {"error": f"Unsupported document type: {doc_type}"}

    async def _handle_audio(self, params: Dict[str, Any], provider: str) -> Any:
        """Handle an audio request."""
        action = params.get("action", "")

        if action == "transcribe":
            # Transcribe audio
            filepath = params.get("filepath")
            if not filepath:
                yield {"error": "No filepath provided"}
                return

            model = params.get("model", "whisper-1")
            language = params.get("language", None)

            # Get the transcription
            response = ""
            async for chunk in self.stt.transcribe(filepath, model, language=language):
                if "error" in chunk:
                    yield {"error": chunk["error"]}
                    return
                if "text" in chunk:
                    response += chunk["text"]
            yield {"text": response, "type": "transcription"}

        elif action == "speak":
            # Text-to-speech
            text = params.get("text")
            if not text:
                yield {"error": "No text provided"}
                return

            voice = params.get("voice", "default")
            speed = params.get("speed", 1.0)
            format = params.get("format", "mp3")

            # Generate speech
            async for chunk in self.tts.text_to_speech(text, voice=voice, speed=speed, format=format):
                if "error" in chunk:
                    yield {"error": chunk["error"]}
                    return
                if "audio" in chunk:
                    # Yield the audio data directly
                    yield {"audio": chunk["audio"], "status": "generating"}
                elif "status" in chunk:
                    yield {"status": chunk["status"]}

        # Handle both upload / download
        elif action == "listen":
            # List voices available
            voice = params.get("voice", "default")
            model = params.get("model", "gpt-4")

            # Get the voices list
            async for chunk in self.tts.text_to_speech("This is a test", voice=voice, speed=1.0, format="mp3"):
                if "error" in chunk:
                    yield {"error": chunk["error"]}
                    return
                if "audio" in chunk:
                    # For this, we just yield the first chunk
                    yield {"audio": chunk["audio"], "status": "generating"}
                    return

        else:
            yield {"error": f"Unknown audio action: {action}"}