/**
 * Floating selection toolbar.
 *
 * When the user highlights text inside an assistant response, a small
 * dark toolbar appears at the selection with:
 *   - Read from here  -> speaks from the passage to the end of the response
 *   - Ask about this  -> quotes the passage into the composer
 *   - Copy            -> copies just the selected text
 */
const SelectionBar = {
    toolbar: null,
    snapshot: null, // { index, text } captured when the toolbar is shown
    _pendingFrame: null,

    /**
     * Initialize the toolbar: wire button actions and selection listeners.
     */
    init() {
        this.toolbar = document.getElementById('selection-toolbar');
        if (!this.toolbar) return;

        // Buttons act on the captured snapshot; pointerdown must not
        // collapse the selection or trigger the outside-click dismissal.
        this.toolbar.addEventListener('pointerdown', (e) => e.preventDefault());
        this.toolbar.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-sel-action]');
            if (!btn || !this.snapshot) return;
            const action = btn.dataset.selAction;
            const { index, text } = this.snapshot;
            this.hide();
            if (action === 'read' && typeof ReadAloud !== 'undefined') {
                ReadAloud.readFromSelection(index, text);
            } else if (action === 'ask') {
                ChatView.insertQuote(text);
            } else if (action === 'copy') {
                this._copy(text);
            }
        });

        // Track selections (debounced to the next animation frame)
        document.addEventListener('selectionchange', () => {
            if (this._pendingFrame) cancelAnimationFrame(this._pendingFrame);
            this._pendingFrame = requestAnimationFrame(() => {
                this._pendingFrame = null;
                this._evaluate();
            });
        });

        // Dismiss on outside click and Escape
        document.addEventListener('pointerdown', (e) => {
            if (this.toolbar && !this.toolbar.contains(e.target)) this.hide();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') this.hide();
        });
        // Keep the toolbar glued to the selection while the chat scrolls
        // (drag-selecting near the edge auto-scrolls the container; hiding
        // on scroll made the popup vanish mid-selection)
        const container = document.getElementById('chat-messages');
        if (container) {
            container.addEventListener('scroll', () => this._reposition(), { passive: true });
        }
        window.addEventListener('resize', () => this._reposition());
        window.addEventListener('scroll', () => this._reposition(), { passive: true });
    },

    /**
     * Re-anchor the toolbar to the live selection; hide only if the
     * selection has collapsed or moved away.
     */
    _reposition() {
        if (!this.toolbar || !this.toolbar.classList.contains('visible')) return;
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
            return this.hide();
        }
        this._position(sel.getRangeAt(0));
    },

    /**
     * Inspect the current selection and show or hide the toolbar.
     */
    _evaluate() {
        if (!this.toolbar) return;
        if (typeof ChatView === 'undefined' || ChatView.isStreaming) {
            return this.hide();
        }
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
            return this.hide();
        }
        const range = sel.getRangeAt(0);
        const node = range.commonAncestorContainer;
        const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
        const msgEl = element && element.closest
            ? element.closest('.message.assistant')
            : null;
        if (!msgEl) return this.hide();

        // The whole selection must live inside this one response
        if (!msgEl.contains(range.startContainer) || !msgEl.contains(range.endContainer)) {
            return this.hide();
        }
        const text = sel.toString().trim();
        if (!text) return this.hide();

        this.snapshot = { index: Number(msgEl.dataset.msgIndex), text };
        this._position(range);
    },

    /**
     * Place the toolbar just above the selection, clamped to the viewport.
     */
    _position(range) {
        const rect = range.getBoundingClientRect();
        this.toolbar.classList.add('visible');
        const tbWidth = this.toolbar.offsetWidth;
        const tbHeight = this.toolbar.offsetHeight;
        let left = rect.left + rect.width / 2 - tbWidth / 2;
        left = Math.max(10, Math.min(left, window.innerWidth - tbWidth - 10));
        let top = rect.top - tbHeight - 10;
        if (top < 10) top = rect.bottom + 10;
        this.toolbar.style.left = left + 'px';
        this.toolbar.style.top = top + 'px';
    },

    /**
     * Hide the toolbar and forget the captured selection.
     */
    hide() {
        if (this.toolbar) this.toolbar.classList.remove('visible');
        this.snapshot = null;
    },

    /**
     * Copy text and confirm with a toast.
     */
    _copy(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => {
                if (typeof showToast === 'function') showToast('Copied', 'success');
            }).catch(() => {});
        }
    },
};
