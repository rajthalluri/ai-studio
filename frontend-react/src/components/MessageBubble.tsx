import { useEffect, useMemo, useRef, useState } from 'react'
import { enhanceRendered, handleRenderClick, renderMarkdown } from '../render'
import { fileExt, formatSize } from '../audio'
import type { Attachment, ChatMessage, PendingImage } from '../types'
import type { ReadAloudController } from '../useReadAloud'

const AI_AVATAR_SVG = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 8V4H8" />
    <rect width="16" height="12" x="4" y="8" rx="2" />
    <path d="M2 14h2" />
    <path d="M20 14h2" />
    <path d="M15 13v2" />
    <path d="M9 13v2" />
  </svg>
)

const USER_AVATAR_SVG = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </svg>
)

interface Props {
  message: ChatMessage
  index: number
  isStreaming: boolean
  showTurnActions: boolean
  readAloud: ReadAloudController
  onCopy: (index: number) => void
  onTurnAction: (action: 'regenerate' | 'edit-last' | 'branch') => void
}

function AttachmentChip({ attachment }: { attachment: Attachment }) {
  const name = attachment.filename || attachment.path || 'attachment'
  const ext = fileExt(name)
  return (
    <span className="attachment-chip" title={name}>
      <span className={`chip-ext ext-${ext.cls}`}>{ext.label}</span>
      <span className="chip-name">{name}</span>
      {attachment.size ? <span className="chip-size">{formatSize(attachment.size)}</span> : null}
    </span>
  )
}

