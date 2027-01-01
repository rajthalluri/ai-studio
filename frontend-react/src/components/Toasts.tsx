import type { Toast } from '../types'

export default function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div id="toast-container" className="toast-container">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.kind}`}>
          {toast.message}
        </div>
      ))}
    </div>
  )
}
