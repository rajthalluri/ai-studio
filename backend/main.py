"""
AI Studio - Main FastAPI Application.

This module provides a unified API for multiple AI capabilities:
- Chat (text only)
- Vision (image analysis)
- PDF reading and summarization
- Excel reading and summarization
- Text-to-Speech
- Speech-to-Text
- Image generation
"""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import mimetypes
import os
import re
import subprocess
import time
import uuid
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional

import uvicorn
from fastapi import FastAPI, File, HTTPException, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

import db
import sessions as session_store
from config import get_settings, Settings
from orchestrator.router import TaskRouter
from orchestrator.session import get_session_manager

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Create the FastAPI app
app = FastAPI(
    title="AI Studio",
    description="AI Studio — unified API for local AI models",
    version="1.0.0",
)

# Add CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# The React UI builds into frontend-react/dist. When a build is present it is
# served at "/" (including its /assets bundle).
dist_path = Path(__file__).parent.parent / "frontend-react" / "dist"
react_index_path = dist_path / "index.html"
if (dist_path / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=dist_path / "assets"), name="dist-assets")

# Initialize settings and router
settings = get_settings()
router = TaskRouter()
session_manager = get_session_manager()


@app.on_event("startup")
async def on_startup():
    """Best-effort DB schema init; never crashes startup if Postgres is down."""
    ok = await asyncio.to_thread(db.init_schema)
    if ok:
        logger.info("Session storage initialized (PostgreSQL)")
    else:
        logger.warning("Session storage unavailable; starting without persistence")


# =============================================================================
# Request models
# =============================================================================
from pydantic import BaseModel


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatAttachment(BaseModel):
    path: str  # filename inside the uploads directory
    filename: str = ""


class ChatRequest(BaseModel):
    messages: List[ChatMessage]
    provider: str = "omlx"
    model: str = ""
    stream: bool = True
    session_id: Optional[str] = None
    attachments: List[ChatAttachment] = []
    images: List[str] = []  # base64 data-URL images pasted into the composer


class SessionCreateRequest(BaseModel):
    provider: str
    model: str = ""
    title: Optional[str] = None


class SessionPatchRequest(BaseModel):
    title: Optional[str] = None
    pinned: Optional[bool] = None


class DocumentRequest(BaseModel):
    filepath: str
    provider: str = "omlx"
    model: str = ""
    action: str = "summarize"


class AudioRequest(BaseModel):
    action: str  # "transcribe" or "speak"
    text: Optional[str] = None
    filepath: Optional[str] = None
    provider: str = "whisper"
    model: str = "whisper-1"
    language: Optional[str] = None
    voice: str = "default"
    speed: float = 1.0


class ImageRequest(BaseModel):
    action: str  # "generate" or "analyze"
    prompt: str = ""
    image: Optional[str] = None  # base64 image data
    filepath: Optional[str] = None
    provider: str = "omlx"
    model: str = "sd-xl"


class VisionAnalyzeRequest(BaseModel):
    image: str  # base64 image data (with or without data: prefix)
    prompt: str = "Describe this image."
    provider: str = ""
    model: str = ""


# =============================================================================
# Routes
# =============================================================================
@app.get("/")
async def root():
    """Serve the React UI build."""
    if not react_index_path.exists():
        raise HTTPException(
            status_code=503,
            detail="UI not built. Run './restart.sh' or 'npm run build' in frontend-react/.",
        )
    return FileResponse(react_index_path)


@app.get("/health")
async def health():
    """Health check endpoint."""
    return {"status": "ok", "version": "1.0.0"}


@app.get("/api/providers")
async def list_providers():
    """List available providers."""
    providers = settings.list_providers()
    return [
        {
            "id": p.id,
            "name": p.name,
            "base_url": p.base_url,
            "enabled": p.enabled,
        }
        for p in providers
    ]


@app.get("/api/models/{provider}")
async def list_models(provider: str):
    """List available models for a provider."""
    try:
        models = await router.chat.list_models(provider)
        return {"models": models, "default_model": settings.default_model}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/chat")
