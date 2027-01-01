# Architecture — AI Studio (AI Studio)

High-level design diagram. Rendered by GitHub, VS Code (Markdown Preview Mermaid),
or any Mermaid tool. A polished standalone version also lives in
`architecture.html` (open in a browser).

```mermaid
flowchart TB
    subgraph Client["Browser — Frontend (React + TypeScript, Vite build)"]
        UI["frontend-react/dist — index.html + bundled assets"]
        Views["Components: Chat / Vision / Docs / Voice / ImageGen / Sessions / Settings"]
        APIJS["src/api.ts — typed REST + WebSocket client<br/>(SSE streaming, marked/dompurify/hljs/mermaid rendering)"]
        Views --> APIJS
    end

    subgraph Backend["FastAPI Backend (backend/main.py, Python)"]
        HTTP["API Layer<br/>REST endpoints - WebSocket - streaming responses<br/>CORS middleware - serves React build at /"]

        subgraph Orchestration["Orchestration"]
            Router["TaskRouter<br/>orchestrator/router.py"]
            SessMgr["SessionManager<br/>orchestrator/session.py"]
        end

        subgraph Caps["Capabilities (backend/capabilities/)"]
            Chat["Chat"]
            Codex["Codex Agent<br/>(openai-codex SDK)"]
            Vision["Vision"]
            PDF["PDF"]
            Excel["Excel"]
            TTS["TTS"]
            STT["STT"]
            ImgGen["Image Generation"]
        end

        Utils["utils/: streaming - audio - files"]
        Config["config.py — Settings<br/>env vars + defaults"]
    end

    subgraph ProviderLayer["Provider Registry (backend/providers/)"]
        Reg["ProviderRegistry<br/>instance cache + model discovery"]
        OAI["OpenAICompatProvider<br/>unified OpenAI-style client"]
        Reg --> OAI
    end

    subgraph Models["Local Model Servers (user-managed)"]
        LMStudio["LM Studio"]
        Ollama["Ollama"]
        LocalAI["LocalAI"]
        oMLX["oMLX (default)"]
    end

    subgraph Storage["Storage"]
        DB[("PostgreSQL 16<br/>docker-compose - psycopg3 pool<br/>graceful fallback if down")]
        SessStore["sessions.py — session store"]
        DataDir["data/ — uploads & generated files"]
    end

    APIJS -- "HTTP / WS (localhost:8000)" --> HTTP
    HTTP --> Router
    HTTP --> SessMgr
    Router --> Chat & Codex & Vision & PDF & Excel & TTS & STT & ImgGen
    Caps --> Utils
    Caps --> Reg
    OAI -- "OpenAI-compatible API" --> LMStudio & Ollama & LocalAI & oMLX
    Codex -- "CODEX_HOME local provider" --> oMLX
    SessMgr --> SessStore --> DB
    HTTP --> DataDir
    Config -.-> Backend
```

## Layer responsibilities

| Layer | Where | Responsibility |
|---|---|---|
| Frontend | `frontend-react/` | Single-page React UI (Vite + TypeScript); all AI interactions via typed `src/api.ts` client over REST/WebSocket |
| API layer | `backend/main.py` | Routes, Pydantic models, file uploads, streaming, serves the React build from `frontend-react/dist/` |
| Orchestration | `backend/orchestrator/` | `TaskRouter` dispatches to capabilities; `SessionManager` tracks conversations |
| Capabilities | `backend/capabilities/` | One module per modality (chat, vision, docs, voice, image gen) |
| Providers | `backend/providers/` | Pluggable registry; everything is an OpenAI-compatible endpoint |
| Storage | `backend/db.py`, `docker-compose.yml` | PostgreSQL for session persistence; degrades gracefully |
| Config | `backend/config.py`, `.env` | Provider endpoints, default model, ports — env-driven |

## Key design decisions

- **Provider-agnostic**: all local model servers speak the OpenAI API, so
  adding a provider = adding a `ProviderConfig`, not new code.
- **Single process, no queue**: FastAPI serves UI + API together; good enough
  for a local single-user tool.
- **Resilient persistence**: DB pool is optional — if Postgres is down the
  app starts and session endpoints return 503 instead of crashing.
- **Codex SDK path**: agent-style chat bypasses the registry and uses the
  official `openai-codex` SDK pointed at the local oMLX server via `CODEX_HOME`.
