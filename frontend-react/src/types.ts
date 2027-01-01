/** Shared types for the AI Studio React UI. */

export type Role = 'user' | 'assistant'

export interface Attachment {
  path: string
  filename?: string
  size?: number
}

export interface PendingImage {
  dataUrl: string
  name?: string
}

export interface ChatMessage {
  role: Role
  content: string
  attachments?: Attachment[]
  images?: PendingImage[]
}

export interface Session {
  id: string
  title: string | null
  provider: string
  model: string
  pinned: boolean
  created_at: string | null
  updated_at: string | null
  message_count?: number
  last_preview?: string | null
}

export interface SessionMessage {
  role: string
  content: string
  images?: PendingImage[] | null
  created_at?: string | null
}

export interface ModelInfo {
  id: string
  owned_by?: string
  [key: string]: unknown
}

export interface ProviderInfo {
  id: string
  name: string
  base_url: string
  enabled: boolean
}

export type HealthStatus = 'online' | 'empty' | 'offline'

export interface ProviderHealth {
  status: HealthStatus
  latencyMs: number
}

export type ToastKind = 'info' | 'success' | 'error'

export interface Toast {
  id: number
  message: string
  kind: ToastKind
}

export type ModalKind = 'vision' | 'docs' | 'voice' | 'imagegen' | 'settings'

export interface TtsVoice {
  id: string
  name: string
  language: string
  gender: string
}

export type ReadAloudStatus = 'idle' | 'loading' | 'playing' | 'paused'

export interface ReadAloudState {
  status: ReadAloudStatus
  index: number | null
}

export interface SettingsValues {
  provider: string
  base_url: string
  api_key: string
  temperature: number
}