async def chat_endpoint(request: ChatRequest):
    """
    Main chat endpoint.

    Streams the response if stream=True, otherwise returns the full response.
    """
    messages = [m.model_dump() for m in request.messages]

    if request.stream:
        # Use streaming response
        return StreamingResponse(
            stream_chat(messages, request.provider, request.model, request.session_id, request.attachments, request.images),
            media_type="text/event-stream",
        )
    else:
        # Non-streaming response
        try:
            result = await process_chat(messages, request.provider, request.model, request.session_id, request.attachments, request.images)
            return {"response": result}
        except Exception as e:
            raise HTTPException(status_code=500, detail=str(e))


# =============================================================================
# Session persistence endpoints
# =============================================================================
def _require_db_available():
    if not db.is_available():
        raise HTTPException(
            status_code=503,
            detail="Session storage unavailable (PostgreSQL not reachable)",
        )


@app.post("/api/sessions")
async def create_session(request: SessionCreateRequest):
    """Create a new chat session."""
    _require_db_available()
    try:
        session = await asyncio.to_thread(
            session_store.create_session, request.provider, request.model, request.title
        )
    except Exception as e:
        logger.warning("create_session failed: %s", e)
        raise HTTPException(status_code=500, detail=str(e))
    if session is None:
        raise HTTPException(
            status_code=503,
            detail="Session storage unavailable (PostgreSQL not reachable)",
        )
    return session


@app.get("/api/sessions")
async def list_sessions():
    """List sessions newest-first with message counts and previews."""
    _require_db_available()
    try:
        items = await asyncio.to_thread(session_store.list_sessions)
    except Exception as e:
        logger.warning("list_sessions failed: %s", e)
        raise HTTPException(status_code=500, detail=str(e))
    if items is None:
        raise HTTPException(
            status_code=503,
            detail="Session storage unavailable (PostgreSQL not reachable)",
        )
    return {"sessions": items}


@app.get("/api/sessions/{session_id}")
async def get_session(session_id: str):
    """Get a session with its full message history."""
    _require_db_available()
    try:
        result = await asyncio.to_thread(session_store.get_session, session_id)
    except Exception as e:
        logger.warning("get_session failed: %s", e)
        raise HTTPException(status_code=500, detail=str(e))
    if result is None:
        raise HTTPException(status_code=404, detail="Session not found")
    return result


@app.patch("/api/sessions/{session_id}")
async def patch_session(session_id: str, request: SessionPatchRequest):
    """Rename a session and/or toggle its pinned state."""
    _require_db_available()
    if request.title is None and request.pinned is None:
        raise HTTPException(status_code=400, detail="Nothing to update")
    try:
        if request.title is not None:
            updated = await asyncio.to_thread(
                session_store.rename_session, session_id, request.title
            )
        else:
            updated = await asyncio.to_thread(
                session_store.set_pinned, session_id, request.pinned
            )
    except Exception as e:
        logger.warning("patch_session failed: %s", e)
        raise HTTPException(status_code=500, detail=str(e))
    if not updated:
        raise HTTPException(status_code=404, detail="Session not found")
    result = await asyncio.to_thread(session_store.get_session, session_id)
    return result["session"] if result else {"id": session_id, "title": request.title}


@app.post("/api/sessions/{session_id}/fork")
async def fork_session(session_id: str):
    """Fork a session: copy its full context into a new session."""
    _require_db_available()
    try:
        result = await asyncio.to_thread(session_store.fork_session, session_id)
    except Exception as e:
        logger.warning("fork_session failed: %s", e)
        raise HTTPException(status_code=500, detail=str(e))
    if result is None:
        raise HTTPException(status_code=404, detail="Session not found")
    return result


@app.delete("/api/sessions/{session_id}")
async def delete_session(session_id: str):
    """Delete a session and its messages."""
    _require_db_available()
    try:
        deleted = await asyncio.to_thread(session_store.delete_session, session_id)
    except Exception as e:
        logger.warning("delete_session failed: %s", e)
        raise HTTPException(status_code=500, detail=str(e))
    if not deleted:
        raise HTTPException(status_code=404, detail="Session not found")
    return {"status": "deleted"}


