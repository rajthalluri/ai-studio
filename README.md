# AI Studio

A unified interface for local AI models — chat, vision, document analysis, voice, and image generation.

## Features

- **Chat** — Conversations with local LLMs (via LM Studio, Ollama, etc.)
- **Vision** — Upload and analyze images
- **Documents** — Upload and analyze PDFs, Excel files, and more
- **Voice** — Text-to-speech and speech-to-text
- **Image Generation** — Create images from text descriptions

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    Frontend (HTML/CSS/JS)              │
└─────────────────────────────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────┐
│              FastAPI Backend (Python)                  │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐   │
│  │  Chat      │  │   Vision    │  │   Voice     │   │
│  └─────────────┘  └─────────────┘  └─────────────┘   │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐   │
│  │  Docs      │  │  Image Gen  │  │  TTS/STT    │   │
│  └─────────────┘  └─────────────┘  └─────────────┘   │
└─────────────────────────────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────┐
│              Provider Registry (Pluggable)              │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐   │
│  │  LM Studio  │  │   Ollama   │  │   LocalAI   │   │
│  └─────────────┘  └─────────────┘  └─────────────┘   │
└─────────────────────────────────────────────────────────┘
```

## Installation

### Prerequisites

- Python 3.9+
- At least one local AI provider installed:
  - [LM Studio](https://lmstudio.ai/)
  - [Ollama](https://ollama.ai/)
  - [LocalAI](https://localai.io/)

### Setup

1. **Run the setup script:**

```bash
./setup.sh
```

2. **Start the server:**

```bash
./run.sh
```

3. **Open your browser:**

Navigate to [http://localhost:8000](http://localhost:8000)

## Configuration

### Provider Settings

Settings can be configured via the UI or environment variables:

| Environment Variable | Description | Default |
|---------------------|-------------|---------|
| `ORCH_HOST` | Server host | `127.0.0.1` |
| `ORCH_PORT` | Server port | `8000` |
| `ORCH_DEFAULT_MODEL` | Default model | (auto-detect) |
| `ORCH_CONFIG_PATH` | Config file path | `~/.ai-studio/` |

### Custom Provider

To add a custom provider, set the base URL:

```bash
export ORCH_CONFIG_PATH=~/.ai-studio/config.json
```

## Project Structure

```
ai-studio/
├── backend/
│   ├── main.py              # FastAPI application
│   ├── config.py            # Configuration
│   ├── providers/           # Model providers
│   │   ├── base.py
│   │   ├── openai_compat.py
│   │   └── registry.py
│   ├── capabilities/        # Feature modules
│   │   ├── chat.py
│   │   ├── vision.py
│   │   ├── pdf.py
│   │   ├── excel.py
│   │   ├── tts.py
│   │   ├── stt.py
│   │   └── image_gen.py
│   ├── orchestrator/        # Task routing
│   │   ├── router.py
│   │   └── session.py
│   └── utils/               # Utilities
│       ├── files.py
│       ├── audio.py
│       └── streaming.py
├── frontend/
│   ├── index.html
│   ├── css/
│   │   └── style.css
│   └── js/
│       ├── app.js
│       ├── api.js
│       ├── chat.js
│       ├── vision.js
│       ├── docs.js
│       ├── voice.js
│       ├── imagegen.js
│       └── settings.js
├── requirements.txt
├── setup.sh
└── run.sh
```

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/chat` | POST | Chat completion (streaming/non-streaming) |
| `/api/models/{provider}` | GET | List models for a provider |
| `/api/upload/document` | POST | Upload a document |
| `/api/audio/transcribe` | POST | Transcribe audio |
| `/api/audio/speak` | POST | Generate speech |
| `/api/image/generate` | POST | Generate an image |

## Development

To run in development mode with auto-reload:

```bash
source venv/bin/activate
uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000
```

## Troubleshooting

### "Connection refused" when starting

Make sure LM Studio or Ollama is running on the correct port:
- LM Studio: `http://localhost:1234`
- Ollama: `http://localhost:11434`

### "No models found"

Check that your provider is running and has models available:

```bash
# For LM Studio
curl http://localhost:1234/v1/models

# For Ollama
curl http://localhost:11434/api/tags
```

### Audio capture not working

On macOS, install portaudio:

```bash
brew install portaudio
```

## License

[Apache License 2.0](LICENSE) — free for commercial use, modifications, and distribution with patent grant.

## Contributing

Contributions are welcome! Please open an issue or pull request.