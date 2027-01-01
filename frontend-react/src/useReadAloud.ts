import { useCallback, useEffect, useRef, useState } from 'react'
import { api, stringifyError } from './api'
import { speechText } from './render'
import type { ChatMessage, ReadAloudStatus, TtsVoice } from './types'

interface Options {
  getMessages: () => ChatMessage[]
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void
}

/**
 * Sequential text-to-speech playback of assistant messages, mirroring the
 * legacy ReadAloud module: queue from a message index, pause/resume,
 * prev/next, stop, and optional auto-read of fresh responses.
 */
export function useReadAloud({ getMessages, onToast }: Options) {
  const [status, setStatus] = useState<ReadAloudStatus>('idle')
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const [pos, setPos] = useState(0)
  const [total, setTotal] = useState(0)
  const [voices, setVoices] = useState<TtsVoice[]>([])
  const [voice, setVoice] = useState<string>(() => localStorage.getItem('ra_voice') || '')
  const [speed, setSpeedState] = useState<number>(() => Number(localStorage.getItem('ra_speed') || '1') || 1)
  const [autoRead, setAutoReadState] = useState<boolean>(() => localStorage.getItem('ra_auto') === '1')
  const [gearOpen, setGearOpen] = useState(false)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const queueRef = useRef<number[]>([])
  const urlsRef = useRef<Map<number, string>>(new Map())
  const runIdRef = useRef(0)
  const pausedRef = useRef(false)
  const voiceRef = useRef(voice)
  const speedRef = useRef(speed)
  voiceRef.current = voice
  speedRef.current = speed

  useEffect(() => {
    api.listVoices()
      .then((data) => {
        setVoices(data.voices || [])
        setVoice((current) => current || data.default_voice || '')
      })
      .catch(() => undefined)
  }, [])

  const cleanupAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.src = ''
      audioRef.current = null
    }
  }, [])

  const stop = useCallback(() => {
    runIdRef.current += 1
    pausedRef.current = false
    cleanupAudio()
    queueRef.current = []
    setActiveIndex(null)
    setPos(0)
    setTotal(0)
    setStatus('idle')
    setGearOpen(false)
  }, [cleanupAudio])

  const setSpeed = useCallback((value: number) => {
    setSpeedState(value)
    localStorage.setItem('ra_speed', String(value))
  }, [])

  const changeVoice = useCallback((value: string) => {
    setVoice(value)
    localStorage.setItem('ra_voice', value)
  }, [])

  const setAutoRead = useCallback((value: boolean) => {
    setAutoReadState(value)
    localStorage.setItem('ra_auto', value ? '1' : '0')
  }, [])

  const playFrom = useCallback(async (index: number) => {
    const runId = ++runIdRef.current
    const messages = getMessages()
    const queue: number[] = []
    messages.forEach((message, i) => {
      if (message.role === 'assistant' && i >= index && message.content.trim()) queue.push(i)
    })
    if (!queue.length) return

    cleanupAudio()
    pausedRef.current = false
    queueRef.current = queue
    setActiveIndex(queue[0])
    setPos(0)
    setTotal(queue.length)

    for (let position = 0; position < queue.length; position++) {
      if (runIdRef.current !== runId) return
      setPos(position)
      const messageIndex = queue[position]
      setActiveIndex(messageIndex)
      setStatus('loading')
      try {
        let url = urlsRef.current.get(messageIndex)
        if (!url) {
          const blob = await api.speak(speechText(messages[messageIndex].content), voiceRef.current, speedRef.current)
          url = URL.createObjectURL(blob)
          urlsRef.current.set(messageIndex, url)
        }
        if (runIdRef.current !== runId) return
        const audio = new Audio(url)
        audioRef.current = audio
        setStatus('playing')
        await new Promise<void>((resolve, reject) => {
          audio.onended = () => resolve()
          audio.onerror = () => reject(new Error('Playback failed'))
          audio.play().catch(reject)
        })
        if (runIdRef.current !== runId) return
      } catch (error) {
        if (runIdRef.current !== runId) return
        onToast(`Read aloud: ${stringifyError(error)}`, 'error')
        stop()
        return
      }
    }
    if (runIdRef.current === runId) stop()
  }, [cleanupAudio, getMessages, onToast, stop])

  const readFrom = useCallback((index: number) => {
    void playFrom(index)
  }, [playFrom])

  const togglePause = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) {
      void audio.play()
      pausedRef.current = false
      setStatus('playing')
    } else {
      audio.pause()
      pausedRef.current = true
      setStatus('paused')
    }
  }, [])

  const step = useCallback((delta: number) => {
    const queue = queueRef.current
    if (!queue.length) return
    const nextPos = Math.min(queue.length - 1, Math.max(0, pos + delta))
    if (nextPos === pos) return
    // Restart playback from the chosen position; earlier clips are dropped.
    runIdRef.current += 1
    queueRef.current = queue.slice(nextPos)
    void playFrom(queue[nextPos])
  }, [playFrom, pos])

  useEffect(() => () => {
    runIdRef.current += 1
    urlsRef.current.forEach((url) => URL.revokeObjectURL(url))
    urlsRef.current.clear()
  }, [])

  return {
    status,
    activeIndex,
    pos,
    total,
    voices,
    voice,
    speed,
    autoRead,
    gearOpen,
    readFrom,
    stop,
    togglePause,
    step,
    setSpeed,
    changeVoice,
    setAutoRead,
    setGearOpen,
  }
}

export type ReadAloudController = ReturnType<typeof useReadAloud>