@app.delete("/api/sessions/{session_id}/messages")
async def trim_session_messages(session_id: str, count: int = 1):
    """Delete the ``count`` most recent messages of a session.

    Used by Regenerate / Edit & resend so a replaced turn is not kept
    as a duplicate in the persisted history.
    """
    _require_db_available()
    try:
        deleted = await asyncio.to_thread(
            session_store.trim_trailing_messages, session_id, count
        )
    except Exception as e:
        logger.warning("trim_session_messages failed: %s", e)
        raise HTTPException(status_code=500, detail=str(e))
    return {"deleted": deleted}


@app.post("/api/chat/complete")
async def chat_complete(request: ChatRequest):
    """
    Non-streaming chat completion.
    """
    messages = [m.model_dump() for m in request.messages]
    try:
        result = ""
        error = None
        messages = _with_images(messages, request.images)
        async for chunk in router.chat.chat_stream(messages, request.provider, request.model):
            if "text" in chunk:
                result += chunk["text"]
            elif "error" in chunk:
                error = chunk["error"]
        if error is not None:
            raise HTTPException(status_code=502, detail=str(error))
        return {"response": result}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/document")
async def document_endpoint(request: DocumentRequest):
    """
    Process a document (PDF, Excel, etc.).
    """
    try:
        if request.action == "summarize":
            content = await extract_text_from_file(request.filepath, request.type)
            summary = await asyncio.create_task(
                generate_summary(content, request.provider, request.model)
            )
            return {"status": "success", "summary": summary}
        else:
            raise HTTPException(status_code=400, detail=f"Unknown action: {request.action}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/audio/transcribe")
async def transcribe_audio(audio: UploadFile = File(...), language: str = ""):
    """
    Transcribe an audio file.
    """
    try:
        # Save the uploaded file
        temp_dir = Path(settings.data_dir) / "temp"
        temp_dir.mkdir(exist_ok=True)
        temp_path = temp_dir / f"{uuid.uuid4()}.{audio.filename.split('.')[-1]}"

        with open(temp_path, "wb") as f:
            content = await audio.read()
            f.write(content)

        # Run transcription
        result = await transcribe_audio_file(temp_path, language=language if language else None)

        # Clean up
        temp_path.unlink(missing_ok=True)

        return {"status": "success", "result": result}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/audio/speak")
