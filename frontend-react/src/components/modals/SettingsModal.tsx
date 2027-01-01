import { useState } from 'react'
import type { ToastKind } from '../../types'
import Modal from './Modal'

interface Props {
  onClose: () => void
  showToast: (message: string, kind?: ToastKind) => void
}

const SETTINGS_KEY = 'ai_studio_settings'

interface SettingsForm {
  provider: string
  base_url: string
  api_key: string
  temperature: number
}

const DEFAULTS: SettingsForm = {
  provider: 'omlx',
  base_url: '',
  api_key: '',
  temperature: 0.7,
}

function loadSettings(): SettingsForm {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) return DEFAULTS
    return { ...DEFAULTS, ...JSON.parse(raw) }
  } catch {
    return DEFAULTS
  }
}

export function SettingsModal({ onClose, showToast }: Props) {
  const [form, setForm] = useState<SettingsForm>(loadSettings)

  const save = () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(form))
    showToast('Settings saved', 'success')
    onClose()
  }

  const reset = () => {
    localStorage.removeItem(SETTINGS_KEY)
    setForm(DEFAULTS)
    showToast('Settings reset to defaults', 'info')
  }

  return (
    <Modal title="Settings" narrow onClose={onClose}>
      <div className="settings-group">
        <h3>Provider</h3>
        <select
          id="settings-provider"
          value={form.provider}
          onChange={(e) => setForm((f) => ({ ...f, provider: e.target.value }))}
        >
          <option value="lmstudio">LM Studio</option>
          <option value="ollama">Ollama</option>
          <option value="omlx">oMLX</option>
          <option value="custom">Custom (OpenAI Compatible)</option>
        </select>
      </div>
      <div className="settings-group">
        <h3>Base URL</h3>
        <input
          type="text"
          id="settings-base-url"
          placeholder="http://localhost:1234/v1"
          value={form.base_url}
          onChange={(e) => setForm((f) => ({ ...f, base_url: e.target.value }))}
        />
        <p className="hint">Local servers only (e.g., LM Studio, Ollama)</p>
      </div>
      <div className="settings-group">
        <h3>API Key (optional)</h3>
        <input
          type="password"
          id="settings-api-key"
          placeholder="Only for proxy servers"
          value={form.api_key}
          onChange={(e) => setForm((f) => ({ ...f, api_key: e.target.value }))}
        />
      </div>
      <div className="settings-group">
        <h3>Temperature</h3>
        <input
          type="range"
          id="settings-temperature"
          min="0"
          max="2"
          step="0.1"
          value={form.temperature}
          onChange={(e) => setForm((f) => ({ ...f, temperature: Number(e.target.value) }))}
        />
        <span id="temperature-value">{form.temperature}</span>
      </div>
      <div className="settings-group">
        <button className="primary-btn" id="save-settings" onClick={save}>Save Settings</button>
        <button className="secondary-btn" id="reset-settings" onClick={reset}>Reset to Default</button>
      </div>
    </Modal>
  )
}
