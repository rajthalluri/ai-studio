/**
 * Fullscreen diagram viewer with pan & zoom (svg-pan-zoom).
 * Ported from the legacy frontend/js/render.js so the Expand button on
 * every diagram card works again; the viewer DOM matches the CSS that
 * already lives in style.css (#diagram-viewer, .diagram-viewer-*).
 */
import svgPanZoom from 'svg-pan-zoom'

let panZoom: SvgPanZoom.Instance | null = null
let escHandler: ((event: KeyboardEvent) => void) | null = null

function updateZoomLabel(): void {
  const label = document.querySelector('.diagram-viewer-zoom-level')
  if (!label) return
  if (!panZoom) {
    label.textContent = ''
    return
  }
  try {
    // getZoom() is relative to the fit scale, so "100%" means "fits the screen".
    label.textContent = `${Math.round(panZoom.getZoom() * 100)}%`
  } catch {
    label.textContent = ''
  }
}

function closeDiagramViewer(): void {
  const viewer = document.getElementById('diagram-viewer')
  if (!viewer) return
  viewer.classList.remove('open')
  document.body.classList.remove('diagram-viewer-open')
  if (panZoom) {
    try {
      panZoom.destroy()
    } catch {
      /* noop */
    }
    panZoom = null
  }
  if (escHandler) {
    document.removeEventListener('keydown', escHandler)
    escHandler = null
  }
  const canvas = viewer.querySelector('.diagram-viewer-canvas')
  if (canvas) canvas.innerHTML = ''
}

function ensureViewer(): HTMLElement {
  const existing = document.getElementById('diagram-viewer')
  if (existing) return existing

  const viewer = document.createElement('div')
  viewer.id = 'diagram-viewer'
  viewer.innerHTML =
    '<div class="diagram-viewer-backdrop"></div>' +
    '<div class="diagram-viewer-panel">' +
    '<div class="diagram-viewer-header">' +
    '<span>Diagram</span>' +
    '<span class="diagram-viewer-header-actions">' +
    '<span class="diagram-viewer-zoom-level" aria-live="polite">100%</span>' +
    '<button type="button" class="diagram-viewer-zoom" data-zoom-action="out" title="Zoom out" aria-label="Zoom out">−</button>' +
    '<button type="button" class="diagram-viewer-zoom" data-zoom-action="in" title="Zoom in" aria-label="Zoom in">+</button>' +
    '<button type="button" class="diagram-viewer-close" title="Close (Esc)">✕</button>' +
    '</span>' +
    '</div>' +
    '<div class="diagram-viewer-canvas"></div>' +
    '</div>'
  document.body.appendChild(viewer)

  viewer.querySelector('.diagram-viewer-backdrop')?.addEventListener('click', closeDiagramViewer)
  viewer.querySelector('.diagram-viewer-close')?.addEventListener('click', closeDiagramViewer)
  viewer.querySelectorAll<HTMLButtonElement>('.diagram-viewer-zoom').forEach((button) => {
    button.addEventListener('click', () => {
      if (!panZoom) return
      if (button.dataset.zoomAction === 'in') {
        panZoom.zoomIn()
      } else {
        panZoom.zoomOut()
      }
      updateZoomLabel()
    })
  })
  escHandler = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && document.getElementById('diagram-viewer')) {
      closeDiagramViewer()
    }
  }
  document.addEventListener('keydown', escHandler)
  return viewer
}

/** Open a rendered diagram card in the fullscreen pan/zoom viewer. */
export function openDiagramViewer(card: HTMLElement): void {
  // Must target the rendered diagram SVG, not the expand button's icon.
  const svg =
    card.querySelector<SVGSVGElement>('.mermaid-chart svg') ||
    card.querySelector<SVGSVGElement>('.diagram-scroll svg')
  if (!svg) return

  const viewer = ensureViewer()
  const canvas = viewer.querySelector<HTMLElement>('.diagram-viewer-canvas')
  if (!canvas) return
  canvas.innerHTML = ''

  const clone = svg.cloneNode(true) as SVGSVGElement
  // Mermaid 13 keeps the whole color scheme as CSS custom properties inside
  // the SVG's inline style attribute — keep it. Only lift the max-width cap
  // so the clone can fill the viewer canvas.
  clone.style.maxWidth = 'none'
  clone.setAttribute('width', '100%')
  clone.setAttribute('height', '100%')
  clone.setAttribute('preserveAspectRatio', 'xMidYMid meet')
  canvas.appendChild(clone)

  viewer.classList.add('open')
  document.body.classList.add('diagram-viewer-open')

  if (panZoom) {
    try {
      panZoom.destroy()
    } catch {
      /* noop */
    }
    panZoom = null
  }
  try {
    panZoom = svgPanZoom(clone, {
      zoomEnabled: true,
      controlIconsEnabled: false,
      // Zoom is intentionally button-only: no wheel/pinch zoom (which would
      // also hijack page scrolling and trackpad gestures), no double-click
      // zoom. The top-right +/− controls are the only way to zoom.
      mouseWheelZoomEnabled: false,
      dblClickZoomEnabled: false,
      fit: true,
      center: true,
      minZoom: 0.2, // replaced with the fit scale right below, so zoom-out
      // stops at "fits the screen" instead of shrinking the diagram forever
      maxZoom: 10,
      zoomScaleSensitivity: 0.3,
    })
    // Clamp zoom-out at the fit scale. The public getZoom() returns the
    // zoom relative to the original viewport (same units setMinZoom expects),
    // so this makes − stop exactly at "fits the screen" instead of shrinking.
    panZoom.setMinZoom(panZoom.getZoom())
    panZoom.center()
    updateZoomLabel()
  } catch {
    // Viewer still works; just without pan/zoom wiring.
    panZoom = null
  }
}