async def speak_text(request: Request):
    """
    Convert text to speech.
    """
    try:
        body = await request.json()
        text = body.get("text", "")
        voice = body.get("voice", settings.omlx_tts_voice)
        speed = body.get("speed", 1.0)
        format = body.get("format", "wav")

        if not text:
            raise HTTPException(status_code=400, detail="No text provided")

        # Generate speech
        audio_bytes = await generate_speech(text, voice=voice, speed=speed, format=format)

        return Response(content=audio_bytes, media_type=f"audio/{format}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# Language metadata for the standard Kokoro voice pack. Voice IDs are
# prefixed with a language letter (a/b = English, e = Spanish, f = French,
# h = Hindi, i = Italian, j = Japanese, p = Portuguese, z = Mandarin) and a
# gender letter (f/m).
_KOKORO_LANGUAGES = {
    "a": "English (US)",
    "b": "English (UK)",
    "e": "Spanish",
    "f": "French",
    "h": "Hindi",
    "i": "Italian",
    "j": "Japanese",
    "p": "Portuguese",
    "z": "Chinese (Mandarin)",
}

# Fallback catalog matching Kokoro-82M's bundled voices, used when the
# oMLX server cannot be reached for a live listing.
_KOKORO_FALLBACK_VOICES = [
    "af_alloy", "af_aoede", "af_bella", "af_heart", "af_jessica", "af_kore",
    "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky",
    "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam", "am_michael",
    "am_onyx", "am_puck", "am_santa",
    "bf_alice", "bf_emma", "bf_isabella", "bf_lily",
    "bm_daniel", "bm_fable", "bm_george", "bm_lewis",
    "ef_dora", "em_alex", "em_santa",
    "ff_siwis",
    "hf_alpha", "hf_beta", "hm_omega", "hm_psi",
    "if_sara", "im_nicola",
    "jf_alpha", "jf_gongitsune", "jf_nezumi", "jf_tebukuro", "jm_kumo",
    "pf_dora", "pm_alex", "pm_santa",
    "zf_xiaobei", "zf_xiaoni", "zf_xiaoxiao", "zf_xiaoyi",
    "zm_yunjian", "zm_yunxi", "zm_yunxia", "zm_yunyang",
]


def _describe_kokoro_voice(voice_id: str) -> Dict[str, str]:
    """Build display metadata for a Kokoro voice id like 'af_heart'."""
    language = _KOKORO_LANGUAGES.get(voice_id[:1], "Unknown")
    gender = "Female" if len(voice_id) > 1 and voice_id[1] == "f" else "Male"
    name = voice_id.split("_", 1)[-1].replace("_", " ").title() if "_" in voice_id else voice_id
    return {"id": voice_id, "name": name, "language": language, "gender": gender}


@app.get("/api/tts/voices")
async def list_tts_voices():
    """
    List the voices available on the local oMLX Kokoro TTS model,
    enriched with language/gender metadata for the read-aloud UI.
    """
    provider_cfg = settings.get_provider("omlx")
    voice_ids: List[str] = []

    if provider_cfg is not None and provider_cfg.enabled:
        try:
            import httpx

            async with httpx.AsyncClient() as client:
                response = await client.get(
                    f"{provider_cfg.base_url}/audio/voices",
                    params={"model": settings.omlx_tts_model},
                    timeout=10.0,
                )
                response.raise_for_status()
                voice_ids = response.json().get("voices", [])
        except Exception as e:
            logger.warning("Could not list voices from oMLX (%s); using fallback catalog", e)

    if not voice_ids:
        voice_ids = _KOKORO_FALLBACK_VOICES

    voices = [_describe_kokoro_voice(v) for v in voice_ids]
    return {
        "model": settings.omlx_tts_model,
        "default_voice": settings.omlx_tts_voice,
        "voices": voices,
    }


@app.post("/api/image/generate")
async def generate_image_endpoint(request: Request):
    """
    Generate an image from a text prompt.
    """
    try:
        body = await request.json()
        prompt = body.get("prompt", "")
        model = body.get("model", "sd-xl")

        if not prompt:
            raise HTTPException(status_code=400, detail="No prompt provided")

        # Run image generation
        async for chunk in generate_image(prompt, model):
            if "error" in chunk:
                raise HTTPException(status_code=500, detail=chunk["error"])
            if "image" in chunk:
                return {"status": "success", "image": chunk["image"]}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/image/analyze")
async def analyze_image(request: Request):
    """
    Analyze an image.
    """
    try:
        body = await request.json()
        action = body.get("action", "describe")
        prompt = body.get("prompt")
        image_data = body.get("image")

        if not image_data:
            raise HTTPException(status_code=400, detail="No image provided")

        # Run image analysis
        result = await analyze_image_with_ai(
            image_data,
            prompt or "Describe this image",
            body.get("provider", ""),
            body.get("model", ""),
        )
        return {"status": "success", "result": result}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/vision/analyze")
async def vision_analyze(request: VisionAnalyzeRequest):
    """
    Analyze a base64 image with the selected provider and model.
    """
    if not request.image:
        raise HTTPException(status_code=400, detail="No image provided")

    result = await analyze_image_with_ai(
        request.image,
        request.prompt or "Describe this image.",
        request.provider,
        request.model,
    )
    if result.startswith("Error:"):
        raise HTTPException(status_code=502, detail=result[len("Error:"):].strip())
    return {"status": "success", "result": result}


# =============================================================================
# Document upload
# =============================================================================
UPLOAD_TEXT_EXTENSIONS = {".csv", ".txt", ".md"}
UPLOAD_EXCEL_EXTENSIONS = {".xlsx", ".xls"}
UPLOAD_ALLOWED_EXTENSIONS = (
    UPLOAD_TEXT_EXTENSIONS | UPLOAD_EXCEL_EXTENSIONS | {".pdf", ".docx", ".doc"}
)


def _read_text_bytes(data: bytes) -> str:
    """Decode bytes as UTF-8, falling back to latin-1."""
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return data.decode("latin-1")


def _extract_docx_text(data: bytes) -> str:
    """Extract text from a .docx file via its word/document.xml part."""
    import io

    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        xml = zf.read("word/document.xml").decode("utf-8", errors="replace")
    texts = re.findall(r"<w:t(?:\s[^>]*)?>(.*?)</w:t>", xml, flags=re.DOTALL)
    unescaped = [
        t.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
        .replace("&quot;", '"').replace("&apos;", "'")
        for t in texts
    ]
    return "".join(unescaped)


async def _extract_upload_text(ext: str, data: bytes, dest: Path) -> str:
    """Extract readable text from an uploaded document based on its extension."""
    if ext in UPLOAD_TEXT_EXTENSIONS:
        return _read_text_bytes(data)
    if ext == ".pdf":
        return await router.pdf.extract_text(str(dest))
    if ext in UPLOAD_EXCEL_EXTENSIONS:
        return await router.excel.extract_data(str(dest))
    if ext == ".docx":
        return _extract_docx_text(data)
    if ext == ".doc":
        result = subprocess.run(
            ["textutil", "-convert", "txt", "-stdout", str(dest)],
            capture_output=True,
            timeout=60,
        )
        if result.returncode != 0:
            raise RuntimeError(
                "Could not read .doc file (textutil failed: "
                + (result.stderr.decode("utf-8", errors="replace").strip()
                   or f"exit code {result.returncode}")
                + "). Try re-saving the file as .docx."
            )
        return result.stdout.decode("utf-8", errors="replace")
    raise RuntimeError(f"Unsupported file type: {ext}")


def _resolve_upload_path(filename: str) -> Path:
    """Resolve an uploaded filename inside the uploads directory, blocking traversal."""
    uploads_dir = Path(settings.uploads_dir).resolve()
    dest = (uploads_dir / filename).resolve()
    if dest.parent != uploads_dir or not dest.is_file():
        raise HTTPException(status_code=404, detail=f"Attached file not found: {filename}")
    return dest


async def _build_attachment_context(attachments: List[ChatAttachment]) -> Optional[str]:
    """
    Read attached uploaded files and build a prompt context block.

    The frontend only sends the stored filename; the server reads the file
    and injects its contents so the model can use it when answering.
    """
    if not attachments:
        return None

    blocks = []
    for attachment in attachments:
        try:
            dest = _resolve_upload_path(attachment.path)
            data = await asyncio.to_thread(dest.read_bytes)
            text = await _extract_upload_text(dest.suffix.lower(), data, dest)
        except HTTPException:
            raise
        except Exception as e:
            logger.warning("Failed to read attachment %s: %s", attachment.path, e)
            blocks.append(
                f"--- Attached file: {attachment.filename or attachment.path} ---\n"
                f"(could not be read: {e})"
            )
            continue
        name = attachment.filename or attachment.path
        blocks.append(
            f"--- Attached file: {name} ---\n{text[:50000]}"
        )

    if not blocks:
        return None

    return (
        "The user has attached the following file(s) to this message. "
        "Use their contents to answer the user's request:\n\n"
        + "\n\n".join(blocks)
    )


@app.post("/api/upload/document")
async def upload_document(file: UploadFile = File(...)):
    """
    Accept a document upload, save it under the uploads directory, and
    return the extracted text.
    """
    filename = file.filename or "upload"
    ext = Path(filename).suffix.lower()
    if ext not in UPLOAD_ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Unsupported file type: {ext or '(none)'}. "
                "Supported: " + ", ".join(sorted(UPLOAD_ALLOWED_EXTENSIONS))
            ),
        )

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")

    uploads_dir = Path(settings.uploads_dir)
    uploads_dir.mkdir(parents=True, exist_ok=True)
    dest = uploads_dir / f"{uuid.uuid4()}{ext}"
    dest.write_bytes(data)

    try:
        text = await _extract_upload_text(ext, data, dest)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to read {filename}: {e}")

    return {
        "text": text,
        "size": len(data),
        "has_image": False,
        "filename": filename,
        "path": dest.name,
    }


