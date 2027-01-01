/**
 * Rich content renderer: Markdown (marked) + code highlighting (highlight.js)
 * + diagrams (mermaid), sanitized with DOMPurify.
 */
const Render = {
    ready: false,

    init() {
        if (typeof marked === 'undefined') return;

        const renderer = new marked.Renderer();

        // marked <=12 passes (code, infostring); newer versions pass a token object
        renderer.code = function (codeOrToken, infostring) {
            let text, lang;
            if (codeOrToken !== null && typeof codeOrToken === 'object') {
                text = codeOrToken.text;
                lang = codeOrToken.lang;
            } else {
                text = codeOrToken;
                lang = infostring;
            }
            return Render.codeBlock(text, lang);
        };

        marked.setOptions({
            renderer,
            breaks: true,
            gfm: true,
        });

        if (typeof mermaid !== 'undefined') {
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
            });
        }

        this.ready = true;
    },

    /**
     * Build the HTML for a fenced code block. Mermaid blocks become
     * renderable diagram containers; everything else becomes a highlighted,
     * copyable code card.
     */
    codeBlock(text, lang) {
        lang = (lang || '').trim().split(/\s+/)[0].toLowerCase();

        if (lang === 'mermaid' || lang === 'mmd') {
            const id = 'mmd-' + Math.random().toString(36).slice(2, 10);
            return (
                '<div class="diagram-card">' +
                '<div class="diagram-card-header">' +
                '<span class="diagram-label">Diagram</span>' +
                '<button type="button" class="diagram-expand-btn" title="Expand and zoom">' +
                '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
                '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>' +
                '</svg>Expand</button>' +
                '</div>' +
                '<div class="diagram-scroll">' +
                '<pre class="mermaid-chart" id="' + id + '">' + Render.escape(text) + '</pre>' +
                '</div></div>'
            );
        }

        const label = lang || 'code';
        return (
            '<div class="code-card">' +
            '<div class="code-card-header">' +
            '<span class="code-lang">' + Render.escape(label) + '</span>' +
            '<button type="button" class="copy-code-btn" title="Copy code">Copy</button>' +
            '</div>' +
            '<pre><code' + (lang ? ' class="language-' + Render.escape(lang) + '"' : '') + '>' +
            Render.escape(text) +
            '</code></pre></div>'
        );
    },

    escape(text) {
        const div = document.createElement('div');
        div.textContent = text === undefined || text === null ? '' : String(text);
        return div.innerHTML;
    },

    /**
     * Render assistant markdown content to sanitized HTML.
     */
    markdown(content) {
        if (!this.ready) {
            return '<p>' + this.escape(content) + '</p>';
        }
        let html;
        try {
            html = marked.parse(String(content ?? ''));
        } catch (e) {
            return '<p>' + this.escape(content) + '</p>';
        }
        if (typeof DOMPurify !== 'undefined') {
            html = DOMPurify.sanitize(html, { ADD_ATTR: ['id', 'target'] });
        }
        return html;
    },

    /**
     * Post-process rendered HTML inside a root element: syntax highlighting,
     * copy buttons, and mermaid diagram rendering (skipped while streaming).
     */
    enhance(root, { allowDiagrams = true } = {}) {
        if (!root || typeof hljs === 'undefined') return;

        root.querySelectorAll('pre code:not(.hljs-highlighted)').forEach((el) => {
            try {
                hljs.highlightElement(el);
            } catch (e) { /* leave unhighlighted */ }
            el.classList.add('hljs-highlighted');
        });

        if (!allowDiagrams || typeof mermaid === 'undefined') return;

        const charts = Array.from(
            root.querySelectorAll('.mermaid-chart:not([data-processed])')
        );
        if (!charts.length) return;

        try {
            mermaid.run({ nodes: charts }).catch(() => {
                charts.forEach((chart) => Render.diagramFallback(chart));
            });
        } catch (e) {
            charts.forEach((chart) => Render.diagramFallback(chart));
        }
    },

    /**
     * If mermaid failed to parse a block, show its source as a plain code card.
     */
    diagramFallback(chart) {
        if (!chart.parentNode || chart.dataset.fallbackShown) return;
        const source = chart.textContent || '';
        if (chart.querySelector('svg') && !/error/i.test(source.slice(0, 40))) return;
        chart.dataset.fallbackShown = '1';
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.className = 'language-mermaid-source';
        code.textContent = source;
        pre.appendChild(code);
        chart.replaceWith(pre);
        if (typeof hljs !== 'undefined') {
            try { hljs.highlightElement(code); } catch (e) { /* noop */ }
        }
    },

    /**
     * Open a rendered diagram in a fullscreen viewer with pan & zoom
     * (svg-pan-zoom). Works for every diagram card via event delegation.
     */
    openDiagramViewer(card) {
        // Must target the rendered diagram SVG, not the expand button's icon
        const svg = card.querySelector('.mermaid-chart svg') ||
                    card.querySelector('.diagram-scroll svg');
        if (!svg) return;

        let viewer = document.getElementById('diagram-viewer');
        if (!viewer) {
            viewer = document.createElement('div');
            viewer.id = 'diagram-viewer';
            viewer.innerHTML =
                '<div class="diagram-viewer-backdrop"></div>' +
                '<div class="diagram-viewer-panel">' +
                '<div class="diagram-viewer-header">' +
                '<span>Diagram</span>' +
                '<button type="button" class="diagram-viewer-close" title="Close (Esc)">✕</button>' +
                '</div>' +
                '<div class="diagram-viewer-canvas"></div>' +
                '</div>';
            document.body.appendChild(viewer);
            viewer.querySelector('.diagram-viewer-backdrop').addEventListener('click', () => Render.closeDiagramViewer());
            viewer.querySelector('.diagram-viewer-close').addEventListener('click', () => Render.closeDiagramViewer());
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && document.getElementById('diagram-viewer')) {
                    Render.closeDiagramViewer();
                }
            });
        }

        const canvas = viewer.querySelector('.diagram-viewer-canvas');
        canvas.innerHTML = '';

        const clone = svg.cloneNode(true);
        // Keep the mermaid-xxx id: the diagram's own <style> block scopes all
        // theme rules (node fills, edge strokes) to that id, so dropping it
        // renders the clone unstyled.
        clone.removeAttribute('style');
        clone.setAttribute('width', '100%');
        clone.setAttribute('height', '100%');
        clone.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        canvas.appendChild(clone);

        viewer.classList.add('open');
        document.body.classList.add('diagram-viewer-open');

        if (Render._panZoom) {
            try { Render._panZoom.destroy(); } catch (e) { /* noop */ }
            Render._panZoom = null;
        }
        if (typeof svgPanZoom === 'function') {
            try {
                Render._panZoom = svgPanZoom(clone, {
                    zoomEnabled: true,
                    controlIconsEnabled: true,
                    fit: true,
                    center: true,
                    minZoom: 0.2,
                    maxZoom: 10,
                    zoomScaleSensitivity: 0.3,
                    zoomAnimationDuration: 0,
                });
            } catch (e) {
                // Viewer still works; just without pan/zoom wiring
            }
        }
    },

    /**
     * Close the fullscreen diagram viewer.
     */
    closeDiagramViewer() {
        const viewer = document.getElementById('diagram-viewer');
        if (!viewer) return;
        viewer.classList.remove('open');
        document.body.classList.remove('diagram-viewer-open');
        if (Render._panZoom) {
            try { Render._panZoom.destroy(); } catch (e) { /* noop */ }
            Render._panZoom = null;
        }
        const canvas = viewer.querySelector('.diagram-viewer-canvas');
        if (canvas) canvas.innerHTML = '';
    },
};

// Expand button on every diagram card (event delegation, works for all renders)
document.addEventListener('click', (e) => {
    const btn = e.target.closest('.diagram-expand-btn');
    if (!btn) return;
    const card = btn.closest('.diagram-card');
    if (card) Render.openDiagramViewer(card);
});

// Copy-to-clipboard for code cards (event delegation, works for all renders)
document.addEventListener('click', (e) => {
    const btn = e.target.closest('.copy-code-btn');
    if (!btn) return;
    const code = btn.closest('.code-card')?.querySelector('code');
    if (!code) return;
    navigator.clipboard.writeText(code.textContent).then(() => {
        btn.textContent = 'Copied!';
        btn.classList.add('copied');
        setTimeout(() => {
            btn.textContent = 'Copy';
            btn.classList.remove('copied');
        }, 1400);
    });
});
