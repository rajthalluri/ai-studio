import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProviderHealth } from './types'

export const PROVIDER_LABELS: Record<string, string> = {
  codex: 'Codex Agent',
  omlx: 'oMLX',
  lmstudio: 'LM Studio',
  ollama: 'Ollama',
}

export type HealthMap = Record<string, ProviderHealth>

/**
 * Poll each provider's /api/models endpoint to derive an online/empty/offline
 * health status, mirroring the legacy ModelPill behavior.
 */
export function useProviderHealth(providerIds: string[]) {
  const [health, setHealth] = useState<HealthMap>({})
  const [checking, setChecking] = useState<string | null>(null)
  const inFlight = useRef<Set<string>>(new Set())

  const checkProvider = useCallback(async (id: string) => {
    if (inFlight.current.has(id)) return
    inFlight.current.add(id)
    setChecking(id)
    const started = performance.now()
    let status: ProviderHealth['status'] = 'offline'
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 8000)
      const response = await fetch(`/api/models/${encodeURIComponent(id)}`, { signal: controller.signal })
      clearTimeout(timer)
      if (response.ok) {
        const data = await response.json()
        status = (data.models || []).length > 0 ? 'online' : 'empty'
      }
    } catch {
      status = 'offline'
    }
    setHealth((prev) => ({
      ...prev,
      [id]: { status, latencyMs: Math.round(performance.now() - started) },
    }))
    inFlight.current.delete(id)
    setChecking((current) => (current === id ? null : current))
  }, [])

  const checkAll = useCallback(() => {
    providerIds.forEach((id) => void checkProvider(id))
  }, [providerIds, checkProvider])

  useEffect(() => {
    checkAll()
    const timer = window.setInterval(checkAll, 60000)
    return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerIds.join(',')])

  return { health, checking, checkProvider, checkAll }
}

export function dotClassFor(health: ProviderHealth | undefined, isChecking: boolean): string {
  if (isChecking || !health) return 'checking'
  if (health.status === 'online') return 'online'
  if (health.status === 'empty') return 'empty'
  return 'offline'
}