# =============================================================================
# WebSocket chat
# =============================================================================
@app.websocket("/ws/chat/{session_id}")
async def websocket_chat(websocket: WebSocket, session_id: str):
    """
    WebSocket chat endpoint for real-time interaction.
    """
    await websocket.accept()

    try:
        while True:
            # Receive message from client
            data = await websocket.receive_text()
            message = json.loads(data)

            if message.get("type") == "chat":
                user_message = message.get("content", "")
                provider = message.get("provider", "lmstudio")
                model = message.get("model", "")

                # Store user message in history
                session_manager.append_to_history(session_id, "user", user_message)

                # Get AI response
                answer = ""
                generator = router.chat.chat_stream(
                    [{"role": "user", "content": user_message}],
                    provider,
                    model,
                )

                async for chunk in generator:
                    if "text" in chunk:
                        answer += chunk["text"]
                        await websocket.send_json({
                            "type": "chunk",
                            "content": chunk["text"],
                        })
                    elif "error" in chunk:
                        await websocket.send_json({
                            "type": "error",
                            "content": str(chunk["error"]),
                        })

                # Store assistant response in history
                session_manager.append_to_history(session_id, "assistant", answer)

                await websocket.send_json({
                    "type": "complete",
                    "content": answer,
                })

    except WebSocketDisconnect:
        logger.info(f"Client disconnected from session {session_id}")
    except Exception as e:
        logger.error(f"WebSocket error: {e}")
        try:
            await websocket.close()
        except Exception:
            pass


