/**
 * Command-center UI layer: theme toggle, model-health pill, live
 * status strip, and the Cmd+K command palette.
 *
 * Everything here is additive: the real provider/model state still
 * lives in the (visually hidden) #provider-select / #model-select
 * elements, so API.getProvider()/getModel() and all existing flows
 * keep working unchanged.
 */

const PROVIDER_LABELS = {
    codex: 'Codex Agent',
    omlx: 'oMLX',
    lmstudio: 'LM Studio',
    ollama: 'Ollama',
};

/* ======================================================================
   Theme — warm dark mode, persisted, defaults to the OS preference.
   ====================================================================== */
const Theme = {
    init() {
        const stored = localStorage.getItem('theme');
        const prefersDark =
            window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        this.apply(stored ? stored === 'dark' : prefersDark);

        const btn = document.getElementById('theme-toggle');
        if (btn) {
            btn.addEventListener('click', () => this.toggle());
        }

        // Follow the OS only while the user has not chosen explicitly
        if (window.matchMedia) {
            const mq = window.matchMedia('(prefers-color-scheme: dark)');
            const onChange = (e) => {
                if (!localStorage.getItem('theme')) this.apply(e.matches);
            };
            if (mq.addEventListener) mq.addEventListener('change', onChange);
            else if (mq.addListener) mq.addListener(onChange);
        }
    },

    apply(dark) {
        document.documentElement.classList.toggle('dark', dark);
        const btn = document.getElementById('theme-toggle');
        if (btn) {
            btn.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
            btn.setAttribute('aria-label', btn.title);
        }
    },

    toggle() {
        const dark = !document.documentElement.classList.contains('dark');
        this.apply(dark);
        localStorage.setItem('theme', dark ? 'dark' : 'light');
        if (typeof showToast === 'function') {
            showToast(dark ? 'Warm dark mode 🌙' : 'Back to cream ☀️', 'info');
        }
    },
};

/* ======================================================================
   ModelPill — provider health dot + current model, with a popover to
   switch provider/model and see per-provider health at a glance.
   ====================================================================== */
