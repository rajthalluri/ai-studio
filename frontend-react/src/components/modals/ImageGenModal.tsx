import { useEffect, useState } from 'react'
import { api, stringifyError } from '../../api'
import type { ToastKind } from '../../types'
import Modal from './Modal'

interface Props {
  onClose: () => void
  showToast: (message: string, kind?: ToastKind) => void
}

interface HistoryItem {
  prompt: string
  data: string
}

const HISTORY_KEY = 'imagegen_history'
const MAX_HISTORY = 12

function loadHistory(): HistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function ImageGenModal({ onClose, showToast }: Props) {
  const [prompt, setPrompt] = useState('')
  const [generating, setGenerating] = useState(false)
  const [resultImage, setResultImage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [history, setHistory] = useState<HistoryItem[]>(loadHistory)

  useEffect(() => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history))
  }, [history])

  const generateImage = async () => {
    const trimmed = prompt.trim()
    if (!trimmed) {
      showToast('Please enter a prompt', 'error')
      return
    }
    setGenerating(true)
    setError(null)
    setResultImage(null)
    try {
      const data = await api.imageGenerate(trimmed)
      if (data.status === 'ready' && data.image) {
        setResultImage(data.image)
        setHistory((prev) => [{ prompt: trimmed, data: data.image! }, ...prev].slice(0, MAX_HISTORY))
      } else {
        throw new Error(data.error || 'Generation failed')
      }
    } catch (err) {
      setError(stringifyError(err))
    } finally {
      setGenerating(false)
    }
  }

  const download = () => {
    if (!resultImage) return
    const link = document.createElement('a')
    link.href = `data:image/png;base64,${resultImage}`
    link.download = 'generated.png'
    link.click()
  }

  return (
    <Modal title="Image Generation" onClose={onClose}>
      <div className="input-group">
        <label>Prompt</label>
        <textarea
          id="imagegen-prompt"
          placeholder="A calm abstract painting with blue waves and a golden sun..."
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
      </div>
      <button className="primary-btn" id="imagegen-btn" disabled={generating} onClick={() => void generateImage()}>
        {generating ? 'Generating...' : 'Generate Image'}
      </button>
      <div className="image-gen-result" id="imagegen-result">
        {generating && (
          <div className="progress-container">
            <div className="progress-bar"><div className="progress-fill" /></div>
            <p className="status-text">Generating image...</p>
          </div>
        )}
        {error && (
          <div className="result-card error">
            <h3>Generation failed</h3>
            <p>{error}</p>
          </div>
        )}
        {resultImage && (
          <div className="result-card">
            <h3>Generated Image</h3>
            <img src={`data:image/png;base64,${resultImage}`} alt="Generated" />
            <button className="download-btn" onClick={download}>Download</button>
          </div>
        )}
      </div>
      <div className="imagegen-history">
        <div className="history-header">
          <h3>History</h3>
          <button
            className="icon-btn"
            id="clear-history"
            title="Clear history"
            onClick={() => setHistory([])}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            </svg>
          </button>
        </div>
        <div className="history-items" id="imagegen-history-items">
          {history.length === 0 && (
            <div className="empty-history"><p>No generated images yet</p></div>
          )}
          {history.map((item, index) => (
            <div
              className="history-item"
              key={index}
              onClick={() => {
                setPrompt(item.prompt)
                setResultImage(item.data)
                setError(null)
              }}
            >
              <img src={`data:image/png;base64,${item.data}`} alt="History" />
              <span className="history-prompt">{item.prompt}</span>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  )
}