# =============================================================================
# Helper functions
# =============================================================================
async def _persist_last_user_message(
    session_id: Optional[str],
    messages: List[Dict[str, str]],
    images: Optional[List[str]] = None,
) -> bool:
    """
    Persist the last user message for a session, if needed.

    The frontend re-sends the full history on every request, so we only
    persist the newest user message when it differs from the last user
    message already stored. Any data-URL images attached to that message
    are stored alongside it in the messages.images JSONB column.
    Returns True when assistant output for this request should be
    persisted to this session (session exists).
    """
    if not session_id:
        return False
    try:
        user_messages = [m for m in messages if m.get("role") == "user"]
        if not user_messages:
            return False
        exists = await asyncio.to_thread(session_store.session_exists, session_id)
        if not exists:
            return False
        last_content = user_messages[-1].get("content", "")
        previous = await asyncio.to_thread(session_store.last_user_message, session_id)
        if previous != last_content:
            await asyncio.to_thread(
                session_store.add_message,
                session_id,
                "user",
                last_content,
                images if images else None,
            )
            await asyncio.to_thread(session_store.touch_session, session_id)
        return True
    except Exception as e:
        logger.warning("Failed to persist user message: %s", e)
        return False


async def _persist_assistant_message(session_id: Optional[str], text: str, error: Optional[str]):
    """Persist assistant output (text, or an error summary when there is none)."""
    if not session_id:
        return
    try:
        if text.strip():
            await asyncio.to_thread(session_store.add_message, session_id, "assistant", text)
            await asyncio.to_thread(session_store.touch_session, session_id)
        elif error is not None:
            await asyncio.to_thread(
                session_store.add_message, session_id, "assistant", f"Error: {error}"
            )
            await asyncio.to_thread(session_store.touch_session, session_id)
    except Exception as e:
        logger.warning("Failed to persist assistant message: %s", e)


async def stream_chat(
    messages: List[Dict[str, str]],
    provider: str,
    model: str,
    session_id: Optional[str] = None,
    attachments: Optional[List[ChatAttachment]] = None,
    images: Optional[List[str]] = None,
):
    """
    Stream chat responses as Server-Sent Events (SSE).

    StreamingResponse can only send str/bytes chunks, so each chunk is
    encoded as an SSE line the frontend parses:
        data: {"text": "<chunk>"}
    terminated by:
        data: [DONE]

    When session_id refers to an existing session, the last user message
    and the final assistant reply are persisted.
    """
    persist = await _persist_last_user_message(session_id, messages, images)

    messages = _with_images(messages, images)
    messages = await _with_attachment_context(messages, attachments)

    generator = router.chat.chat_stream(messages, provider, model)

    accumulated = ""
    error_text: Optional[str] = None
    try:
        async for chunk in generator:
            if "text" in chunk:
                accumulated += chunk["text"]
            elif "error" in chunk and error_text is None:
                error_text = str(chunk["error"])
            yield f"data: {json.dumps(chunk)}\n\n"

        yield "data: [DONE]\n\n"
    finally:
        # Persist whatever was generated, including when the client aborts
        # (user pressed Stop) mid-stream
        if persist and accumulated:
            await _persist_assistant_message(session_id, accumulated, error_text)