const ModelPill = {
    health: {},          // provider -> { status: 'online'|'empty'|'offline', latencyMs }
    _checking: null,     // provider currently being checked
    _pollTimer: null,

    init() {
        const pill = document.getElementById('model-pill');
        if (!pill) return;
        pill.addEventListener('click', () => this.togglePopover());
        pill.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                this.togglePopover();
            }
        });

        document.addEventListener('click', (e) => {
            if (!e.target.closest('.pill-wrap')) this.togglePopover(false);
        });

        const filter = document.getElementById('pill-filter');
        if (filter) {
            filter.addEventListener('input', () => this._filterModels(filter.value));
        }

        const retryBtn = document.getElementById('offline-retry');
        if (retryBtn) {
            retryBtn.addEventListener('click', () => this.retryCurrentProvider());
        }

        this.sync();
        this.checkProvider(API.getProvider());
        this._pollTimer = setInterval(() => {
            this.checkProvider(API.getProvider());
        }, 60000);
    },

    /* ----- pill label ----- */

    sync() {
        const provider = API.getProvider();
        const model = API.getModel();
        const nameEl = document.getElementById('pill-provider-name');
        const modelEl = document.getElementById('pill-model-name');
        if (nameEl) nameEl.textContent = PROVIDER_LABELS[provider] || provider;
        if (modelEl) modelEl.textContent = model || 'Default';
        this._renderDot(API.getProvider());
        const pop = document.getElementById('model-popover');
        if (pop && pop.classList.contains('open')) this._renderPopoverModels();
    },

    _renderDot(provider) {
        const dot = document.getElementById('pill-dot');
        if (!dot) return;
        dot.classList.remove('online', 'offline', 'checking', 'empty');
        const h = this.health[provider];
        if (this._checking === provider || !h) {
            dot.classList.add('checking');
        } else if (h.status === 'online') {
            dot.classList.add('online');
        } else if (h.status === 'empty') {
            dot.classList.add('empty');
        } else {
            dot.classList.add('offline');
        }
        this._updateBanner();
    },

    /* ----- health checks ----- */

    async checkProvider(provider) {
        this._checking = provider;
        this._renderDot(provider);
        const started = performance.now();
        let status = 'offline';
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 8000);
            const response = await fetch(`/api/models/${provider}`, { signal: controller.signal });
            clearTimeout(timer);
            if (response.ok) {
                const data = await response.json();
                const models = data.models || [];
                status = models.length > 0 ? 'online' : 'empty';
            }
        } catch (e) {
            status = 'offline';
        }
        this.health[provider] = { status, latencyMs: Math.round(performance.now() - started) };
        if (this._checking === provider) this._checking = null;
        this._renderDot(provider);
        this._renderPopoverProviders();
    },

    async retryCurrentProvider() {
        const btn = document.getElementById('offline-retry');
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Retrying…';
        }
        await this.checkProvider(API.getProvider());
        if (btn) {
            btn.disabled = false;
            btn.textContent = 'Retry';
        }
        const h = this.health[API.getProvider()];
        if (h && h.status === 'online' && typeof showToast === 'function') {
            showToast(`${PROVIDER_LABELS[API.getProvider()] || API.getProvider()} reconnected ✓`, 'success');
        }
    },

    _updateBanner() {
        const banner = document.getElementById('offline-banner');
        if (!banner) return;
        const provider = API.getProvider();
        const h = this.health[provider];
        const show = !this._checking && h && (h.status === 'offline' || h.status === 'empty');
        banner.classList.toggle('show', !!show);
        if (show) {
            const text = document.getElementById('offline-banner-text');
            if (text) {
                text.textContent = h.status === 'empty'
                    ? `${PROVIDER_LABELS[provider] || provider} is reachable but reports no models.`
                    : `Cannot reach ${PROVIDER_LABELS[provider] || provider}. Is the server running?`;
            }
        }
    },

    /* ----- popover ----- */

    togglePopover(force) {
        const pop = document.getElementById('model-popover');
        if (!pop) return;
        const open = force !== undefined ? force : !pop.classList.contains('open');
        pop.classList.toggle('open', open);
        const pillBtn = document.getElementById('model-pill');
        if (pillBtn) pillBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) {
            this._renderPopoverProviders();
            this._renderPopoverModels();
            const filter = document.getElementById('pill-filter');
            if (filter) filter.value = '';
            this._filterModels('');
            setTimeout(() => { if (filter) filter.focus(); }, 30);
            // Re-check health of every provider while the popover is open
            Object.keys(PROVIDER_LABELS).forEach((p) => this.checkProvider(p));
        }
    },

    _renderPopoverProviders() {
        const wrap = document.getElementById('pill-providers');
        if (!wrap) return;
        const current = API.getProvider();
        wrap.innerHTML = Object.keys(PROVIDER_LABELS).map((id) => {
            const h = this.health[id];
            const dotClass = this._checking === id || !h
                ? 'checking'
                : h.status === 'online' ? 'online'
                : h.status === 'empty' ? 'empty' : 'offline';
            const latency = h && h.status !== 'offline' ? `<span class="mp-latency">${h.latencyMs}ms</span>` : '';
            const title = h && h.status === 'offline' ? 'Unreachable' : h && h.status === 'empty' ? 'No models' : 'Connected';
            return `
                <button type="button" class="mp-provider ${id === current ? 'current' : ''}" data-provider="${id}" title="${title}">
                    <span class="dot ${dotClass}"></span>
                    <span class="mp-provider-name">${PROVIDER_LABELS[id]}</span>
                    ${latency}
                </button>`;
        }).join('');
        wrap.querySelectorAll('[data-provider]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const id = btn.dataset.provider;
                const select = document.getElementById('provider-select');
                if (select && select.value !== id) {
                    select.value = id;
                    select.dispatchEvent(new Event('change'));
                }
                this.sync();
                this.togglePopover(false);
            });
        });
    },

    _renderPopoverModels() {
        const wrap = document.getElementById('pill-models');
        if (!wrap) return;
        const select = document.getElementById('model-select');
        if (!select) return;
        const current = select.value;
        const options = Array.from(select.options).filter((o) => o.value !== '');
        if (!options.length) {
            wrap.innerHTML = '<div class="mp-empty">No models loaded for this provider.</div>';
            return;
        }
        wrap.innerHTML = options.map((o) => `
            <button type="button" class="mp-model ${o.value === current ? 'current' : ''}"
                    data-model="${this._escape(o.value)}" data-name="${this._escape(o.value.toLowerCase())}">
                <span class="mp-model-name">${this._escape(o.textContent)}</span>
                ${o.value === current ? '<span class="mp-check">✓</span>' : ''}
            </button>`).join('');
        wrap.querySelectorAll('[data-model]').forEach((btn) => {
            btn.addEventListener('click', () => {
                select.value = btn.dataset.model;
                select.dispatchEvent(new Event('change'));
                this.sync();
                this.togglePopover(false);
            });
        });
    },

    _filterModels(query) {
        const wrap = document.getElementById('pill-models');
        if (!wrap) return;
        const q = (query || '').trim().toLowerCase();
        wrap.querySelectorAll('[data-name]').forEach((el) => {
            el.style.display = !q || el.dataset.name.includes(q) ? '' : 'none';
        });
    },

    _escape(text) {
        const div = document.createElement('div');
        div.textContent = text == null ? '' : String(text);
        return div.innerHTML;
    },
};

