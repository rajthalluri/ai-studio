/**
 * Audio capture helpers for voice dictation: raw PCM collection,
 * resampling to 16 kHz, and 16-bit PCM WAV encoding (Whisper-ready).
 * Mirrors the helpers in the legacy chat.js.
 */

export function resample(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return samples
  const ratio = fromRate / toRate
  const outLength = Math.floor(samples.length / ratio)
  const out = new Float32Array(outLength)
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio
    const idx = Math.floor(pos)
    const frac = pos - idx
    const a = samples[idx]
    const b = samples[Math.min(idx + 1, samples.length - 1)]
    out[i] = a + (b - a) * frac
  }
  return out
}

export function concatPcm(chunks: Float32Array[], totalLength: number): Float32Array {
  const out = new Float32Array(totalLength)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

export function buildWav(samples: Float32Array, sampleRate: number): Blob {
  if (!sampleRate || sampleRate <= 0) sampleRate = 16000
  const dataSize = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)
  const writeString = (offsetPos: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offsetPos + i, str.charCodeAt(i))
  }
  writeString(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeString(8, 'WAVE')
  writeString(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeString(36, 'data')
  view.setUint32(40, dataSize, true)
  let offset = 44
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    offset += 2
  }
  return new Blob([buffer], { type: 'audio/wav' })
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('Could not read the file'))
    reader.readAsDataURL(file)
  })
}

export function formatSize(bytes: number): string {
  if (!bytes && bytes !== 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export interface FileExtBadge {
  label: string
  cls: string
}

export function fileExt(name: string): FileExtBadge {
  const raw = (String(name).split('.').pop() || '').toLowerCase()
  const map: Record<string, [string, string]> = {
    pdf: ['PDF', 'pdf'],
    png: ['PNG', 'img'], jpg: ['JPG', 'img'], jpeg: ['JPG', 'img'],
    gif: ['GIF', 'img'], webp: ['WEBP', 'img'], svg: ['SVG', 'img'],
    csv: ['CSV', 'sheet'], xls: ['XLS', 'sheet'], xlsx: ['XLSX', 'sheet'],
    doc: ['DOC', 'doc'], docx: ['DOCX', 'doc'],
    ppt: ['PPT', 'slide'], pptx: ['PPTX', 'slide'],
    txt: ['TXT', 'txt'], md: ['MD', 'txt'],
  }
  const hit = map[raw]
  return hit
    ? { label: hit[0], cls: hit[1] }
    : { label: (raw || 'file').toUpperCase().slice(0, 4), cls: 'file' }
}