async def process_chat(
    messages: List[Dict[str, str]],
    provider: str,
    model: str,
    session_id: Optional[str] = None,
    attachments: Optional[List[ChatAttachment]] = None,
    images: Optional[List[str]] = None,
) -> str:
    """
    Process a chat request without streaming.

    When session_id refers to an existing session, the last user message
    and the final assistant reply are persisted.
    """
    persist = await _persist_last_user_message(session_id, messages, images)

    messages = _with_images(messages, images)
    messages = await _with_attachment_context(messages, attachments)

    generator = router.chat.chat_stream(messages, provider, model)

    full_response = ""
    error_text: Optional[str] = None
    async for chunk in generator:
        if "text" in chunk:
            full_response += chunk["text"]
        elif "error" in chunk and error_text is None:
            error_text = str(chunk["error"])

    if persist:
        await _persist_assistant_message(session_id, full_response, error_text)

    return full_response


def _with_images(
    messages: List[Dict[str, str]],
    images: Optional[List[str]],
) -> List[Dict[str, Any]]:
    """
    Convert the last user message into OpenAI-style multimodal content so
    vision-capable models can see pasted images. Earlier messages stay text.
    """
    if not images:
        return messages
    messages = list(messages)
    for i in range(len(messages) - 1, -1, -1):
        if messages[i].get("role") != "user":
            continue
        content = messages[i].get("content", "")
        parts: List[Dict[str, Any]] = []
        if isinstance(content, str) and content.strip():
            parts.append({"type": "text", "text": content})
        elif isinstance(content, list):
            parts.extend(content)
        for image in images:
            url = image if image.startswith("data:") else f"data:image/png;base64,{image}"
            parts.append({"type": "image_url", "image_url": {"url": url}})
        if not parts:
            parts.append({"type": "text", "text": "Describe this image."})
        messages[i] = {**messages[i], "content": parts}
        break
    return messages


async def _with_attachment_context(
    messages: List[Dict[str, str]],
    attachments: Optional[List[ChatAttachment]],
) -> List[Dict[str, str]]:
    """Prepend attached-file contents as a system message for this request."""
    if not attachments:
        return messages
    context = await _build_attachment_context(attachments)
    if not context:
        return messages
    return [{"role": "system", "content": context}] + list(messages)


async def extract_text_from_file(filepath: str, file_type: str = "auto") -> str:
    """
    Extract text from a file.
    """
    path = Path(filepath)
    if not path.exists():
        raise FileNotFoundError(f"File not found: {filepath}")

    # Determine file type
    if file_type == "auto":
        ext = path.suffix.lower()
        if ext == ".pdf":
            file_type = "pdf"
        elif ext in [".xlsx", ".xls", ".csv"]:
            file_type = "excel"
        else:
            file_type = "text"

    try:
        if file_type == "pdf":
            # Use the PDF capability
            return await router.pdf.extract_text(filepath)

        elif file_type == "excel":
            # Use the Excel capability
            text = ""
            generator = router.excel.read_excel(filepath, action="extract")
            async for chunk in generator:
                if "text" in chunk:
                    text += chunk["text"]
            return text

        else:
            # Plain text
            return path.read_text()

    except Exception as e:
        raise Exception(f"Failed to extract text: {str(e)}")


async def generate_summary(content: str, provider: str, model: str) -> str:
    """
    Generate a summary of the given content.
    """
    system_prompt = "You are a helpful assistant that summarizes documents."
    user_prompt = f"Please summarize the following:\n\n{content[:50000]}"

    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]

    # Get the response
    response = ""
    generator = router.chat.chat_stream(messages, provider, model)

    async for chunk in generator:
        if "text" in chunk:
            response += chunk["text"]

    return response


async def transcribe_audio_file(filepath: str, language: Optional[str] = None) -> str:
    """
    Transcribe an audio file using the local oMLX Whisper STT endpoint.
    """
    generator = router.stt.transcribe(
        filepath, provider="omlx", model=settings.omlx_stt_model
    )

    text = ""
    async for chunk in generator:
        if "error" in chunk:
            raise Exception(chunk["error"])
        if "text" in chunk:
            text += chunk["text"]

    return text


