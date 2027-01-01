import { useRef, useState } from 'react'
import { api, stringifyError } from '../../api'
import { formatSize } from '../../audio'
import type { ToastKind } from '../../types'
import Modal from './Modal'

interface Props {
  onClose: () => void
  showToast: (message: string, kind?: ToastKind) => void
  onAttach: (file: { path: string; filename?: string; size?: number }) => void
}

interface DocResult {
  filename: string
  size: number
  text: string
  path?: string
}

const ALLOWED_EXTENSIONS = ['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.csv', '.txt', '.md']

export function DocsModal({ onClose, showToast, onAttach }: Props) {
  const [results, setResults] = useState<DocResult[]>([])
  const [uploading, setUploading] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const handleFiles = async (files: FileList) => {
    for (const file of Array.from(files)) {
      const extension = '.' + (file.name.split('.').pop() || '').toLowerCase()
      if (!ALLOWED_EXTENSIONS.includes(extension)) {
        showToast(`Unsupported file type: ${extension}`, 'error')
        continue
      }
      setUploading(file.name)
      try {
        const data = await api.uploadDocument(file)
        setResults((prev) => [...prev, {
          filename: data.filename || file.name,
          size: data.size || file.size,
          text: data.text || 'No text extracted',
          path: data.path,
        }])
      } catch (error) {
        showToast(`Upload failed: ${stringifyError(error)}`, 'error')
      } finally {
        setUploading(null)
      }
    }
  }

  return (
    <Modal title="Documents" onClose={onClose}>
      <div
        className={`upload-area${dragOver ? ' drag-over' : ''}`}
        id="docs-upload"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragOver(false)
          if (e.dataTransfer.files.length) void handleFiles(e.dataTransfer.files)
        }}
      >
        <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
        </svg>
        <p>Drop documents here or click to upload</p>
        <p className="hint">PDF, DOC, PPT, XLS, CSV, TXT, MD</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.md"
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void handleFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
      {uploading && (
        <div className="upload-progress">
          <div className="upload-info">
            <div className="file-details">
              <span className="file-name">{uploading}</span>
            </div>
          </div>
          <div className="progress-bar"><div className="progress-fill" /></div>
          <p className="status-text">Uploading...</p>
        </div>
      )}
      <div className="results-panel" id="docs-results">
        {results.map((doc, index) => (
          <div className="result-card" key={index}>
            <div className="result-header">
              <svg className="result-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
              <h3>{doc.filename}</h3>
              <span className="result-type">{formatSize(doc.size)}</span>
            </div>
            {doc.path && (
              <div className="result-actions">
                <button
                  type="button"
                  className="attach-to-chat-btn"
                  onClick={() => onAttach({ path: doc.path!, filename: doc.filename, size: doc.size })}
                >
                  📎 Attach to chat
                </button>
              </div>
            )}
            <div className="result-content">
              <h4>Extracted text</h4>
              <p>{doc.text}</p>
            </div>
          </div>
        ))}
      </div>
    </Modal>
  )
}
