import { useRef, useState } from 'react'
import { api, stringifyError } from '../../api'
import { fileToDataUrl } from '../../audio'
import { renderMarkdown } from '../../render'
import type { ToastKind } from '../../types'
import Modal from './Modal'

interface Props {
  provider: string
  model: string
  onClose: () => void
  showToast: (message: string, kind?: ToastKind) => void
}

export function VisionModal({ provider, model, onClose, showToast }: Props) {
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null)
  const [fileName, setFileName] = useState('')
  const [prompt, setPrompt] = useState('')
  const [analyzing, setAnalyzing] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const handleFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      showToast('Please upload an image file', 'error')
      return
    }
    setResult(null)
    setImageDataUrl(await fileToDataUrl(file))
    setFileName(file.name)
  }

  const analyze = async () => {
    if (!imageDataUrl) return
    setAnalyzing(true)
    setResult(null)
    try {
      const base64 = imageDataUrl.split(',')[1]
      const data = await api.visionAnalyze({
        image: base64,
        prompt: prompt.trim() || 'Describe this image.',
        provider,
        model,
      })
      setResult(data.result || '')
    } catch (error) {
      showToast(stringifyError(error), 'error')
      setResult(`**Error:** ${stringifyError(error)}`)
    } finally {
      setAnalyzing(false)
    }
  }

  return (
    <Modal title="Vision" onClose={onClose}>
      <div
        className={`upload-area${dragOver ? ' drag-over' : ''}`}
        id="vision-upload"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragOver(false)
          if (e.dataTransfer.files.length) void handleFile(e.dataTransfer.files[0])
        }}
      >
        {imageDataUrl ? (
          <div className="image-preview">
            <img src={imageDataUrl} alt="Preview" />
            <p>{fileName}</p>
            <button
              className="remove-btn"
              onClick={(e) => {
                e.stopPropagation()
                setImageDataUrl(null)
                setFileName('')
                setResult(null)
              }}
            >
              Remove
            </button>
          </div>
        ) : (
          <>
            <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <polyline points="21 15 16 10 5 21" />
            </svg>
            <p>Drop an image here or click to upload</p>
          </>
        )}
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/*"
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void handleFile(e.target.files[0])
            e.target.value = ''
          }}
        />
      </div>
      {imageDataUrl && (
        <div className="vision-analyze-controls">
          <textarea
            rows={2}
            placeholder="What should the model look for? (optional)"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <button className="primary-btn" disabled={analyzing} onClick={() => void analyze()}>
            {analyzing ? 'Analyzing...' : 'Analyze image'}
          </button>
        </div>
      )}
      {(analyzing || result !== null) && (
        <div className="results-panel" id="vision-results">
          {analyzing && result === null && (
            <div className="result-card"><p>Analyzing image…</p></div>
          )}
          {result !== null && (
            <div className="result-card">
              <div
                className="md-body"
                dangerouslySetInnerHTML={{ __html: renderMarkdown(result) }}
              />
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
