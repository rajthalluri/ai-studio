# Request Workflow — AI Studio

## End-to-end request lifecycle

```mermaid
flowchart TB
    Start([User action in browser]) --> UI["Frontend view<br/>(Chat / Vision / Docs / Voice / ImageGen)"]
    UI --> JS["js/api.js<br/>builds REST request or opens WS"]

    JS --> Route{"Endpoint?"}

    Route -- "POST /api/chat" --> ChatFlow
    Route -- "POST /api/chat/complete" --> ChatFlow
    Route -- "WS /ws/chat/{session_id}" --> WsFlow["WebSocket handler<br/>bidirectional streaming"]
    Route -- "POST /api/document" --> DocFlow
    Route -- "POST /api/audio/transcribe" --> AudioFlow
    Route -- "POST /api/audio/speak" --> AudioFlow
    Route -- "POST /api/image/generate" --> ImgFlow
    Route -- "POST /api/vision/analyze" --> VisionFlow

    subgraph ChatFlow["Chat path"]
        SM["SessionManager<br/>load/create session, append history"] --> Router["TaskRouter.process()<br/>capability = chat"]
        Router --> Cap["ChatCapability<br/>build prompt + messages"]
    end

    subgraph DocFlow["Document path"]
        Save1["Save upload to data/"] --> Extract["Extract text<br/>(PDF / Excel parsers)"]
        Extract --> SumCap["PDF / Excel Capability<br/>summarize via chat model"]
    end

    subgraph AudioFlow["Audio path"]
        Save2["Save audio to data/"] --> Direction{"STT or TTS?"}
        Direction -- STT --> STTCap["STTCapability → transcription"]
        Direction -- TTS --> TTSCap["TTSCapability → audio file"]
    end

    subgraph VisionFlow["Vision path"]
        Enc["Encode image (base64)"] --> VisCap["VisionCapability<br/>multimodal chat request"]
    end

    subgraph ImgFlow["Image generation path"]
        ImgCap["ImageGenCapability"]
    end

    Cap --> Provider
    SumCap --> Provider
    STTCap --> Provider
    VisCap --> Provider
    WsFlow --> Provider

    subgraph Provider["Provider resolution"]
        Reg["ProviderRegistry<br/>resolve provider/model"] --> Client["OpenAICompatProvider<br/>OpenAI-style HTTP client"]
        Client --> Model["Local model server<br/>oMLX / LM Studio / Ollama / LocalAI"]
    end

    Model --> Stream{"Streaming?"}
    Stream -- Yes --> SSE["SSE chunks yielded back<br/>through FastAPI StreamingResponse"]
    Stream -- No --> JSON["JSON response"]

    SSE --> Persist["Persist assistant message<br/>to session store"]
    JSON --> Persist
    TTSCap --> FileResp["Return audio file<br/>(FileResponse)"]
    ImgCap --> SaveGen["Save generated image to data/"]

    Persist --> Render["Frontend renders<br/>(marked / hljs / mermaid)"]
    FileResp --> Render
    SaveGen --> Render
    Render --> Done([User sees result])
```

## Session lifecycle

```mermaid
sequenceDiagram
    participant U as User
    participant F as Frontend (api.js)
    participant M as FastAPI (main.py)
    participant S as SessionManager
    participant R as TaskRouter
    participant P as ProviderRegistry → Local model

    U->>F: Send message (Chat view)
    F->>M: POST /api/chat {session_id, messages, model}
    M->>S: Load session (create if missing)
    S-->>M: Session history + config
    M->>R: process({capability: "chat", ...})
    R->>P: OpenAI-compatible request
    P-->>R: Streamed tokens
    R-->>M: Async generator of chunks
    M-->>F: SSE stream (token by token)
    M->>S: Append user + assistant messages
    F-->>U: Rendered Markdown (live)
```
