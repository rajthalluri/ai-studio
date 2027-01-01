"""
Excel reading and summarization capability.

Handles Excel file uploading, parsing, and AI-powered summarization.
"""
from __future__ import annotations

import io
import logging
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional

from config import get_settings
from providers.registry import get_registry

logger = logging.getLogger(__name__)


class ExcelCapability:
    """
    Excel reading and processing capability.

    Extracts data from Excel files and optionally summarizes or analyzes
    the content with AI.
    """

    def __init__(self):
        self.settings = get_settings()
        self.registry = get_registry()

    async def read_excel(
        self,
        file_path: str,
        provider: str = "lmstudio",
        model: str = "",
        action: str = "summarize",
        **kwargs,
    ) -> AsyncIterator[Dict[str, Any]]:
        """
        Read and process an Excel file.

        Args:.
            file_path: Path to the Excel file.
            provider: Provider ID.
            model: Model ID.
            action: Action to perform (summarize, describe, full).

        Yields.
            {"text": "<chunk>"}
        """
        # Extract data from Excel
        try:
            data, error = await self._extract_data(file_path)
            if error:
                yield {"error": error}
                return
        except Exception as e:
            yield {"error": f"Failed to read Excel: {str(e)}"}
            return

        if not data:
            yield {"error": "Excel file appears to be empty"}
            return

        # Process based on action
        if action == "summarize":
            async for chunk in self._summarize(data, provider, model, **kwargs):
                yield chunk
        elif action == "describe":
            async for chunk in self._describe(data, provider, model, **kwargs):
                yield chunk
        elif action == "full":
            async for chunk in self._full_analysis(data, provider, model, **kwargs):
                yield chunk
        else:
            yield {"error": f"Unknown action: {action}"}

    async def extract_data(self, file_path: str) -> str:
        """
        Extract spreadsheet content as plain text (no AI processing).

        Args:.
            file_path: Path to the spreadsheet file.

        Returns.
            The extracted data as text.

        Raises.
            ValueError: If the file cannot be read or parsed.
        """
        data, error = await self._extract_data(file_path)
        if error:
            raise ValueError(error)
        return data or ""

    async def _extract_data(self, file_path: str) -> tuple[Optional[str], Optional[str]]:
        """
        Extract data from an Excel file, handling various formats.

        Returns.
            (data_str, error_msg)
        """
        file_path = Path(file_path)
        if not file_path.exists():
            return None, f"File not found: {file_path}"

        # First try pandas (if available)
        try:
            import pandas as pd

            # Use openpyxl engine for .xlsx
            if file_path.suffix.lower() == ".xlsx":
                df = pd.read_excel(file_path, engine="openpyxl")
            # Use xlrd for .xls
            elif file_path.suffix.lower() == ".xls":
                try:
                    df = pd.read_excel(file_path, engine="xlrd")
                except Exception:
                    # Fallback to openpyxl for new-format .xls files
                    df = pd.read_excel(file_path, engine="openpyxl")
            else:
                # For .csv file, use pandas
                df = pd.read_csv(file_path)

            if df.empty:
                return None, "Excel file contains no data"

            # Format in markdown
            markdown = df.to_markdown(index=False, numformat=",.2f")
            return markdown, None

        except ImportError:
            pass
        except Exception as e:
            # pandas failed; try openpyxl directly
            pass

        # Fallback to openpyxl
        try:
            from openpyxl import load_workbook

            wb = load_workbook(file_path, data_only=True)

            for sheet_name in wb.sheetnames:
                ws = wb[sheet_name]

                # Build a string representation
                rows = []
                for row in ws.iter_rows(values_only=True):
                    rows.append([str(cell) if cell is not None else "" for cell in row])

                # Format as markdown table
                if rows:
                    # Create header
                    header = rows[0]
                    data_rows = rows[1:]

                    # Simple markdown table
                    md = "| " + " | ".join(header) + " |\n"
                    md += "| " + " | ".join(["---"] * len(header)) + " |\n"
                    for row in data_rows:
                        md += "| " + " | ".join(row) + " |\n"

                    return md, None

            return None, "Excel file contains no data"

        except ImportError:
            return None, "No Excel parsing library available. Install openpyxl or pandas."
        except Exception as e:
            return None, f"Failed to parse Excel: {str(e)}"

    async def _summarize(self, data: str, provider: str, model: str, **kwargs) -> AsyncIterator[Dict[str, Any]]:
        """Summarize the Excel data using AI."""
        system_prompt = "You are a helpful assistant summarizing spreadsheet data."
        user_prompt = f"Please summarize the following Excel data:\n\n{data[:50000]}"

        messages = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ]

        async for chunk in self._stream_text(messages, provider, model, **kwargs):
            yield chunk

    async def _describe(self, data: str, provider: str, model: str, **kwargs) -> AsyncIterator[Dict[str, Any]]:
        """Describe the structure and content of the Excel data."""
        system_prompt = "You are a helpful assistant describing spreadsheet data."
        user_prompt = f"Please describe the structure and content of the following Excel data:\n\n{data[:50000]}"

        messages = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ]

        async for chunk in self._stream_text(messages, provider, model, **kwargs):
            yield chunk

    async def _full_analysis(self, data: str, provider: str, model: str, **kwargs) -> AsyncIterator[Dict[str, Any]]:
        """Perform a comprehensive analysis of the Excel data."""
        system_prompt = "You are a thorough data analyst. Provide detailed insights."
        user_prompt = f"Please provide a comprehensive analysis of this Excel data:\n\n{data[:50000]}"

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
