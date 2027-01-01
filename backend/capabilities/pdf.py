"""
PDF reading and summarization capability.

Handles PDF file uploading, text extraction, and AI-powered summarization.
"""
from __future__ import annotations

import logging
import tempfile
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional

from config import get_settings
from providers.registry import get_registry

logger = logging.getLogger(__name__)


class PDFCapability:
    """
    PDF reading and processing capability.

    Extracts text from PDF files and optionally summarizes or analyzes
    the content with AI.
    """

    def __init__(self):
        self.settings = get_settings()
        self.registry = get_registry()

    async def read_pdf(
        self,
        file_path: str,
        provider: str = "lmstudio",
        model: str = "",
        action: str = "summarize",
        **kwargs,
    ) -> AsyncIterator[Dict[str, Any]]:
        """
        Read and process a PDF file.

        Args:.
            file_path: Path to the PDF file.
            provider: Provider ID.
            model: Model ID.
            action: Action to perform (summarize, qa, extract, full).

        Yields.
            {"text": "<chunk>"}
        """
        # Extract text from PDF
        try:
            text = await self._extract_text(file_path)
        except Exception as e:
            yield {"error": f"Failed to read PDF: {str(e)}"}
            return

        if not text.strip():
            yield {"error": "PDF appears to be empty or contains only images"}
            return

        # Process based on action
        if action == "summarize":
            async for chunk in self._summarize(text, provider, model, **kwargs):
                yield chunk
        elif action == "qa":
            async for chunk in self._qa(text, provider, model, **kwargs):
                yield chunk
        elif action == "extract":
            async for chunk in self._extract_questions(text, provider, model, **kwargs):
                yield chunk
        elif action == "full":
            async for chunk in self._full_analysis(text, provider, model, **kwargs):
                yield chunk
        else:
            yield {"error": f"Unknown action: {action}"}

    async def extract_text(self, file_path: str) -> str:
        """
        Extract raw text from a PDF file (synchronous, no AI processing).

        Args:.
            file_path: Path to the PDF file.

        Returns.
            The extracted text.
        """
        return await self._extract_text(file_path)

    async def _extract_text(self, file_path: str) -> str:
        """Extract text from a PDF file."""
        file_path = Path(file_path)
        if not file_path.exists():
            raise FileNotFoundError(f"PDF file not found: {file_path}")

        # Try pypdfium2 first (vendored in the venv, no system deps)
        try:
            import pypdfium2 as pdfium
            text = ""
            pdf = pdfium.PdfDocument(str(file_path))
            try:
                for page in pdf:
                    textpage = page.get_textpage()
                    page_text = textpage.get_text_range()
                    if page_text:
                        text += page_text + "\n"
            finally:
                pdf.close()
            if text.strip():
                return text
        except Exception:
            pass

        # Try PyPDF2 first (fast, no system deps)
        try:
            import PyPDF2
            text = ""
            with open(file_path, "rb") as f:
                reader = PyPDF2.PdfReader(f)
                for page in reader.pages:
                    page_text = page.extract_text()
                    if page_text:
                        text += page_text + "\n"
            if text.strip():
                return text
        except Exception:
            pass

        # Fallback to pdfplumber
        try:
            import pdfplumber
            text = ""
            with pdfplumber.open(file_path) as pdf:
                for page in pdf.pages:
                    page_text = page.extract_text()
                    if page_text:
                        text += page_text + "\n"
            if text.strip():
                return text
        except Exception:
            pass

        # Final fallback: try pdftotext (system binary)
        try:
            import subprocess
            result = subprocess.run(
                ["pdftotext", file_path, "-"],
                capture_output=True,
                text=True,
                timeout=30,
            )
            if result.returncode == 0 and result.stdout.strip():
                return result.stdout
        except Exception:
            pass

        raise RuntimeError(
            "Could not extract text from PDF. Install PyPDF2 or pdfplumber, "
            "or ensure the file is not encrypted/scanned."
        )

    async def _summarize(self, text: str, provider: str, model: str, **kwargs) -> AsyncIterator[Dict[str, Any]]:
        """Summarize the PDF text using AI."""
        system_prompt = "You are a helpful assistant that summarizes documents."
        user_prompt = f"Please summarize the following document:\n\n{text[:50000]}"

        messages = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ]

        async for chunk in self._stream_text(messages, provider, model, **kwargs):
            yield chunk

    async def _qa(self, text: str, provider: str, model: str, **kwargs) -> AsyncIterator[Dict[str, Any]]:
        """Answer questions about the PDF text."""
        system_prompt = "You are a helpful assistant answering questions about documents."
        user_prompt = f"Based on the following document, please answer any questions I might have:\n\n{text[:50000]}"

        messages = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ]

        async for chunk in self._stream_text(messages, provider, model, **kwargs):
            yield chunk

    async def _extract_questions(self, text: str, provider: str, model: str, **kwargs) -> AsyncIterator[Dict[str, Any]]:
        """Extract key questions and answers from the text."""
        system_prompt = "You are a helpful assistant that identifies key questions and answers from documents."
        user_prompt = f"Please identify the main questions and answers from this document:\n\n{text[:50000]}"

        messages = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ]

        async for chunk in self._stream_text(messages, provider, model, **kwargs):
            yield chunk

    async def _full_analysis(self, text: str, provider: str, model: str, **kwargs) -> AsyncIterator[Dict[str, Any]]:
        """Perform a comprehensive analysis of the document."""
        system_prompt = "You are a thorough document analyst. Provide a detailed analysis."
        user_prompt = f"Please provide a comprehensive analysis of this document:\n\n{text[:50000]}"

        messages = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ]

        async for chunk in self._stream_text(messages, provider, model, **kwargs):
            yield chunk

    async def _stream_text(
        self,
        messages: List[Dict[str, str]],
        provider: str,
        model: str,
        **kwargs,
    ) -> AsyncIterator[Dict[str, Any]]:
        """Stream text from the AI model."""
        try:
            provider_instance = self.registry.get_provider(provider)
            async for chunk in provider_instance.chat_stream(messages=messages, model=model, **kwargs):
                if "text" in chunk:
                    yield {"text": chunk["text"]}
                elif "error" in chunk:
                    yield {"error": chunk["error"]}
                    break
        except Exception as e:
            yield {"error": str(e)}
