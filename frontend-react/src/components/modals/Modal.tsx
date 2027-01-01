import { useEffect, type ReactNode } from 'react'

interface Props {
  title: string
  narrow?: boolean
  onClose: () => void
  children: ReactNode
}

export default function Modal({ title, narrow, onClose, children }: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="modal active"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className={`modal-content${narrow ? ' modal-narrow' : ''}`}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button className="icon-btn" title="Close" onClick={onClose}>
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  )
}
