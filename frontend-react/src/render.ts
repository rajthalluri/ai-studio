/**
 * Rich content rendering: Markdown (marked) + code highlighting
 * (highlight.js) + diagrams (mermaid), sanitized with DOMPurify.
 * Produces the same markup as the legacy frontend/js/render.js so the
 * existing stylesheet applies unchanged.
 */
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import hljs from 'highlight.js'
import mermaid from 'mermaid'
import { openDiagramViewer } from './diagramViewer'

let initialized = false
let mermaidSeq = 0

function escapeHtml(text: unknown): string {
  const div = document.createElement('div')
  div.textContent = text === undefined || text === null ? '' : String(text)
  return div.innerHTML
}

function codeBlock(text: string, lang: string): string {
  const clean = (lang || '').trim().split(/\s+/)[0].toLowerCase()

  if (clean === 'mermaid' || clean === 'mmd') {
    const id = 'mmd-' + Math.random().toString(36).slice(2, 10)
    return (
      '<div class="diagram-card">' +
      '<div class="diagram-card-header">' +
      '<span class="diagram-label">Diagram</span>' +
      '<button type="button" class="diagram-expand-btn" title="Expand diagram">' +
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>' +
      '</svg>Expand</button>' +
      '</div>' +
      '<div class="diagram-scroll">' +
      `<pre class="mermaid-chart" id="${id}">` + escapeHtml(text) + '</pre>' +
      '</div></div>'
    )
  }

  const label = clean || 'code'
  return (
    '<div class="code-card">' +
    '<div class="code-card-header">' +
    `<span class="code-lang">${escapeHtml(label)}</span>` +
    '<button type="button" class="copy-code-btn" title="Copy code">Copy</button>' +
    '</div>' +
    '<pre><code' + (clean ? ` class="language-${escapeHtml(clean)}"` : '') + '>' +
    escapeHtml(text) + '</code></pre></div>'
  )
}

export function initRender(): void {
  if (initialized) return
  initialized = true

  const renderer = new marked.Renderer()
  renderer.code = function (this: unknown, codeOrToken: unknown, infostring?: string): string {
    let text: string
    let lang: string | undefined
    if (codeOrToken !== null && typeof codeOrToken === 'object') {
      const token = codeOrToken as { text: string; lang?: string }
      text = token.text
      lang = token.lang
    } else {
      text = String(codeOrToken ?? '')
      lang = infostring
    }
    return codeBlock(text, lang || '')
  } as unknown as typeof renderer.code

  marked.use({
    renderer,
    breaks: true,
    gfm: true,
  })

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'loose',
    theme: 'base',
    themeVariables: {
      primaryColor: '#f7ecdd',
      primaryBorderColor: '#b4552d',
      primaryTextColor: '#2e2a24',
      lineColor: '#b08a63',
      secondaryColor: '#fbf7ef',
      tertiaryColor: '#faf6ef',
      fontFamily: 'Manrope, sans-serif',
      fontSize: '14px',
    },
    flowchart: { curve: 'basis' },
  })
}

/** Render assistant markdown content to sanitized HTML. */
export function renderMarkdown(content: string): string {
  initRender()
  let html: string
  try {
    html = marked.parse(String(content ?? '')) as string
  } catch {
    return `<p>${escapeHtml(content)}</p>`
  }
  return DOMPurify.sanitize(html, { ADD_ATTR: ['id', 'target'] })
}

function diagramFallback(chart: HTMLElement): void {
  const source = chart.textContent || ''
  if (chart.querySelector('svg') && !/error/i.test(source.slice(0, 40))) return
  chart.dataset.fallbackShown = '1'
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  code.className = 'language-mermaid-source'
  code.textContent = source
  pre.appendChild(code)
  chart.replaceWith(pre)
  try {
    hljs.highlightElement(code)
  } catch {
    /* noop */
  }
}

/**
 * Post-process rendered HTML inside a root element: syntax highlighting
 * and mermaid diagram rendering (diagrams only once streaming is done).
 */
export function enhanceRendered(root: HTMLElement, { allowDiagrams = true } = {}): void {
  root.querySelectorAll('pre code:not(.hljs-highlighted)').forEach((el) => {
    try {
      hljs.highlightElement(el as HTMLElement)
    } catch {
      /* leave unhighlighted */
    }
    el.classList.add('hljs-highlighted')
  })

  if (!allowDiagrams) return

  const charts = Array.from(root.querySelectorAll<HTMLElement>('.mermaid-chart:not([data-processed])'))
  if (!charts.length) return

  ;(mermaid.run as unknown as (options: { nodes: HTMLElement[] }) => Promise<void>)({ nodes: charts })
    .catch(() => {
      charts.forEach(diagramFallback)
    })
}

/** Copy handler for `.copy-code-btn` buttons inside rendered markdown. */
export function handleRenderClick(event: MouseEvent): boolean {
  const target = event.target as HTMLElement | null
  if (!target) return false
  const expandBtn = target.closest('.diagram-expand-btn')
  if (expandBtn) {
    const card = expandBtn.closest('.diagram-card')
    if (card) {
      openDiagramViewer(card as HTMLElement)
      return true
    }
    return false
  }
  const copyBtn = target.closest('.copy-code-btn')
  if (copyBtn) {
    const code = copyBtn.closest('.code-card')?.querySelector('code')
    if (!code) return false
    navigator.clipboard.writeText(code.textContent || '').then(() => {
      copyBtn.textContent = 'Copied!'
      copyBtn.classList.add('copied')
      setTimeout(() => {
        copyBtn.textContent = 'Copy'
        copyBtn.classList.remove('copied')
      }, 1400)
    })
    return true
  }
  return false
}

/** Lightweight markdown-to-speech text: strips code blocks and syntax. */
export function speechText(markdown: string): string {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~|-]{1,3}\s/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function nextMermaidId(): string {
  mermaidSeq += 1
  return `mmd-react-${mermaidSeq}`
}
