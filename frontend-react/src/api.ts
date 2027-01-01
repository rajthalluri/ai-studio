/**
 * Typed API client for the FastAPI backend.
 * Mirrors the legacy frontend/js/api.js surface.
 */
import type {
  Attachment, ModelInfo, PendingImage, ProviderInfo, Session,
  SessionMessage, TtsVoice,
} from './types'

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

function extractErrorMessage(error: unknown, fallback: string): string {
  const detail = (error as { detail?: unknown } | null)?.detail
  if (typeof detail === 'string' && detail) return detail
  if (detail !== null && detail !== undefined) {
    try {
      return JSON.stringify(detail)
    } catch {
      return fallback
    }
  }
  return fallback
}

async function jsonFetch<T>(url: string, options: RequestInit = {}, fallback = `Request failed`): Promise<T> {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new ApiError(extractErrorMessage(error, `${fallback} (${response.status})`), response.status)
  }
  return response.json() as Promise<T>
}

export interface ChatStreamParams {
  messages: { role: string; content: string }[]
  provider: string
  model: string
  sessionId: string | null
  attachments: Attachment[]
  images: PendingImage[]
  signal?: AbortSignal
}

export interface SseChunk {
  text?: string
  error?: unknown
}

/**
 * Parse an SSE response body into chunks. Yields parsed `data:` payloads
 * and stops at the `data: [DONE]` sentinel.
 */
export async function* parseSse(response: Response): AsyncGenerator<SseChunk> {
  const reader = response.body?.getReader()
  if (!reader) return
  const decoder = new TextDecoder()
  let buffer = ''

  const handleLine = (line: string): SseChunk | null => {
    if (!line.startsWith('data: ')) return null
    const payload = line.slice(6)
    if (payload === '[DONE]') return null
    try {
      return JSON.parse(payload) as SseChunk
    } catch {
      return null
    }
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    for (const line of lines) {
      const chunk = handleLine(line)
      if (chunk) yield chunk
      if (line === 'data: [DONE]') return
    }
  }
  if (buffer.startsWith('data: ')) {
    const chunk = handleLine(buffer)
    if (chunk) yield chunk
  }
}

export const api = {
  async health(): Promise<{ status: string; version?: string }> {
    return jsonFetch('/health', {}, 'Server is not running')
  },

  async listProviders(): Promise<ProviderInfo[]> {
    return jsonFetch('/api/providers', {}, 'Failed to load providers')
  },

  async getModels(provider: string): Promise<{ models: ModelInfo[]; defaultModel: string }> {
    try {
      const data = await jsonFetch<{ models?: ModelInfo[]; default_model?: string }>(
        `/api/models/${encodeURIComponent(provider)}`, {}, 'Failed to load models')
      return { models: data.models || [], defaultModel: data.default_model || '' }
    } catch {
      return { models: [], defaultModel: '' }
    }
  },

  /** Start a streaming chat request; caller consumes the SSE body. */
  async chatStream(params: ChatStreamParams): Promise<Response> {
    const body: Record<string, unknown> = {
      messages: params.messages,
      provider: params.provider,
      model: params.model,
      stream: true,
    }
    if (params.sessionId) body.session_id = params.sessionId
    if (params.attachments.length) {
      body.attachments = params.attachments.map((a) => ({ path: a.path, filename: a.filename || '' }))
    }
    if (params.images.length) body.images = params.images.map((i) => i.dataUrl)

    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: params.signal,
    })
    if (!response.ok) {
      const error = await response.json().catch(() => null)
      throw new ApiError(extractErrorMessage(error, 'Chat request failed'), response.status)
    }
    return response
  },

  // ----- Sessions -----

  createSession(provider: string, model = '', title: string | null = null): Promise<Session> {
    return jsonFetch('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({ provider, model, title }),
    }, 'Failed to create session')
  },

  async listSessions(): Promise<Session[]> {
    const data = await jsonFetch<{ sessions?: Session[] }>('/api/sessions', {}, 'Failed to load sessions')
    return data.sessions || []
  },

  getSession(sid: string): Promise<{ session: Session; messages: SessionMessage[] }> {
    return jsonFetch(`/api/sessions/${encodeURIComponent(sid)}`, {}, 'Failed to load session')
  },

  renameSession(sid: string, title: string): Promise<Session> {
    return jsonFetch(`/api/sessions/${encodeURIComponent(sid)}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }, 'Failed to rename session')
  },

  pinSession(sid: string, pinned: boolean): Promise<Session> {
    return jsonFetch(`/api/sessions/${encodeURIComponent(sid)}`, {
      method: 'PATCH',
      body: JSON.stringify({ pinned }),
    }, 'Failed to update pin')
  },

  forkSession(sid: string): Promise<{ session: Session; messages: SessionMessage[] }> {
    return jsonFetch(`/api/sessions/${encodeURIComponent(sid)}/fork`, { method: 'POST' }, 'Failed to fork session')
  },

  deleteSession(sid: string): Promise<unknown> {
    return jsonFetch(`/api/sessions/${encodeURIComponent(sid)}`, { method: 'DELETE' }, 'Failed to delete session')
  },

  trimSessionMessages(sid: string, count: number): Promise<unknown> {
    return jsonFetch(
      `/api/sessions/${encodeURIComponent(sid)}/messages?count=${encodeURIComponent(count)}`,
      { method: 'DELETE' },
      'Failed to update session history',
    )
  },

  // ----- Documents -----

  uploadDocument(file: File): Promise<{ text: string; size: number; filename: string; path: string }> {
    const formData = new FormData()
    formData.append('file', file)
    return fetch('/api/upload/document', { method: 'POST', body: formData })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok) {
          throw new ApiError(extractErrorMessage(data, 'Upload failed'), response.status)
        }
        return data
      })
  },

  // ----- Vision / image tools -----

  visionAnalyze(params: { image: string; prompt: string; provider: string; model: string }): Promise<{ status: string; result: string }> {
    return jsonFetch('/api/vision/analyze', {
      method: 'POST',
      body: JSON.stringify(params),
    }, 'Analysis failed')
  },

  imageGenerate(prompt: string): Promise<{ status?: string; image?: string; error?: string }> {
    return jsonFetch('/api/image/generate', {
      method: 'POST',
      body: JSON.stringify({ prompt }),
    }, 'Image generation failed')
  },

  // ----- Audio -----

  async speak(text: string, voice: string, speed: number): Promise<Blob> {
    const response = await fetch('/api/audio/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice, speed, format: 'wav' }),
    })
    if (!response.ok) throw new ApiError(`Speech generation failed (HTTP ${response.status})`, response.status)
    return response.blob()
  },

  async listVoices(): Promise<{ model: string; default_voice: string; voices: TtsVoice[] }> {
    return jsonFetch('/api/tts/voices', {}, 'Failed to load voices')
  },

  async transcribe(file: File): Promise<{ status?: string; result?: string; error?: string }> {
    const formData = new FormData()
    formData.append('audio', file)
    const response = await fetch('/api/audio/transcribe', { method: 'POST', body: formData })
    const data = await response.json().catch(() => null)
    if (!response.ok) {
      throw new ApiError(extractErrorMessage(data, 'Transcription failed'), response.status)
    }
    return data
  },
}

/** Convert any error value to a readable string (never "[object Object]"). */
export function stringifyError(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === undefined || value === null) return 'Unknown error'
  if (value instanceof Error) return value.message
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}