/* ======================================================================
   StatusBar — live streaming metrics (tok/s, elapsed) shown while a
   response is generating; hidden the rest of the time.
   ====================================================================== */
const StatusBar = {
    _timer: null,
    _startedAt: 0,
    _chars: 0,

    start(provider, model) {
        const strip = document.getElementById('status-strip');
        if (!strip) return;
        this._startedAt = Date.now();
        this._chars = 0;
        const label = document.getElementById('status-model');
        if (label) {
            label.textContent = `${PROVIDER_LABELS[provider] || provider || 'Local'} · ${model || 'Default model'}`;
        }
        this._setMetrics('0.0 tok/s', '0:00');
        strip.classList.add('active');
        this._timer = setInterval(() => this._tickElapsed(), 500);
    },

    /** Feed the streamed text length so far; tok/s is a chars/4 estimate. */
    addChars(count) {
        this._chars += count || 0;
        const elapsed = (Date.now() - this._startedAt) / 1000;
        if (elapsed > 0.5) {
            const tps = (this._chars / 4) / elapsed;
            this._setMetrics(`${tps.toFixed(1)} tok/s`, this._elapsedLabel());
        }
    },

    stop() {
        const strip = document.getElementById('status-strip');
        if (strip) strip.classList.remove('active');
        if (this._timer) {
            clearInterval(this._timer);
            this._timer = null;
        }
    },

    _tickElapsed() {
        this._setMetrics(null, this._elapsedLabel());
    },

    _elapsedLabel() {
        const secs = Math.max(0, Math.floor((Date.now() - this._startedAt) / 1000));
        return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    },

    _setMetrics(tps, elapsed) {
        const tpsEl = document.getElementById('status-tps');
        const elapsedEl = document.getElementById('status-elapsed');
        if (tpsEl && tps !== null) tpsEl.textContent = tps;
        if (elapsedEl && elapsed) elapsedEl.textContent = elapsed;
    },
};

/* ======================================================================
   CommandPalette — Cmd/Ctrl+K: switch session/model, new chat, voice,
   tools, theme. Built fresh on open so lists are always current.
   ====================================================================== */