async def generate_speech(
    text: str,
    voice: str = "",
    speed: float = 1.0,
    format: str = "wav",
) -> bytes:
    """
    Generate speech from text using the local oMLX Kokoro TTS endpoint.

    Very long texts are split into chunks (each request stays well under the
    model's comfortable input size) and the resulting WAV segments are joined
    back into a single file.
    """
    segments = _split_text_for_tts(text)

    audio_segments: List[bytes] = []
    for segment in segments:
        generator = router.tts.text_to_speech(
            segment, provider="omlx", voice=voice, speed=speed, format=format
        )

        buffer: List[bytes] = []
        async for chunk in generator:
            if isinstance(chunk, (bytes, bytearray)):
                buffer.append(bytes(chunk))

        segment_audio = b"".join(buffer)
        if segment_audio:
            audio_segments.append(segment_audio)

    if not audio_segments:
        raise Exception("No audio generated")

    if len(audio_segments) == 1 or format != "wav":
        return b"".join(audio_segments)

    return _join_wav_segments(audio_segments)


# Kokoro TTS input chunk size (characters). Well under the model's context.
_TTS_CHUNK_LIMIT = 3000


def _split_text_for_tts(text: str, limit: int = _TTS_CHUNK_LIMIT) -> List[str]:
    """
    Split text into chunks of at most `limit` characters, preferring
    paragraph and sentence boundaries.
    """
    text = (text or "").strip()
    if not text:
        return []
    if len(text) <= limit:
        return [text]

    chunks: List[str] = []
    current = ""
    for paragraph in text.split("\n\n"):
        candidate = f"{current}\n\n{paragraph}" if current else paragraph
        if len(candidate) <= limit:
            current = candidate
            continue
        if current:
            chunks.append(current)
            current = ""
        # A single oversized paragraph: break it at sentence boundaries
        while len(paragraph) > limit:
            cut = paragraph.rfind(". ", 0, limit)
            if cut <= 0:
                cut = limit
            chunks.append(paragraph[: cut + 1])
            paragraph = paragraph[cut + 1 :].strip()
        current = paragraph
    if current:
        chunks.append(current)
    return chunks


def _join_wav_segments(segments: List[bytes]) -> bytes:
    """
    Join several 16-bit PCM WAV byte strings into a single WAV file.
    Falls back to raw concatenation if any segment is not a valid WAV.
    """
    import io
    import wave

    try:
        readers = []
        for data in segments:
            reader = wave.open(io.BytesIO(data), "rb")
            readers.append(reader)
        params = readers[0].getparams()
        out = io.BytesIO()
        with wave.open(out, "wb") as writer:
            writer.setparams(params)
            for reader in readers:
                writer.writeframes(reader.readframes(reader.getnframes()))
        for reader in readers:
            reader.close()
        return out.getvalue()
    except Exception:
        return b"".join(segments)


async def generate_image(prompt: str, model: str = "sd-xl"):
    """
    Generate an image from a text prompt.
    """
    generator = router.image_gen.generate_image(prompt, model)

    async for chunk in generator:
        if "error" in chunk:
            yield chunk
            return

        if "image" in chunk:
            yield {"image": chunk["image"]}


async def analyze_image_with_ai(image_data: str, prompt: str, provider: str = "", model: str = "") -> str:
    """
    Analyze an image with AI.
    """
    # Convert base64 to image format
    if image_data.startswith("data:"):
        image_data = image_data.split(",", 1)[1]

    # The Codex agent path is text-only; fall back to the default VLM
    # provider (oMLX) when no usable vision provider was selected.
    if not provider or provider == "codex" or not settings.get_provider(provider):
        provider = "omlx"

    # Use the vision capability with the selected provider and model
    response = ""
    generator = router.vision.analyze_image_base64(
        image_data,
        prompt,
        provider,
        model,
    )

    async for chunk in generator:
        if "text" in chunk:
            response += chunk["text"]
        elif "error" in chunk:
            return f"Error: {chunk['error']}"

    return response


# =============================================================================
# Run the server
# =============================================================================
if __name__ == "__main__":
    print(f"Starting AI Studio...")
    print(f"API Server: http://{settings.host}:{settings.port}")
    print(f"Frontend URL: http://{settings.host}:{settings.port}")

    uvicorn.run(
        "main:app",
        host=settings.host,
        port=settings.port,
        reload=True,
        reload_dirs=[str(Path(__file__).parent)],
    )
