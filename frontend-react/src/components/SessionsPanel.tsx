import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, stringifyError } from '../api'
import type { Session, ToastKind } from '../types'

interface Props {
  activeSessionId: string | null
  refreshToken: number
  onOpenSession: (sessionId: string) => void
  onOpenFork: (sessionId: string) => void
  onDeleted: (sessionId: string) => void
  onRenamed: (sessionId: string, title: string) => void
  showToast: (message: string, kind?: ToastKind) => void
  onNewChat: () => void
  onTogglePanel: () => void
  mobileOpen: boolean
  onCloseMobile: () => void
}

function relativeTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const then = new Date(iso).getTime()
  if (isNaN(then)) return ''
  const seconds = Math.max(0, Math.floor((Date.now() - then) / 1000))
  if (seconds < 60) return 'now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d`
  const weeks = Math.floor(days / 7)
  if (weeks < 5) return `${weeks}w`
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

interface MenuPosition {
  top: number
  right: number
}

export default function SessionsPanel({
  activeSessionId, refreshToken, onOpenSession, onOpenFork, onDeleted, onRenamed, showToast,
  onNewChat, onTogglePanel, mobileOpen, onCloseMobile,
}: Props) {
  const [sessions, setSessions] = useState<Session[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    try {
      const data = await api.listSessions()
      setSessions(data)
      setError(null)
    } catch (err) {
      setError(stringifyError(err))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load, refreshToken])

  // Close the row menu on any outside click or scroll.
  useEffect(() => {
    if (!menuFor) return
    const close = () => setMenuFor(null)
    document.addEventListener('click', close)
    document.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('click', close)
      document.removeEventListener('scroll', close, true)
    }
  }, [menuFor])

  const groups = useMemo(() => {
    if (!sessions) return []
    const q = query.trim().toLowerCase()
    const matching = q
      ? sessions.filter((s) => (s.title || 'New session').toLowerCase().includes(q))
      : sessions
    const pinned = matching.filter((s) => s.pinned)
    const rest = matching.filter((s) => !s.pinned)
    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000
    const weekAgo = startOfToday - 6 * 24 * 60 * 60 * 1000
    const buckets: [string, Session[]][] = [['Today', []], ['Yesterday', []], ['This Week', []], ['Older', []]]
    rest.forEach((session) => {
      const ts = new Date(session.updated_at || session.created_at || 0).getTime()
      if (ts >= startOfToday) buckets[0][1].push(session)
      else if (ts >= startOfYesterday) buckets[1][1].push(session)
      else if (ts >= weekAgo) buckets[2][1].push(session)
      else buckets[3][1].push(session)
    })
    const result: { label: string | null; items: Session[] }[] = []
    if (pinned.length) result.push({ label: 'Pinned', items: pinned })
    buckets.forEach(([label, items]) => {
      if (items.length) result.push({ label, items })
    })
    return result
  }, [sessions, query])

  const toggleMenu = (event: React.MouseEvent, session: Session) => {
    event.stopPropagation()
    if (menuFor === session.id) {
      setMenuFor(null)
      return
    }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    setMenuPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right })
    setMenuFor(session.id)
  }

  const act = async (fn: () => Promise<void>) => {
    setMenuFor(null)
    try {
      await fn()
    } catch (err) {
      showToast(stringifyError(err), 'error')
    }
  }

  const handleRename = (session: Session) => {
    const newTitle = window.prompt('Rename session:', session.title || '')
    if (newTitle === null) return
    const title = newTitle.trim()
    if (!title) return
    void act(async () => {
      await api.renameSession(session.id, title)
      await load()
      onRenamed(session.id, title)
    })
  }

  const handleDelete = (session: Session) => {
    if (!window.confirm(`Delete "${session.title || 'New session'}"? This cannot be undone.`)) return
    void act(async () => {
      await api.deleteSession(session.id)
      if (activeSessionId === session.id) onDeleted(session.id)
      await load()
    })
  }

  return (
    <>
      <aside className={`sessions-panel${mobileOpen ? ' open' : ''}`} id="sessions-panel">
        <div className="sessions-header">
          <span className="sessions-title">Sessions</span>
          <button className="icon-btn" onClick={onTogglePanel} title="Collapse panel" data-collapse-sessions>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="11 17 6 12 11 7" />
              <path d="M18 7v10" />
            </svg>
          </button>
        </div>
        <button className="primary-btn new-chat-btn" onClick={onNewChat}>
          + New chat
        </button>
        <div className="sessions-search-wrap">
          <input
            type="text"
            id="sessions-search"
            placeholder="Search sessions…"
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="sessions-list" id="sessions-list" ref={listRef}>
          {sessions === null && !error && <div className="sessions-empty">Loading…</div>}
          {error && <div className="sessions-empty">{error}</div>}
          {sessions !== null && sessions.length === 0 && (
            <div className="sessions-empty">No sessions yet. Start a chat to create one!</div>
          )}
          {groups.map((group) => (
            <div key={group.label || 'group'}>
              {group.label && <div className="sessions-section-label">{group.label}</div>}
              {group.items.map((session) => {
                const count = session.message_count || 0
                const isActive = session.id === activeSessionId
                return (
                  <div
                    key={session.id}
                    className={`session-item${session.pinned ? ' pinned' : ''}${isActive ? ' active' : ''}`}
                    data-session-id={session.id}
                    title={[session.provider || '?', session.model || 'default', `${count} message${count === 1 ? '' : 's'}`].join(' · ')}
                    onClick={() => onOpenSession(session.id)}
                  >
                    <div className="session-item-title">{session.title || 'New session'}</div>
                    <span className="session-item-time">{relativeTime(session.updated_at || session.created_at)}</span>
                    <button
                      className="session-more-btn"
                      title="Session options"
                      aria-haspopup="true"
                      onClick={(e) => toggleMenu(e, session)}
                    >
                      ⋯
                    </button>
                    {menuFor === session.id && menuPos && (
                      <div
                        className="session-menu open"
                        role="menu"
                        style={{ top: menuPos.top, right: menuPos.right }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          className="session-menu-item session-pin"
                          role="menuitem"
                          onClick={() => void act(async () => {
                            await api.pinSession(session.id, !session.pinned)
                            await load()
                          })}
                        >
                          {session.pinned ? '📌 Unpin' : '📌 Pin to top'}
                        </button>
                        <button
                          className="session-menu-item session-fork"
                          role="menuitem"
                          onClick={() => void act(async () => {
                            await onOpenFork(session.id)
                            await load()
                          })}
                        >
                          ⑂ Fork session
                        </button>
                        <button
                          className="session-menu-item session-rename"
                          role="menuitem"
                          onClick={() => handleRename(session)}
                        >
                          ✎ Rename
                        </button>
                        <button
                          className="session-menu-item session-delete"
                          role="menuitem"
                          onClick={() => handleDelete(session)}
                        >
                          🗑 Delete
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </aside>
      <div
        className={`sessions-backdrop${mobileOpen ? ' open' : ''}`}
        id="sessions-backdrop"
        onClick={onCloseMobile}
      />
    </>
  )
}
