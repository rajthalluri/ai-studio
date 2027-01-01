import { useCallback, useEffect, useRef, useState } from 'react'
import { api, stringifyError } from './api'
import type { ModalKind, ModelInfo, Toast, ToastKind } from './types'
import { PROVIDER_LABELS, useProviderHealth } from './useProviderHealth'
import ChatView, { type ChatHandle } from './components/ChatView'
import SessionsPanel from './components/SessionsPanel'
import Topbar from './components/Topbar'
import Toasts from './components/Toasts'
import { VisionModal } from './components/modals/VisionModal'
import { DocsModal } from './components/modals/DocsModal'
import { VoiceModal } from './components/modals/VoiceModal'
import { ImageGenModal } from './components/modals/ImageGenModal'
import { SettingsModal } from './components/modals/SettingsModal'

const PROVIDER_IDS = Object.keys(PROVIDER_LABELS)

function initialTheme(): 'light' | 'dark' {
  const stored = localStorage.getItem('theme')
  if (stored) return stored === 'dark' ? 'dark' : 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function isMobileViewport(): boolean {
  return window.matchMedia('(max-width: 919px)').matches
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(initialTheme)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [modal, setModal] = useState<ModalKind | null>(null)
  const [provider, setProvider] = useState('codex')
  const [model, setModel] = useState('')
  const [models, setModels] = useState<ModelInfo[]>([])
  const [pendingModel, setPendingModel] = useState<string | null>(null)
  const [sessionsCollapsed, setSessionsCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [sessionsRefresh, setSessionsRefresh] = useState(0)
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const chatRef = useRef<ChatHandle>(null)
  const toastSeq = useRef(0)

  const showToast = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = ++toastSeq.current
    setToasts((prev) => [...prev, { id, message, kind }])
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, 3000)
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    localStorage.setItem('theme', theme)
  }, [theme])

  const { health, checking, checkAll } = useProviderHealth(PROVIDER_IDS)

  // Load the model list whenever the provider changes.
  useEffect(() => {
    let cancelled = false
    setModels([])
    void (async () => {
      const { models: list, defaultModel } = await api.getModels(provider)
      if (cancelled) return
      setModels(list)
      setModel((current) => {
        if (current && list.some((m) => m.id === current)) return current
        if (list.some((m) => m.id === defaultModel)) return defaultModel
        return ''
      })
    })()
    return () => {
      cancelled = true
    }
  }, [provider])

  // Restore a model requested while its provider was still loading.
  useEffect(() => {
    if (!pendingModel || models.length === 0) return
    if (models.some((m) => m.id === pendingModel)) {
      setModel(pendingModel)
      setPendingModel(null)
    }
  }, [models, pendingModel])

  const toggleSessions = useCallback(() => {
    if (isMobileViewport()) setMobileOpen((open) => !open)
    else setSessionsCollapsed((collapsed) => !collapsed)
  }, [])

  const openSession = useCallback(async (sessionId: string) => {
    try {
      const data = await api.getSession(sessionId)
      chatRef.current?.loadSession(data.session, data.messages || [])
      if (data.session.provider && data.session.provider !== provider) {
        setPendingModel(data.session.model || null)
        setProvider(data.session.provider)
      } else if (data.session.model) {
        setModel(data.session.model)
      }
      if (isMobileViewport()) setMobileOpen(false)
    } catch (error) {
      showToast(stringifyError(error), 'error')
    }
  }, [provider, showToast])

  const openFork = useCallback(async (sessionId: string) => {
    try {
      const data = await api.forkSession(sessionId)
      chatRef.current?.loadSession(data.session, data.messages || [])
      setSessionsRefresh((r) => r + 1)
      if (isMobileViewport()) setMobileOpen(false)
    } catch (error) {
      showToast(stringifyError(error), 'error')
    }
  }, [showToast])

  const handleNewChat = useCallback(() => {
    // Match the legacy behavior: a fresh chat always opens in a new tab.
    window.open(window.location.href, '_blank', 'noopener')
  }, [])

  const onActiveSessionChange = useCallback((id: string | null) => setActiveSessionId(id), [])
  const onSessionCreated = useCallback(() => setSessionsRefresh((r) => r + 1), [])

  const providerHealth = health[provider]
  const bannerVisible = !checking && providerHealth &&
    (providerHealth.status === 'offline' || providerHealth.status === 'empty')
  const banner = bannerVisible ? (
    <div className="offline-banner show" id="offline-banner">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
      <span id="offline-banner-text">
        {providerHealth.status === 'empty'
          ? `${PROVIDER_LABELS[provider] || provider} is reachable but reports no models.`
          : `Cannot reach ${PROVIDER_LABELS[provider] || provider}. Is the server running?`}
      </span>
      <button type="button" className="offline-retry" id="offline-retry" onClick={checkAll}>Retry</button>
    </div>
  ) : null

  return (
    <div className={`app-container${sessionsCollapsed ? ' sessions-collapsed' : ''}`}>
      <SessionsPanel
        activeSessionId={activeSessionId}
        refreshToken={sessionsRefresh}
        onOpenSession={(id) => void openSession(id)}
        onOpenFork={openFork}
        onDeleted={(id) => {
          if (activeSessionId === id) chatRef.current?.newChat()
        }}
        onRenamed={(id, title) => {
          if (activeSessionId === id) document.title = title
        }}
        showToast={showToast}
        onNewChat={handleNewChat}
        onTogglePanel={toggleSessions}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />
      <div className="app-main-column">
        <Topbar
          providers={PROVIDER_IDS.map((id) => ({ id, name: PROVIDER_LABELS[id] }))}
          health={health}
          checking={checking}
          onPopoverOpen={checkAll}
          provider={provider}
          onProviderChange={setProvider}
          models={models}
          model={model}
          onModelChange={setModel}
          dark={theme === 'dark'}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onToggleSessions={toggleSessions}
          onOpenSettings={() => setModal('settings')}
        />
        <ChatView
          ref={chatRef}
          provider={provider}
          model={model}
          onSessionCreated={onSessionCreated}
          onActiveSessionChange={onActiveSessionChange}
          onOpenModal={setModal}
          showToast={showToast}
          banner={banner}
        />
      </div>
      <Toasts toasts={toasts} />
      {modal === 'vision' && (
        <VisionModal provider={provider} model={model} onClose={() => setModal(null)} showToast={showToast} />
      )}
      {modal === 'docs' && (
        <DocsModal
          onClose={() => setModal(null)}
          showToast={showToast}
          onAttach={(file) => {
            chatRef.current?.attachFile(file)
            setModal(null)
          }}
        />
      )}
      {modal === 'voice' && <VoiceModal onClose={() => setModal(null)} showToast={showToast} />}
      {modal === 'imagegen' && <ImageGenModal onClose={() => setModal(null)} showToast={showToast} />}
      {modal === 'settings' && <SettingsModal onClose={() => setModal(null)} showToast={showToast} />}
    </div>
  )
}
