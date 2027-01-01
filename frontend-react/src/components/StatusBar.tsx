import { useEffect, useState } from 'react'

interface Props {
  active: boolean
  providerLabel: string
  model: string
  chars: number
  startedAt: number | null
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export default function StatusBar({ active, providerLabel, model, chars, startedAt }: Props) {
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [active])

  if (!active || !startedAt) return null

  const elapsedSec = (now - startedAt) / 1000
  const tps = elapsedSec > 0.5 ? chars / 4 / elapsedSec : 0

  return (
    <div className="status-strip active" id="status-strip">
      <span className="status-dot" />
      <span id="status-model">{`${providerLabel} · ${model || 'Default model'}`}</span>
      <span className="status-sep">·</span>
      <span id="status-tps">{`${tps.toFixed(1)} tok/s`}</span>
      <span className="status-sep">·</span>
      <span id="status-elapsed">{formatElapsed(now - startedAt)}</span>
    </div>
  )
}
