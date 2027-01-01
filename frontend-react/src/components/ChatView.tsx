import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState,
  type ReactNode,
} from 'react'
import { api, parseSse, stringifyError } from '../api'
import { fileExt, formatSize, fileToDataUrl, resample, concatPcm, buildWav } from '../audio'
import { PROVIDER_LABELS } from '../useProviderHealth'
import { useReadAloud } from '../useReadAloud'
import type { Attachment, ChatMessage, ModalKind, PendingImage, Session, SessionMessage, ToastKind } from '../types'
import MessageBubble from './MessageBubble'
import StatusBar from './StatusBar'

export interface ChatHandle {
  loadSession: (session: Session, messages: SessionMessage[]) => void
  newChat: () => void
  attachFile: (file: { path: string; filename?: string; size?: number }) => void
}

interface Props {
  provider: string
  model: string
  onSessionCreated: () => void
  onActiveSessionChange: (sessionId: string | null) => void
  onOpenModal: (kind: ModalKind) => void
  showToast: (message: string, kind?: ToastKind) => void
  /** Rendered between the status strip and the chat (offline banner). */
  banner?: ReactNode
}

const SLASH_COMMANDS = [
  { cmd: '/voice', desc: 'Start voice dictation' },
  { cmd: '/image', desc: 'Analyze an image' },
  { cmd: '/doc', desc: 'Summarize a document' },
  { cmd: '/read', desc: 'Toggle auto-read of responses' },
]

const SEND_ICON = (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="12" y1="19" x2="12" y2="5" />
    <polyline points="5 12 12 5 19 12" />
  </svg>
)

const STOP_ICON = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
    <rect x="6" y="6" width="12" height="12" rx="2.5" />
  </svg>
)

const AI_AVATAR = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 8V4H8" />
    <rect width="16" height="12" x="4" y="8" rx="2" />
    <path d="M2 14h2" />
    <path d="M20 14h2" />
    <path d="M15 13v2" />
    <path d="M9 13v2" />
  </svg>
)