function MarkdownContent({ content, streaming }: { content: string; streaming: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [liveContent, setLiveContent] = useState(content)

  // While streaming, render markdown from a throttled snapshot so long
  // responses stay smooth; on completion, render the final content at once.
  useEffect(() => {
    if (!streaming) {
      setLiveContent(content)
      return
    }
    const timer = window.setTimeout(() => setLiveContent(content), 120)
    return () => window.clearTimeout(timer)
  }, [content, streaming])

  const html = useMemo(
    () => renderMarkdown(streaming ? liveContent : content),
    [streaming, liveContent, content],
  )

  useEffect(() => {
    if (!ref.current) return
    ref.current.innerHTML = html
    enhanceRendered(ref.current, { allowDiagrams: !streaming })
  }, [html, streaming])

  return (
    <div
      className="message-content md-body"
      ref={ref}
      onClick={(event) => {
        if (handleRenderClick(event.nativeEvent)) event.stopPropagation()
      }}
    />
  )
}

export default function MessageBubble({
  message, index, isStreaming, showTurnActions, readAloud, onCopy, onTurnAction,
}: Props) {
  const [gearPos, setGearPos] = useState<{ top: number; left: number } | null>(null)

  if (message.role === 'user') {
    const images: PendingImage[] = message.images || []
    const attachments: Attachment[] = message.attachments || []
    return (
      <div className="message user" data-msg-index={index}>
        <div className="message-avatar">{USER_AVATAR_SVG}</div>
        <div className="message-content">
          {images.length > 0 && (
            <div className="message-images">
              {images.map((image, i) => (
                <img key={i} className="message-image" src={image.dataUrl} alt={image.name || 'image'} />
              ))}
            </div>
          )}
          <p>{message.content}</p>
          {attachments.length > 0 && (
            <div className="message-attachments">
              {attachments.map((attachment, i) => (
                <AttachmentChip key={i} attachment={attachment} />
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  const isPlaying = readAloud.activeIndex === index && readAloud.status !== 'idle'
  const paused = readAloud.status !== 'playing'

  return (
    <div className="message assistant" data-msg-index={index}>
      <div className="message-avatar">{AI_AVATAR_SVG}</div>
      <MarkdownContent content={message.content} streaming={isStreaming} />
      {isPlaying ? (
        <div className="msg-actions">
          <div className="mini-player">
            <button type="button" className="mp-btn" onClick={readAloud.togglePause} title={paused ? 'Play / resume' : 'Pause'}>
              {paused ? (
                <svg viewBox="0 0 24 24" fill="currentColor" width="14" height="14">
                  <polygon points="6 4 20 12 6 20 6 4" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="currentColor" width="14" height="14">
                  <rect x="6" y="4" width="4" height="16" rx="1" />
                  <rect x="14" y="4" width="4" height="16" rx="1" />
                </svg>
              )}
            </button>
            <span className="mp-label">
              {readAloud.status === 'loading'
                ? 'Generating speech…'
                : readAloud.status === 'paused' ? 'Paused' : 'Speaking'}
              {readAloud.total > 1 ? ` · ${readAloud.pos + 1} of ${readAloud.total}` : ''}
            </span>
            <button type="button" className="mp-btn mp-ghost" onClick={() => readAloud.step(-1)} title="Previous response">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="14" height="14">
                <polygon points="19 20 9 12 19 4 19 20" fill="currentColor" stroke="none" />
                <line x1="5" y1="19" x2="5" y2="5" />
              </svg>
            </button>
            <button type="button" className="mp-btn mp-ghost" onClick={() => readAloud.step(1)} title="Next response">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="14" height="14">
                <polygon points="5 4 15 12 5 20 5 4" fill="currentColor" stroke="none" />
                <line x1="19" y1="5" x2="19" y2="19" />
              </svg>
            </button>
            <button
              type="button"
              className="mp-gear"
              title="Voice and speed settings"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                setGearPos({ top: rect.bottom + 6, left: Math.min(rect.left, window.innerWidth - 256) })
                readAloud.setGearOpen(!readAloud.gearOpen)
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="14" height="14">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
            <button type="button" className="mp-btn mp-stop" onClick={readAloud.stop} title="Stop reading">
              <svg viewBox="0 0 24 24" fill="currentColor" width="14" height="14">
                <rect x="6" y="6" width="12" height="12" rx="2" />
              </svg>
            </button>
          </div>
          {readAloud.gearOpen && gearPos && (
            <div className="ra-settings-pop open" style={{ top: gearPos.top, left: gearPos.left }}>
              <label className="ra-field">
                <span>Voice</span>
                <select value={readAloud.voice} onChange={(e) => readAloud.changeVoice(e.target.value)}>
                  {readAloud.voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.id})
                    </option>
                  ))}
                  {!readAloud.voices.length && <option value="">Default</option>}
                </select>
              </label>
              <label className="ra-field">
                <span>Speed</span>
                <select
                  value={String(readAloud.speed)}
                  onChange={(e) => readAloud.setSpeed(Number(e.target.value))}
                >
                  {['0.5', '0.75', '1', '1.25', '1.5', '1.75', '2'].map((value) => (
                    <option key={value} value={value}>{value}×</option>
                  ))}
                </select>
              </label>
              <label className="ra-field ra-check">
                <input
                  type="checkbox"
                  checked={readAloud.autoRead}
                  onChange={(e) => readAloud.setAutoRead(e.target.checked)}
                />
                <span>Auto-read new responses</span>
              </label>
            </div>
          )}
        </div>
      ) : (
        <div className="msg-actions">
          {showTurnActions && !isStreaming && (
            <>
              <button type="button" className="msg-action-btn" onClick={() => onTurnAction('regenerate')} title="Regenerate this response">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="23 4 23 10 17 10" />
                  <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                </svg>
                Regenerate
              </button>
              <button type="button" className="msg-action-btn" onClick={() => onTurnAction('edit-last')} title="Edit your last message and resend">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                </svg>
                Edit &amp; resend
              </button>
              <button type="button" className="msg-action-btn" onClick={() => onTurnAction('branch')} title="Fork this conversation into a new session">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="6" y1="3" x2="6" y2="15" />
                  <circle cx="18" cy="6" r="3" />
                  <circle cx="6" cy="18" r="3" />
                  <path d="M18 9a9 9 0 0 1-9 9" />
                </svg>
                Branch
              </button>
            </>
          )}
          <button type="button" className="msg-action-btn" onClick={() => onCopy(index)} title="Copy this response">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="9" y="9" width="12" height="12" rx="2" />
              <path d="M5 15V5a2 2 0 0 1 2-2h10" />
            </svg>
            Copy
          </button>
          <button type="button" className="msg-action-btn" onClick={() => readAloud.readFrom(index)} title="Read this response aloud">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
            </svg>
            Read aloud
          </button>
        </div>
      )}
    </div>
  )
}
