import { useEffect, useMemo, useRef, useState } from 'react'
import type { ModelInfo } from '../types'
import { PROVIDER_LABELS, dotClassFor, type HealthMap } from '../useProviderHealth'

export interface ProviderOption {
  id: string
  name: string
}

interface Props {
  providers: ProviderOption[]
  health: HealthMap
  checking: string | null
  onPopoverOpen: () => void
  provider: string
  onProviderChange: (id: string) => void
  models: ModelInfo[]
  model: string
  onModelChange: (id: string) => void
  dark: boolean
  onToggleTheme: () => void
  onToggleSessions: () => void
  onOpenSettings: () => void
}

export default function Topbar({
  providers, health, checking, onPopoverOpen, provider, onProviderChange,
  models, model, onModelChange, dark, onToggleTheme, onToggleSessions, onOpenSettings,
}: Props) {
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const wrapRef = useRef<HTMLDivElement>(null)

  const providerName = PROVIDER_LABELS[provider] || providers.find((p) => p.id === provider)?.name || provider || 'Local'
  const dotClass = dotClassFor(health[provider], checking === provider)

  const filteredModels = useMemo(() => {
    const term = filter.trim().toLowerCase()
    if (!term) return models
    return models.filter((m) => m.id.toLowerCase().includes(term))
  }, [models, filter])

  useEffect(() => {
    if (!popoverOpen) return
    const onDocClick = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setPopoverOpen(false)
      }
    }
    document.addEventListener('click', onDocClick)
    return () => document.removeEventListener('click', onDocClick)
  }, [popoverOpen])

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <button className="icon-btn" onClick={onToggleSessions} title="Sessions (toggle panel)" aria-label="Toggle sessions panel">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12h18M3 6h18M3 18h12" />
          </svg>
        </button>
        <div className="logo">
          <span>AI <em>Studio</em></span>
        </div>
        <div className="topbar-controls">
          <div className="pill-wrap" ref={wrapRef}>
            <button
              type="button"
              className="model-pill"
              aria-haspopup="true"
              aria-expanded={popoverOpen}
              title="Provider and model"
              onClick={() => {
                const next = !popoverOpen
                setPopoverOpen(next)
                if (next) onPopoverOpen()
              }}
            >
              <span className={`dot ${dotClass}`} />
              <span className="pill-provider-name">{providerName}</span>
              <span className="pill-sep">·</span>
              <span className="pill-model-name">{model || 'Default'}</span>
              <svg className="pill-chevron" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
            {popoverOpen && (
              <div className="model-popover open" role="menu">
                <div className="mp-label">Providers</div>
                <div id="pill-providers">
                  {providers.map((p) => {
                    const h = health[p.id]
                    const latency = h && h.status !== 'offline' ? (
                      <span className="mp-latency">{h.latencyMs}ms</span>
                    ) : null
                    const title = !h ? 'Checking…' : h.status === 'offline' ? 'Unreachable' : h.status === 'empty' ? 'No models' : 'Connected'
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`mp-provider ${p.id === provider ? 'current' : ''}`}
                        title={title}
                        onClick={() => {
                          onProviderChange(p.id)
                          setFilter('')
                          setPopoverOpen(false)
                        }}
                      >
                        <span className={`dot ${dotClassFor(h, checking === p.id)}`} />
                        <span className="mp-provider-name">{PROVIDER_LABELS[p.id] || p.name}</span>
                        {latency}
                      </button>
                    )
                  })}
                </div>
                <div className="mp-label">Models</div>
                <input
                  type="text"
                  className="mp-filter"
                  placeholder="Filter models…"
                  autoComplete="off"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
                <div className="mp-models" id="pill-models">
                  {filteredModels.length === 0 && (
                    <div className="mp-empty">No models loaded for this provider.</div>
                  )}
                  {filteredModels.map((m) => {
                    const label = m.owned_by ? `${m.id} (${m.owned_by})` : m.id
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className={`mp-model ${m.id === model ? 'current' : ''}`}
                        onClick={() => {
                          onModelChange(m.id)
                          setPopoverOpen(false)
                        }}
                      >
                        <span className="mp-model-name">{label}</span>
                        {m.id === model && <span className="mp-check">✓</span>}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
          <button className="icon-btn" onClick={onToggleTheme} title="Toggle dark mode" aria-label="Toggle dark mode">
            {dark ? (
              <svg className="theme-icon-sun" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
              </svg>
            ) : (
              <svg className="theme-icon-moon" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            )}
          </button>
          <button className="icon-btn" onClick={onOpenSettings} title="Settings">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </div>
    </header>
  )
}