const ChatView = forwardRef<ChatHandle, Props>(function ChatView(
  { provider, model, onSessionCreated, onActiveSessionChange, onOpenModal, showToast, banner },
  ref,
) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null)
  const [streaming, setStreaming] = useState(false)
  const [typing, setTyping] = useState(false)
  const [input, setInput] = useState('')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([])
  const [showJump, setShowJump] = useState(false)
  const [recording, setRecording] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [slashOpen, setSlashOpen] = useState(false)
  const [slashIndex, setSlashIndex] = useState(0)
  const [streamChars, setStreamChars] = useState(0)
  const [streamStartedAt, setStreamStartedAt] = useState<number | null>(null)

  const messagesRef = useRef<ChatMessage[]>([])
  const sessionIdRef = useRef<string | null>(null)
  const streamingRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const providerRef = useRef(provider)
  const modelRef = useRef(model)
  providerRef.current = provider
  modelRef.current = model

  // Dictation refs
  const audioCtxRef = useRef<AudioContext | null>(null)
  const captureNodeRef = useRef<ScriptProcessorNode | null>(null)
  const micStreamRef = useRef<MediaStream | null>(null)
  const pcmChunksRef = useRef<Float32Array[]>([])
  const sourceRateRef = useRef(0)
  const dictationPrefixRef = useRef('')
  const dictationTimerRef = useRef<number | null>(null)
  const dictationBusyRef = useRef(false)

  const getMessages = useCallback(() => messagesRef.current, [])
  const readAloud = useReadAloud({ getMessages, onToast: showToast })
  const readAloudRef = useRef(readAloud)
  readAloudRef.current = readAloud

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])
  useEffect(() => {
    sessionIdRef.current = currentSessionId
  }, [currentSessionId])
  useEffect(() => {
    streamingRef.current = streaming
  }, [streaming])

  useEffect(() => {
    onActiveSessionChange(currentSessionId)
  }, [currentSessionId, onActiveSessionChange])

  const setPageTitle = useCallback((title: string | null) => {
    const label = title && title.trim() ? title.trim() : 'AI Studio'
    document.title = label
  }, [])

  // ----- scroll handling -----

  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    if (distance > 120) {
      stickToBottom.current = false
      setShowJump(true)
    } else {
      stickToBottom.current = true
      setShowJump(false)
    }
  }, [])

  useEffect(() => {
    const el = scrollRef.current
    if (el && stickToBottom.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [messages, typing])

  const jumpToLatest = useCallback(() => {
    const el = scrollRef.current
    stickToBottom.current = true
    if (el) el.scrollTop = el.scrollHeight
    setShowJump(false)
  }, [])

  // ----- message helpers -----

  const setMessagesTracked = useCallback((updater: (prev: ChatMessage[]) => ChatMessage[]) => {
    setMessages((prev) => {
      const next = updater(prev)
      messagesRef.current = next
      return next
    })
  }, [])

  const resetChat = useCallback(() => {
    readAloudRef.current.stop()
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
    }
    setStreaming(false)
    setTyping(false)
    setMessagesTracked(() => [])
    setCurrentSessionId(null)
    setAttachments([])
    setPendingImages([])
    setPageTitle(null)
    stickToBottom.current = true
    setShowJump(false)
  }, [setMessagesTracked, setPageTitle])

  useImperativeHandle(ref, () => ({
    loadSession(session, sessionMessages) {
      readAloudRef.current.stop()
      const mapped: ChatMessage[] = sessionMessages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content }))
      setMessagesTracked(() => mapped)
      setCurrentSessionId(session.id)
      setPageTitle(session.title)
      setAttachments([])
      setPendingImages([])
      stickToBottom.current = true
    },
    newChat() {
      resetChat()
    },
    attachFile(file) {
      setAttachments((prev) => {
        if (prev.some((a) => a.path === file.path)) return prev
        return [...prev, { path: file.path, filename: file.filename, size: file.size }]
      })
    },
  }), [resetChat, setMessagesTracked, setPageTitle])

  // ----- streaming completion -----

  const runCompletion = useCallback(async (priorMessages: ChatMessage[]) => {
    const last = priorMessages[priorMessages.length - 1]
    const pendingAttachments = last.attachments || []
    const pendingImagesList = last.images || []

    setStreaming(true)
    setTyping(true)
    setStreamChars(0)
    setStreamStartedAt(Date.now())
    const controller = new AbortController()
    abortRef.current = controller

    // Ensure a persistent session exists (chat still works statelessly if not)
    let sid = sessionIdRef.current
    if (!sid) {
      const title = last.content.slice(0, 60) ||
        (pendingImagesList.length ? '📷 Image analysis' :
        (pendingAttachments.length ? '📎 ' + (pendingAttachments[0].filename || 'Attachment') : ''))
      try {
        const session = await api.createSession(providerRef.current, modelRef.current, title)
        sid = session.id
        sessionIdRef.current = sid
        setCurrentSessionId(sid)
        setPageTitle(session.title || title)
        onSessionCreated()
      } catch {
        showToast('Session storage unavailable — chat will not be saved', 'error')
      }
    }

    try {
      const response = await api.chatStream({
        messages: priorMessages.map((m) => ({ role: m.role, content: m.content })),
        provider: providerRef.current,
        model: modelRef.current,
        sessionId: sid,
        attachments: pendingAttachments,
        images: pendingImagesList,
        signal: controller.signal,
      })

      let full = ''
      let started = false
      for await (const chunk of parseSse(response)) {
        if (chunk.error !== undefined) {
          const text = '\n\nError: ' + stringifyError(chunk.error)
          if (started) {
            setMessagesTracked((prev) => prev.map((m, i) => (i === prev.length - 1 ? { ...m, content: full + text } : m)))
          } else {
            setTyping(false)
            setMessagesTracked((prev) => [...prev, { role: 'assistant', content: 'Error: ' + stringifyError(chunk.error) }])
          }
          return
        }
        const tokenText = chunk.text
        if (tokenText) {
          if (!started) {
            started = true
            setTyping(false)
            setMessagesTracked((prev) => [...prev, { role: 'assistant', content: '' }])
          }
          full += tokenText
          setStreamChars((c) => c + tokenText.length)
          setMessagesTracked((prev) => prev.map((m, i) => (i === prev.length - 1 ? { ...m, content: full } : m)))
        }
      }
      if (!started) {
        setMessagesTracked((prev) => [...prev, { role: 'assistant', content: 'Error: the model returned an empty response' }])
      }
    } catch (error) {
      const isAbort = error instanceof DOMException && error.name === 'AbortError'
      if (!isAbort) {
        const errorMsg = 'Error: ' + stringifyError(error)
        setMessagesTracked((prev) => [...prev, { role: 'assistant', content: errorMsg }])
      }
    } finally {
      setStreaming(false)
      setTyping(false)
      setStreamStartedAt(null)
      abortRef.current = null
      // Generation fully finished — hand the composer back to the user.
      textareaRef.current?.focus()
      if (readAloudRef.current.autoRead) {
        const finalMessages = messagesRef.current
        for (let i = finalMessages.length - 1; i >= 0; i--) {
          if (finalMessages[i].role === 'assistant' && finalMessages[i].content.trim()) {
            readAloudRef.current.readFrom(i)
            break
          }
        }
      }
    }
  }, [onSessionCreated, setPageTitle, setMessagesTracked, showToast])

  const sendMessage = useCallback(async () => {
    if (streamingRef.current) return
    const content = input.trim()
    const pendingAttachments = attachments.slice()
    const pendingImagesList = pendingImages.slice()
    if (!content && !pendingAttachments.length && !pendingImagesList.length) return

    const userMessage: ChatMessage = {
      role: 'user',
      content: content ||
        (pendingImagesList.length ? 'Please analyze the attached image(s).' : 'Please analyze the attached file(s).'),
      attachments: pendingAttachments.length ? pendingAttachments : undefined,
      images: pendingImagesList.length ? pendingImagesList : undefined,
    }
    const prior = [...messagesRef.current, userMessage]
    setMessagesTracked(() => prior)
    setInput('')
    setAttachments([])
    setPendingImages([])
    if (textareaRef.current) textareaRef.current.style.height = 'auto'
    stickToBottom.current = true
    await runCompletion(prior)
  }, [input, attachments, pendingImages, runCompletion, setMessagesTracked])

  const stopGeneration = useCallback(() => {
    if (abortRef.current) abortRef.current.abort()
  }, [])

  // Trim the DB history for the trailing turn and return how many were removed.
  const trimTail = useCallback(async (fromIndex: number) => {
    const sid = sessionIdRef.current
    if (!sid) return
    const count = messagesRef.current.length - fromIndex
    if (count <= 0) return
    try {
      await api.trimSessionMessages(sid, count)
    } catch {
      // Best effort; the local state is the source of truth for the UI.
    }
  }, [])

  const regenerate = useCallback(async () => {
    if (streamingRef.current) return
    const msgs = messagesRef.current
    let lastUser = -1
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'user') { lastUser = i; break }
    }
    if (lastUser === -1) return
    readAloudRef.current.stop()
    await trimTail(lastUser)
    const keep = msgs.slice(0, lastUser)
    const userMessage = msgs[lastUser]
    setMessagesTracked(() => keep)
    stickToBottom.current = true
    await runCompletion([...keep, userMessage])
  }, [runCompletion, setMessagesTracked, trimTail])

  const editLast = useCallback(async () => {
    if (streamingRef.current) return
    const msgs = messagesRef.current
    let lastUser = -1
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'user') { lastUser = i; break }
    }
    if (lastUser === -1) return
    readAloudRef.current.stop()
    await trimTail(lastUser)
    const userMessage = msgs[lastUser]
    setMessagesTracked(() => msgs.slice(0, lastUser))
    setInput(userMessage.content)
    setAttachments((userMessage.attachments || []).slice())
    setPendingImages((userMessage.images || []).slice())
    textareaRef.current?.focus()
  }, [setMessagesTracked, trimTail])

  const branchCurrent = useCallback(async () => {
    const sid = sessionIdRef.current
    if (!sid) {
      showToast('Nothing to branch yet — send a message first', 'info')
      return
    }
    try {
      const data = await api.forkSession(sid)
      readAloudRef.current.stop()
      const mapped: ChatMessage[] = (data.messages || [])
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content }))
      setMessagesTracked(() => mapped)
      setCurrentSessionId(data.session.id)
      setPageTitle(data.session.title)
      onSessionCreated()
      showToast('Branched into a new session', 'success')
    } catch (error) {
      showToast(stringifyError(error), 'error')
    }
  }, [onSessionCreated, setPageTitle, setMessagesTracked, showToast])

  const handleTurnAction = useCallback((action: 'regenerate' | 'edit-last' | 'branch') => {
    if (action === 'regenerate') void regenerate()
    else if (action === 'edit-last') void editLast()
    else void branchCurrent()
  }, [regenerate, editLast, branchCurrent])

  const handleCopy = useCallback((index: number) => {
    const msg = messagesRef.current[index]
    if (!msg || !navigator.clipboard) return
    void navigator.clipboard.writeText(msg.content).then(() => {
      showToast('Response copied', 'success')
    }).catch(() => undefined)
  }, [showToast])

  // ----- dictation -----

  const applyDictationText = useCallback((text: string) => {
    setInput([dictationPrefixRef.current, text].filter(Boolean).join(' '))
    textareaRef.current?.focus()
  }, [])

  const stopRecording = useCallback(async () => {
    setRecording(false)
    if (dictationTimerRef.current) {
      window.clearInterval(dictationTimerRef.current)
      dictationTimerRef.current = null
    }
    dictationBusyRef.current = false
    const node = captureNodeRef.current
    if (node) {
      node.onaudioprocess = null
      node.disconnect()
      captureNodeRef.current = null
    }
    const ctx = audioCtxRef.current
    if (ctx) {
      void ctx.close()
      audioCtxRef.current = null
    }
    micStreamRef.current?.getTracks().forEach((track) => track.stop())
    micStreamRef.current = null

    const chunks = pcmChunksRef.current
    pcmChunksRef.current = []
    const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
    const raw = chunks.length ? concatPcm(chunks, totalLength) : new Float32Array(0)
    if (!raw.length || raw.length < sourceRateRef.current * 0.3) return

    setTranscribing(true)
    try {
      const wav = buildWav(resample(raw, sourceRateRef.current, 16000), 16000)
      const data = await api.transcribe(new File([wav], 'dictation.wav', { type: 'audio/wav' }))
      if (data.status !== 'success' || data.error) {
        throw new Error(data.error || 'Transcription failed')
      }
      const text = (data.result || '').trim()
      if (text) applyDictationText(text)
    } catch (error) {
      showToast(`Transcription failed: ${stringifyError(error)}`, 'error')
    } finally {
      setTranscribing(false)
    }
  }, [applyDictationText, showToast])

  // Transcribe the audio captured so far and update the composer live,
  // so dictation text appears in real time while the user keeps talking.
  const streamTranscribe = useCallback(async () => {
    if (dictationBusyRef.current) return
    const chunks = pcmChunksRef.current
    if (!chunks.length) return
    const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
    if (totalLength < sourceRateRef.current * 0.5) return

    dictationBusyRef.current = true
    try {
      const raw = concatPcm(chunks.slice(), totalLength)
      const wav = buildWav(resample(raw, sourceRateRef.current, 16000), 16000)
      const data = await api.transcribe(new File([wav], 'dictation.wav', { type: 'audio/wav' }))
      if (data.status === 'success' && !data.error) {
        const text = (data.result || '').trim()
        if (text) applyDictationText(text)
      }
    } catch {
      // Keep the previous text; retry on the next tick.
    } finally {
      dictationBusyRef.current = false
    }
  }, [applyDictationText])

  const startRecording = useCallback(async () => {
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (error) {
      showToast(`Microphone access denied: ${stringifyError(error)}`, 'error')
      return
    }
    micStreamRef.current = stream
    pcmChunksRef.current = []
    dictationBusyRef.current = false
    dictationPrefixRef.current = input.trim()

    const AudioCtx = window.AudioContext
    const ctx = new AudioCtx()
    audioCtxRef.current = ctx
    sourceRateRef.current = ctx.sampleRate
    const source = ctx.createMediaStreamSource(stream)
    const captureNode = ctx.createScriptProcessor(4096, 1, 1)
    captureNode.onaudioprocess = (event) => {
      pcmChunksRef.current.push(new Float32Array(event.inputBuffer.getChannelData(0)))
    }
    const silentGain = ctx.createGain()
    silentGain.gain.value = 0
    source.connect(captureNode)
    captureNode.connect(silentGain)
    silentGain.connect(ctx.destination)
    captureNodeRef.current = captureNode
    setRecording(true)
    // Re-transcribe every few seconds so words appear in the chat box live.
    dictationTimerRef.current = window.setInterval(() => {
      void streamTranscribe()
    }, 3000)
    showToast('Listening… your words appear live in the chat box', 'info')
  }, [input, showToast, streamTranscribe])

  const toggleRecording = useCallback(() => {
    if (recording) void stopRecording()
    else void startRecording()
  }, [recording, startRecording, stopRecording])

  // ----- composer events -----

  const handlePaste = useCallback((event: React.ClipboardEvent) => {
    const items = event.clipboardData?.items
    if (!items) return
    const images: File[] = []
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) images.push(file)
      }
    }
    if (!images.length) return
    event.preventDefault()
    void Promise.all(images.map(async (file) => ({
      dataUrl: await fileToDataUrl(file),
      name: file.name || 'pasted-image.png',
    }))).then((loaded) => {
      setPendingImages((prev) => [...prev, ...loaded])
    })
  }, [])

  const handleInputKeyDown = useCallback((event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const filtered = slashCommands
    if (slashOpen && filtered.length) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setSlashIndex((i) => (i + 1) % filtered.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setSlashIndex((i) => (i - 1 + filtered.length) % filtered.length)
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        runSlashCommand(filtered[slashIndex].cmd)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setSlashOpen(false)
        return
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void sendMessage()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slashOpen, slashIndex, sendMessage])

  const runSlashCommand = useCallback((cmd: string) => {
    setSlashOpen(false)
    setInput('')
    if (cmd === '/voice') {
      if (!recording) void startRecording()
    } else if (cmd === '/image') {
      onOpenModal('vision')
    } else if (cmd === '/doc') {
      onOpenModal('docs')
    } else if (cmd === '/read') {
      const next = !readAloudRef.current.autoRead
      readAloudRef.current.setAutoRead(next)
      showToast(next ? 'Auto-read enabled — new responses will be read aloud' : 'Auto-read disabled', 'info')
    }
  }, [onOpenModal, recording, startRecording, showToast])

  const handleInputChange = useCallback((event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value
    setInput(value)
    const el = event.target
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, window.innerHeight * 0.4)}px`
    const term = value.trim()
    if (term.startsWith('/') && !term.includes(' ')) {
      setSlashOpen(true)
      setSlashIndex(0)
    } else {
      setSlashOpen(false)
    }
  }, [])

  const slashCommands = SLASH_COMMANDS.filter((c) => {
    const term = input.trim().toLowerCase()
    return !term.startsWith('/') || c.cmd.startsWith(term)
  })

  const useSuggestion = useCallback((text: string) => {
    setInput(text)
    textareaRef.current?.focus()
  }, [])

  const hasPending = attachments.length > 0 || pendingImages.length > 0
  // True once the first token has arrived and the response is still streaming.
  const isStreamingAnswer = streaming && messages.length > 0 && messages[messages.length - 1]?.role === 'assistant'
  const lastAssistantIndex = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return i
    }
    return -1
  })()

  return (
    <>
      <StatusBar
        active={streaming}
        providerLabel={PROVIDER_LABELS[provider] || provider}
        model={model}
        chars={streamChars}
        startedAt={streamStartedAt}
      />
      {banner}
      <main className="main-content">
        <div className={`chat-container${messages.length === 0 ? ' hero-mode' : ''}`} id="chat-container">
          <div className="chat-messages" id="chat-messages" ref={scrollRef} onScroll={handleScroll}>
            {messages.length === 0 && (
              <div className="welcome-message">
                <div className="welcome-icon">
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                  </svg>
                </div>
                <h2>Welcome to AI Studio</h2>
                <p>Chat with your local model — or use the tools below to analyze images, documents, and audio.</p>
                <div className="suggestion-chips">
                  <button className="chip" onClick={() => useSuggestion('What can you help me with?')}>What can you do?</button>
                  <button className="chip" onClick={() => useSuggestion('Explain how local LLM inference works in simple terms')}>Explain local LLMs</button>
                  <button className="chip" onClick={() => useSuggestion('Brainstorm 5 fun project ideas using a local AI')}>Brainstorm ideas</button>
                </div>
              </div>
            )}
            {messages.map((message, index) => (
              <MessageBubble
                key={index}
                message={message}
                index={index}
                isStreaming={streaming && index === messages.length - 1 && message.role === 'assistant'}
                showTurnActions={index === lastAssistantIndex}
                readAloud={readAloud}
                onCopy={handleCopy}
                onTurnAction={handleTurnAction}
              />
            ))}
            {typing && (
              <div className="typing-indicator" id="typing-indicator">
                <div className="message-avatar">{AI_AVATAR}</div>
                <div className="message-content">
                  <div className="typing-dots">
                    <span /><span /><span />
                  </div>
                  <span className="typing-label">Thinking…</span>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            className={`jump-pill${showJump ? ' show' : ''}`}
            id="jump-pill"
            title="Scroll to the latest message"
            onClick={jumpToLatest}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <polyline points="19 12 12 19 5 12" />
            </svg>
            Jump to latest
          </button>

          <div className="chat-input-container">
            {slashOpen && slashCommands.length > 0 && (
              <div className="slash-menu open" id="slash-menu">
                {slashCommands.map((command, index) => (
                  <div
                    key={command.cmd}
                    className={`slash-item${index === slashIndex ? ' selected' : ''}`}
                    onClick={() => runSlashCommand(command.cmd)}
                    onMouseEnter={() => setSlashIndex(index)}
                  >
                    <span className="cmd">{command.cmd}</span>
                    <span className="desc">{command.desc}</span>
                  </div>
                ))}
              </div>
            )}
            <div className={`chat-attachments${hasPending ? ' has-attachments' : ''}`} id="chat-attachments">
              {pendingImages.map((image, index) => (
                <span className="image-attach-chip" key={`img-${index}`}>
                  <img src={image.dataUrl} alt={image.name || 'image'} title={image.name} />
                  <button
                    type="button"
                    className="attachment-remove"
                    title="Remove image"
                    onClick={() => setPendingImages((prev) => prev.filter((_, i) => i !== index))}
                  >
                    ×
                  </button>
                </span>
              ))}
              {attachments.map((attachment, index) => {
                const ext = fileExt(attachment.filename || attachment.path)
                return (
                  <span className="attachment-chip" key={`file-${index}`} title={attachment.filename}>
                    <span className={`chip-ext ext-${ext.cls}`}>{ext.label}</span>
                    <span className="chip-name">{attachment.filename}</span>
                    {attachment.size ? <span className="chip-size">{formatSize(attachment.size)}</span> : null}
                    <button
                      type="button"
                      className="attachment-remove"
                      title="Remove"
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== index))}
                    >
                      ×
                    </button>
                  </span>
                )
              })}
            </div>
            {isStreamingAnswer && (
              <div className="composer-thinking" role="status" aria-live="polite">
                <span className="composer-thinking-label">Agent is thinking</span>
                <div className="typing-dots">
                  <span /><span /><span />
                </div>
              </div>
            )}
            <div className="chat-input">
              <div className="tool-buttons">
                <button className="tool-btn" title="Analyze an image" onClick={() => onOpenModal('vision')}>
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                    <circle cx="8.5" cy="8.5" r="1.5" />
                    <polyline points="21 15 16 10 5 21" />
                  </svg>
                </button>
                <button className="tool-btn" title="Summarize a document" onClick={() => onOpenModal('docs')}>
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <line x1="16" y1="13" x2="8" y2="13" />
                    <line x1="16" y1="17" x2="8" y2="17" />
                  </svg>
                </button>
                <button className="tool-btn" title="Text to speech / speech to text" onClick={() => onOpenModal('voice')}>
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                    <line x1="12" y1="19" x2="12" y2="23" />
                    <line x1="8" y1="23" x2="16" y2="23" />
                  </svg>
                </button>
                <button className="tool-btn" title="Generate an image" onClick={() => onOpenModal('imagegen')}>
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3l1.9 5.7L19.5 10l-5.6 1.3L12 17l-1.9-5.7L4.5 10l5.6-1.3z" />
                    <path d="M19 15l.9 2.6L22.5 18l-2.6.9L19 21.5l-.9-2.6L15.5 18l2.6-.9z" />
                  </svg>
                </button>
              </div>
              <textarea
                id="chat-input"
                ref={textareaRef}
                disabled={streaming}
                placeholder={streaming ? 'Generating response…' : 'Message your local model...'}
                rows={1}
                value={input}
                onChange={handleInputChange}
                onKeyDown={handleInputKeyDown}
                onPaste={handlePaste}
              />
              <button
                id="mic-btn"
                className={`mic-btn${recording ? ' recording' : ''}${transcribing ? ' transcribing' : ''}`}
                title="Dictate a voice message"
                onClick={toggleRecording}
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" y1="19" x2="12" y2="23" />
                  <line x1="8" y1="23" x2="16" y2="23" />
                </svg>
              </button>
              <button
                id="send-btn"
                className="send-btn"
                title={streaming ? 'Stop generating' : 'Send message'}
                onClick={() => (streaming ? stopGeneration() : void sendMessage())}
              >
                {streaming ? STOP_ICON : SEND_ICON}
              </button>
            </div>
            <p className="composer-hint">
              <kbd>Enter</kbd> to send · <kbd>Shift</kbd>+<kbd>↵</kbd> new line · type <kbd>/</kbd> for tools
            </p>
          </div>
        </div>
      </main>
    </>
  )
})

export default ChatView
