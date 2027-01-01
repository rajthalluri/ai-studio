"""
File upload and processing utilities.

Handles multiple file uploads, validation, path tracking, and cleanup.
"""
from __future__ import annotations

import base64
import ipaddress
import logging
import os
import pathlib
import subprocess
import tempfile
import uuid
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

# Allowed file extensions for each input type
ALLOWED_EXTENSIONS = {
    "image": {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".tiff"},
    "audio": {".wav", ".mp3", ".m4a", ".ogg", ".flac", ".aac", ".wma"},
    "video": {".mp4", ".mov", ".avi", ".mkv", ".webm", ".wmv", ".m4v"},
    "document": {".pdf", ".txt", ".md", ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx", ".csv", ".json", ".xml", ".yaml", ".yml", ".html", ".htm", ".zip", ".tar", ".gz"},
    "code": {".py", ".js", ".ts", ".java", ".c", ".cpp", ".py", ".rb", ".go", ".rs", ".ts", ".jsx", ".tsx", ".html", ".css", ".json", ".xml", ".yaml", ".yml", ".sh", ".bat", ".ps1"},
}

# Max file size (50 MB)
MAX_FILE_SIZE = 50 * 1024 * 1024

# Allow private IPs ONLY for localhost (development convenience)
ALLOW_PRIVATE_IP = os.environ.get("ORCH_ALLOW_PRIVATE_IP", "0") == "1"


def validate_file_extension(filename: str, category: str) -> bool:
    """Check if a file extension is allowed for a category."""
    ext = pathlib.Path(filename).suffix.lower()
    allowed = ALLOWED_EXTENSIONS.get(category, set())
    return ext in allowed


def validate_file_size(file_path: str, max_size: int = MAX_FILE_SIZE) -> bool:
    """Check if a file is within the size limit."""
    size = os.path.getsize(file_path)
    return size <= max_size


def validate_url(url: str) -> bool:
    """
    Validate a URL for security (SSRF protection).

    Blocks localhost/private IPs and non-HTTP schemes.
    """
    try:
        parsed = urllib.parse.urlparse(url)
    except Exception:
        return False

    # Only allow http/https
    if parsed.scheme not in ("http", "https"):
        return False

    host = parsed.hostname
    if not host:
        return False

    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_reserved:
            # Allow private IPs for localhost in dev mode
            if not ALLOW_PRIVATE_IP:
                return False
    except ValueError:
        # hostname; resolve it
        try:
            resolved = socket.gethostbyname(host)
            resolved_ip = ipaddress.ip_address(resolved)
            if resolved_ip.is_loopback or resolved_ip.is_private:
                if not ALLOW_PRIVATE_IP:
                    return False
        except Exception:
            return False

    return True


def sanitize_filename(filename: str) -> str:
    """Get a safe version of the user-provided filename."""
    # Keep only basic safe characters (ASCII)
    safe = "".join(c for c in filename if c.isalnum() or c in "._- ")
    # Remove path separators
    safe = safe.replace("/", "_").replace("\\", "_")
    # Trim whitespace
    safe = safe.strip(". ")

    # If we get an empty string, use a default
    if not safe:
        safe = "upload"

    # Limit length
    if len(safe) > 200:
        name, ext = os.path.splitext(safe)
        safe = name[:200] + ext

    return safe


def get_file_category(filename: str) -> str:
    """Determine the category of a file from its extension."""
    ext = pathlib.Path(filename).suffix.lower()
    for category, extensions in ALLOWED_EXTENSIONS.items():
        if ext in extensions:
            return category
    return "document"  # Default to document for unknown types


def save_upload_file(upload_file, destination: pathlib.Path) -> pathlib.Path:
    """Save an UploadFile to the destination, downloading if it's a URL."""
    # Check if it's a URL
    if upload_file.startswith(("http://", "https://")):
        import httpx
        response = httpx.get(upload_file, follow_redirects=True, timeout=30.0)
        response.raise_for_status()
        content = response.content
    else:
        content = upload_file.read()

    with open(destination, "wb") as f:
        f.write(content)

    return destination


def cleanup_file(file_path: pathlib.Path) -> None:
    """Remove a file if it exists."""
    try:
        if file_path.exists():
            file_path.unlink()
    except Exception:
        pass  # Ignore cleanup errors