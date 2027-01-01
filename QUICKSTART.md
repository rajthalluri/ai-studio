# AI Studio - Quick Start Guide

## What You've Built

A complete, modular Python application that acts as a central orchestrator for local LLMs with:

✅ **Chat** - Streaming conversations with local models
✅ **Vision** - Image upload and analysis
✅ **Documents** - PDF/Excel text extraction and summarization
✅ **Voice** - Text-to-speech and speech-to-text
✅ **Image Generation** - Create images from text prompts
✅ **Modular Architecture** - Easy to extend with new providers

## Project Structure

```
ai-studio/
├── backend/
│   ├── main.py              # FastAPI server
│   ├── config.py            # Configuration
│   ├── providers/           # Model providers (LM Studio, Ollama, etc.)
│   ├── capabilities/        # Feature modules
│   ├── orchestrator/        # Task routing
│   └── utils/               # Utilities
├── frontend-react/
│   ├── index.html           # App entry HTML
│   ├── src/
│   │   ├── main.tsx         # App bootstrap
│   │   ├── App.tsx          # App shell & routing
│   │   ├── api.ts           # Typed API client
│   │   ├── components/      # Views (chat, vision, docs, voice, …)
│   │   └── styles/          # Styling
│   └── dist/                # Production build served by FastAPI
├── restart.sh               # Stop, rebuild UI, and restart the stack
├── requirements.txt         # Python dependencies
├── setup.sh                 # Setup script
├── run.sh                   # Run script
└── README.md                # Full documentation
```

## Quick Start (3 Steps)

### 1. Install Dependencies

```bash
cd /path/to/ai-studio   # your local clone path
./setup.sh
```

This will:
- Create a virtual environment
- Install all dependencies (FastAPI, httpx, pdfplumber, etc.)

### 2. Start Your Local LLM Server

Choose one:

**LM Studio** (default):
- Open LM Studio
- Load a model
- Start the server (usually on port 1234)

**Ollama**:
```bash
ollama serve
```

### 3. Run the Orchestrator

```bash
./run.sh
```

Or manually:
```bash
source venv/bin/activate
python backend/main.py
```

Then open **http://localhost:8000** in your browser.

## Testing

To verify the backend works:

```bash
python test_backend.py
```

## How It Works

### Architecture

1. **Frontend** - Vanilla HTML/CSS/JS (no build step needed)
2. **Backend** - FastAPI server with WebSocket support
3. **Providers** - Pluggable adapters (OpenAI-compatible API)
4. **Capabilities** - Feature modules (chat, vision, docs, voice, image gen)

### Adding a New Provider

To add a new provider (e.g., a custom local server):

1. Create a new file in `backend/providers/your_provider.py`
2. Inherit from `BaseProvider`
3. Implement the required methods
4. Register it in `backend/providers/registry.py`

### Adding a New Capability

To add a new capability (e.g., video analysis):

1. Create a new file in `backend/capabilities/your_capability.py`
2. Implement the capability class
3. Register it in `backend/orchestrator/router.py`
4. Add UI in `frontend-react/src/components/` (React component)

## Configuration

Settings can be configured via:

1. **UI** - Click the settings icon in the sidebar
2. **Environment variables** - See `.env.example`
3. **Config file** - Set `ORCH_CONFIG_PATH` to a custom path

## Common Issues

### "Connection refused"

Make sure your LLM server is running:
- LM Studio: `http://localhost:1234`
- Ollama: `http://localhost:11434`

### "No models found"

Check that your provider has models available:
```bash
curl http://localhost:1234/v1/models
```

### "Module not found"

Activate the virtual environment:
```bash
source venv/bin/activate
```

## Next Steps

- **Customize the UI** - Edit `frontend-react/src/styles/style.css`
- **Add new features** - Create new capability modules
- **Add more providers** - Extend the provider registry
- **Package as desktop app** - Use Electron or Tauri

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/` | GET | Serve frontend |
| `/health` | GET | Health check |
| `/api/providers` | GET | List providers |
| `/api/models/{provider}` | GET | List models |
| `/api/chat` | POST | Chat (streaming) |
| `/api/upload/document` | POST | Upload document |
| `/api/audio/transcribe` | POST | Transcribe audio |
| `/api/audio/speak` | POST | Generate speech |
| `/api/image/generate` | POST | Generate image |

## Features

### Chat
- Streaming responses
- Multi-turn conversations
- Model selection per conversation
- Session history

### Vision
- Image upload
- Drag-and-drop
- Analysis with vision models

### Documents
- PDF text extraction
- Excel data parsing
- Summarization
- Q&A

### Voice
- Text-to-speech (edge-tts, pyttsx3, OpenAI)
- Speech-to-text (whisper, OpenAI)
- Voice selection

### Image Generation
- Text-to-image
- Prompt-based
- History tracking

## Development

To run in development mode with auto-reload:

```bash
source venv/bin/activate
uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000
```

## License

MIT License

## Support

For issues or questions:
- Check the README.md for detailed documentation
- Open an issue on the repository