const CommandPalette = {
    items: [],
    filtered: [],
    selected: 0,
    _open: false,

    init() {
        const btn = document.getElementById('palette-btn');
        if (btn) btn.addEventListener('click', () => this.open());

        const overlay = document.getElementById('palette-overlay');
        if (overlay) {
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) this.close();
            });
        }

        const input = document.getElementById('palette-input');
        if (input) {
            input.addEventListener('input', () => this._render(input.value));
            input.addEventListener('keydown', (e) => this._onKey(e));
        }

        document.addEventListener('keydown', (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                this._open ? this.close() : this.open();
            }
        });
    },

    open() {
        this._buildItems();
        this._open = true;
        const overlay = document.getElementById('palette-overlay');
        if (overlay) overlay.classList.add('open');
        const input = document.getElementById('palette-input');
        if (input) {
            input.value = '';
            this._render('');
            setTimeout(() => input.focus(), 30);
        }
    },

    close() {
        this._open = false;
        const overlay = document.getElementById('palette-overlay');
        if (overlay) overlay.classList.remove('open');
    },

    _buildItems() {
        const items = [];

        items.push({ section: 'Actions', icon: '✚', label: 'New chat', run: () => {
            const btn = document.getElementById('new-chat-btn');
            if (btn) btn.click();
        }});
        items.push({ section: 'Actions', icon: '🎙', label: 'Voice dictation', run: () => {
            const mic = document.getElementById('mic-btn');
            if (mic) mic.click();
        }});
        items.push({ section: 'Actions', icon: '🔊', label: 'Toggle auto-read of responses', run: () => this._toggleAutoRead() });
        items.push({ section: 'Actions', icon: '◐', label: 'Toggle dark mode', run: () => Theme.toggle() });
        items.push({ section: 'Actions', icon: '⚙', label: 'Open settings', run: () => {
            if (window.Settings && typeof Settings.showModal === 'function') Settings.showModal();
        }});
        items.push({ section: 'Actions', icon: '☰', label: 'Toggle sessions panel', run: () => {
            if (window.SessionsView) SessionsView.toggle();
        }});

        items.push({ section: 'Tools', icon: '🖼', label: 'Analyze an image (Vision)', run: () => window.openModal('vision-modal') });
        items.push({ section: 'Tools', icon: '📄', label: 'Summarize a document', run: () => window.openModal('docs-modal') });
        items.push({ section: 'Tools', icon: '🎧', label: 'Voice studio', run: () => window.openModal('voice-modal') });
        items.push({ section: 'Tools', icon: '✨', label: 'Generate an image', run: () => window.openModal('imagegen-modal') });

        // Providers
        Object.keys(PROVIDER_LABELS).forEach((id) => {
            const h = ModelPill.health[id];
            const state = h ? (h.status === 'online' ? '●' : h.status === 'empty' ? '◌' : '○') : '◌';
            items.push({
                section: 'Providers',
                icon: state,
                label: `Switch to ${PROVIDER_LABELS[id]}`,
                run: () => {
                    const select = document.getElementById('provider-select');
                    if (select && select.value !== id) {
                        select.value = id;
                        select.dispatchEvent(new Event('change'));
                    }
                    ModelPill.sync();
                },
            });
        });

        // Models of the current provider
        const modelSelect = document.getElementById('model-select');
        if (modelSelect) {
            Array.from(modelSelect.options)
                .filter((o) => o.value !== '')
                .slice(0, 12)
                .forEach((o) => {
                    items.push({
                        section: 'Models',
                        icon: '◆',
                        label: o.textContent,
                        run: () => {
                            modelSelect.value = o.value;
                            modelSelect.dispatchEvent(new Event('change'));
                            ModelPill.sync();
                        },
                    });
                });
        }
        items.push({ section: 'Models', icon: '⟳', label: 'Reload provider health', run: () => {
            ModelPill.checkProvider(API.getProvider());
        }});

        this.items = items;
        this._loadSessions(items);
    },

    async _loadSessions(items) {
        try {
            const data = await API.listSessions();
            const sessions = (data.sessions || []).slice(0, 10);
            sessions.forEach((s) => {
                items.push({
                    section: 'Sessions',
                    icon: s.pinned ? '📌' : '💬',
                    label: s.title || 'Untitled session',
                    run: () => {
                        if (window.SessionsView) SessionsView.resume(s.id);
                    },
                });
            });
        } catch (e) {
            // Sessions unavailable — palette still works without them
        }
        if (this._open) this._render(document.getElementById('palette-input')?.value || '');
    },

    _toggleAutoRead() {
        if (typeof ReadAloud === 'undefined') return;
        ReadAloud.autoRead = !ReadAloud.autoRead;
        localStorage.setItem('ra_auto', ReadAloud.autoRead ? '1' : '0');
        const box = document.getElementById('ra-autoread');
        if (box) box.checked = ReadAloud.autoRead;
        if (typeof showToast === 'function') {
            showToast(ReadAloud.autoRead ? 'Auto-read on — new responses will be read aloud' : 'Auto-read off', 'info');
        }
    },

    _render(filter) {
        const q = (filter || '').trim().toLowerCase();
        this.filtered = this.items.filter((i) => !q || i.label.toLowerCase().includes(q));
        this.selected = 0;
        const list = document.getElementById('palette-list');
        if (!list) return;
        if (!this.filtered.length) {
            list.innerHTML = '<div class="palette-empty">No matches</div>';
            return;
        }
        let html = '';
        let lastSection = '';
        this.filtered.forEach((item, idx) => {
            if (item.section !== lastSection) {
                html += `<div class="palette-section">${item.section}</div>`;
                lastSection = item.section;
            }
            html += `
                <div class="palette-item ${idx === 0 ? 'sel' : ''}" data-idx="${idx}">
                    <span class="p-icon">${item.icon}</span>
                    <span class="p-label">${this._escape(item.label)}</span>
                </div>`;
        });
        list.innerHTML = html;
        list.querySelectorAll('.palette-item').forEach((el) => {
            el.addEventListener('click', () => this._run(Number(el.dataset.idx)));
            el.addEventListener('mousemove', () => {
                this.selected = Number(el.dataset.idx);
                this._highlight();
            });
        });
    },

    _highlight() {
        const list = document.getElementById('palette-list');
        if (!list) return;
        list.querySelectorAll('.palette-item').forEach((el, i) => {
            el.classList.toggle('sel', i === this.selected);
        });
        const sel = list.querySelector('.palette-item.sel');
        if (sel) sel.scrollIntoView({ block: 'nearest' });
    },

    _onKey(e) {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            this.selected = Math.min(this.filtered.length - 1, this.selected + 1);
            this._highlight();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            this.selected = Math.max(0, this.selected - 1);
            this._highlight();
        } else if (e.key === 'Enter') {
            e.preventDefault();
            this._run(this.selected);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            this.close();
        }
    },

    _run(idx) {
        const item = this.filtered[idx];
        this.close();
        if (item && typeof item.run === 'function') {
            // Let the palette close before opening a modal, if any
            setTimeout(() => item.run(), 0);
        }
    },

    _escape(text) {
        const div = document.createElement('div');
        div.textContent = text == null ? '' : String(text);
        return div.innerHTML;
    },
};

window.Theme = Theme;
window.ModelPill = ModelPill;
window.StatusBar = StatusBar;
window.CommandPalette = CommandPalette;
