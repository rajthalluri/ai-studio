import { useEffect, useRef, useState } from 'react'
import { api, stringifyError } from '../../api'
import type { ToastKind, TtsVoice } from '../../types'
import Modal from './Modal'

interface Props {
  onClose: () => void
  showToast: (message: string, kind?: ToastKind) => void
}

export function VoiceModal({ onClose, showToast }: Props) {
  const [tab, setTab] = useState<'tts' | 'stt'>('tts')
  const [voices, setVoices] = useState<TtsVoice[]>([])
  const [voice, setVoice] = useState('default')
  const [text, setText] = useState('')
  const [generating, setGenerating] = useState(false)
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [transcribing, setTranscribing] = useState(false)
  const [transcript, setTranscript] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const sttInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api.listVoices()
      .then((data) => {
        setVoices(data.voices || [])
        if (data.default_voice) setVoice(data.default_voice)
      })
      .catch(() => undefined)
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const generateSpeech = async () => {
    const trimmed = text.trim()
    if (!trimmed) {
      showToast('Please enter some text', 'error')
      return
    }
    setGenerating(true)
    try {
      const blob = await api.speak(trimmed, voice === 'default' ? '' : voice, 1.0)
      if (audioUrl) URL.revokeObjectURL(audioUrl)
      setAudioUrl(URL.createObjectURL(blob))
    } catch (error) {
      showToast(stringifyError(error), 'error')
    } finally {
      setGenerating(false)
    }
  }

  const transcribeFiles = async (files: FileList) => {
    setTranscribing(true)
    setTranscript(null)
    try {
      for (const file of Array.from(files)) {
        const data = await api.transcribe(file)
        if (data.status !== 'success' || data.error) {
          throw new Error(data.error || 'Transcription failed')
        }
        setTranscript((prev) => [prev, data.result || ''].filter(Boolean).join('\n\n'))
      }
    } catch (error) {
      showToast(stringifyError(error), 'error')
    } finally {
      setTranscribing(false)
    }
  }

  return (
    <Modal title="Voice" onClose={onClose}>
      <div className="voice-tabs">
        <button className={`tab-btn${tab === 'tts' ? ' active' : ''}`} onClick={() => setTab('tts')}>
          Text to Speech
        </button>
        <button className={`tab-btn${tab === 'stt' ? ' active' : ''}`} onClick={() => setTab('stt')}>
          Speech to Text
        </button>
      </div>
      {tab === 'tts' ? (
        <div className="voice-panel active" id="tts-panel">
          <div className="input-group">
            <label>Text to speak</label>
            <textarea
              id="tts-text"
              placeholder="Enter text to convert to speech..."
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <div className="input-group">
            <label>Voice</label>
            <select id="tts-voice" value={voice} onChange={(e) => setVoice(e.target.value)}>
              <option value="default">Default</option>
              {voices.map((v) => (
                <option key={v.id} value={v.id}>{v.name} ({v.id})</option>
              ))}
            </select>
          </div>
          <button className="primary-btn" id="tts-btn" disabled={generating} onClick={() => void generateSpeech()}>
            {generating ? 'Generating...' : 'Generate Speech'}
          </button>
          <div className="result-area" id="tts-result">
            {audioUrl && <audio controls src={audioUrl} autoPlay />}
          </div>
        </div>
      ) : (
        <div className={`voice-panel${tab === 'stt' ? ' active' : ''}`} id="stt-panel">
          <div
            className={`upload-area${dragOver ? ' drag-over' : ''}`}
            id="stt-upload"
            onClick={() => sttInputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(false)
              if (e.dataTransfer.files.length) void transcribeFiles(e.dataTransfer.files)
            }}
          >
            <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="23" />
              <line x1="8" y1="23" x2="16" y2="23" />
            </svg>
            <p>Drop audio files here or click to upload</p>
            <input
              ref={sttInputRef}
              type="file"
              multiple
              accept=".mp3,.wav,.m4a,.ogg"
              hidden
              onChange={(e) => {
                if (e.target.files?.length) void transcribeFiles(e.target.files)
                e.target.value = ''
              }}
            />
          </div>
          <div className="result-area" id="stt-result">
            {transcribing && <p className="status-text">Transcribing...</p>}
            {transcript !== null && !transcribing && (
              <div className="result-card">
                <h3>Transcript</h3>
                <p>{transcript}</p>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}
