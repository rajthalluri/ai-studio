/**
 * Sessions panel: browse, resume, rename, and delete chat sessions.
 *
 * Desktop (>=920px): persistent left column; #open-sessions toggles the
 * .sessions-collapsed class on .app-container.
 * Mobile (<920px): fixed overlay toggled with .open plus backdrop.
 */
const SessionsView = {
    /**
     * Initialize panel wiring.
     */
    init() {
        const openBtn = document.getElementById('open-sessions');
        const panel = document.getElementById('sessions-panel');
        const backdrop = document.getElementById('sessions-backdrop');
        const appContainer = document.querySelector('.app-container');
        if (!openBtn || !panel || !appContainer) return;

        openBtn.addEventListener('click', () => this.toggle());

        const collapseBtn = panel.querySelector('[data-collapse-sessions]');
        if (collapseBtn) collapseBtn.addEventListener('click', () => this.toggle());
        if (backdrop) backdrop.addEventListener('click', () => this.close());

        const newChatBtn = document.getElementById('new-chat-btn');
        if (newChatBtn) {
            newChatBtn.addEventListener('click', () => {
                // Always open a fresh chat in a new tab; never replace the
                // current session in this tab.
                window.open(window.location.href, '_blank', 'noopener');
            });
        }

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.isMobile() && panel.classList.contains('open')) {
                this.close();
            }
        });

        // The panel is visible by default on desktop — load sessions up front
        this.load();
    },

    /**
     * Whether the panel behaves as a mobile overlay at this width.
     */
    isMobile() {
        return window.matchMedia('(max-width: 919px)').matches;
    },

    /**
     * Toggle the panel: collapse/expand on desktop, overlay on mobile.
     */
    toggle() {
        if (this.isMobile()) {
            const panel = document.getElementById('sessions-panel');
            if (panel && panel.classList.contains('open')) {
                this.close();
            } else {
                this.open();
            }
        } else {
            const appContainer = document.querySelector('.app-container');
            if (!appContainer) return;
            const collapsed = appContainer.classList.toggle('sessions-collapsed');
            // Refresh the list whenever the panel becomes visible again so
            // newly created/renamed sessions show up.
            if (!collapsed) this.load();
        }
    },

    /**
     * Open the mobile overlay and load sessions.
     */
    open() {
        const panel = document.getElementById('sessions-panel');
        const backdrop = document.getElementById('sessions-backdrop');
        if (panel) panel.classList.add('open');
        if (backdrop) backdrop.classList.add('open');
        this.load();
    },

    /**
     * Make the panel visible (desktop: un-collapse the persistent column).
     */
    showPanel() {
        const appContainer = document.querySelector('.app-container');
        if (appContainer) appContainer.classList.remove('sessions-collapsed');
    },

    /**
     * Called right after a new session is created from a chat message:
     * reveal the panel (desktop) and refresh the list so the new session
     * shows up immediately.
     */
    onSessionCreated() {
        if (!this.isMobile()) this.showPanel();
        this.load();
    },

    /**
     * Close the mobile overlay (no-op on desktop, where the panel is
     * controlled by the .sessions-collapsed class).
     */
    close() {
        const panel = document.getElementById('sessions-panel');
        const backdrop = document.getElementById('sessions-backdrop');
        if (panel) panel.classList.remove('open');
        if (backdrop) backdrop.classList.remove('open');
    },

    /**
     * Load and render the session list.
     */
    async load() {
        const list = document.getElementById('sessions-list');
        if (!list) return;
        list.innerHTML = '<div class="sessions-empty">Loading…</div>';

        let data;
        try {
            data = await API.listSessions();
        } catch (error) {
            list.innerHTML = `<div class="sessions-empty">${ChatView.escapeHtml(error.message || 'Failed to load sessions')}</div>`;
            return;
        }

        const sessions = data.sessions || [];
        if (sessions.length === 0) {
            list.innerHTML = '<div class="sessions-empty">No sessions yet. Start a chat to create one!</div>';
            return;
        }

        const pinned = sessions.filter((s) => s.pinned);
        const rest = sessions.filter((s) => !s.pinned);

        list.innerHTML = '';
        if (pinned.length > 0) {
            list.appendChild(this.renderSectionLabel('Pinned'));
            pinned.forEach((session) => {
                list.appendChild(this.renderItem(session));
            });
        }
        if (rest.length > 0) {
            if (pinned.length > 0) {
                list.appendChild(this.renderSectionLabel('Sessions'));
            }
            rest.forEach((session) => {
                list.appendChild(this.renderItem(session));
            });
        }

        // Scroll the active session into view so it is easy to find
        const activeEl = list.querySelector('.session-item.active');
        if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
    },

    /**
     * Small group label used to separate pinned sessions from the rest.
     */
    renderSectionLabel(label) {
        const el = document.createElement('div');
        el.className = 'sessions-section-label';
        el.textContent = label;
        return el;
    },

    /**
     * Render one session list item.
     */
    renderItem(session) {
        const item = document.createElement('div');
        item.className = 'session-item';
        if (session.pinned) item.classList.add('pinned');
        if (typeof ChatView !== 'undefined' && ChatView.currentSessionId === session.id) {
            item.classList.add('active');
        }
        item.dataset.sessionId = session.id;

        const timeAgo = this.relativeTime(session.updated_at || session.created_at);
        const count = session.message_count || 0;
        const model = session.model ? ChatView.escapeHtml(session.model) : 'default';

        item.innerHTML = `
            <div class="session-item-title">${ChatView.escapeHtml(session.title || 'New session')}</div>
            <div class="session-item-meta">
                <span class="provider-badge">${ChatView.escapeHtml(session.provider || '?')}</span>
                <span class="session-model">${model}</span>
                <span class="session-time">${timeAgo}</span>
            </div>
            <div class="session-item-count">${count} message${count === 1 ? '' : 's'}</div>
            <div class="session-actions">
                <button class="session-action-btn session-pin ${session.pinned ? 'active' : ''}" title="${session.pinned ? 'Unpin' : 'Pin to top'}">📌</button>
                <button class="session-action-btn session-fork" title="Fork — copy context into a new session">⑂</button>
                <button class="session-action-btn session-rename" title="Rename">✎</button>
                <button class="session-action-btn session-delete" title="Delete">🗑</button>
            </div>
        `;

        item.addEventListener('click', (e) => {
            if (e.target.closest('.session-action-btn')) return;
            this.resume(session.id);
        });

        item.querySelector('.session-pin').addEventListener('click', async (e) => {
            e.stopPropagation();
            try {
                await API.pinSession(session.id, !session.pinned);
                this.load();
            } catch (error) {
                showToast(error.message || 'Failed to update pin', 'error');
            }
        });

        item.querySelector('.session-fork').addEventListener('click', async (e) => {
            e.stopPropagation();
            try {
                const data = await API.forkSession(session.id);
                if (this.isMobile()) this.close();
                await ChatView.loadSession(data.session, data.messages || []);
                this.load();
            } catch (error) {
                showToast(error.message || 'Failed to fork session', 'error');
            }
        });

        item.querySelector('.session-rename').addEventListener('click', async (e) => {
            e.stopPropagation();
            const newTitle = prompt('Rename session:', session.title);
            if (newTitle === null) return;
            const title = newTitle.trim();
            if (!title) return;
            try {
                await API.renameSession(session.id, title);
                this.load();
                // Keep the browser tab title in sync if this is the open session
                if (ChatView.currentSessionId === session.id) {
                    ChatView.setPageTitle(title);
                }
            } catch (error) {
                showToast(error.message || 'Failed to rename session', 'error');
            }
        });

        item.querySelector('.session-delete').addEventListener('click', async (e) => {
            e.stopPropagation();
            if (!confirm(`Delete "${session.title}"? This cannot be undone.`)) return;
            try {
                await API.deleteSession(session.id);
                if (ChatView.currentSessionId === session.id) {
                    ChatView.newChat();
                }
                this.load();
            } catch (error) {
                showToast(error.message || 'Failed to delete session', 'error');
            }
        });

        return item;
    },

    /**
     * Load a session and hand it to ChatView.
     */
    async resume(sessionId) {
        try {
            const data = await API.getSession(sessionId);
            if (this.isMobile()) this.close();
            await ChatView.loadSession(data.session, data.messages || []);
            this.setActive(sessionId);
        } catch (error) {
            showToast(error.message || 'Failed to load session', 'error');
        }
    },

    /**
     * Move the highlight (and scroll position) to a session in the list.
     */
    setActive(sessionId) {
        const list = document.getElementById('sessions-list');
        if (!list || !sessionId) return;
        list.querySelectorAll('.session-item.active').forEach((el) => el.classList.remove('active'));
        const target = list.querySelector(`.session-item[data-session-id="${sessionId}"]`);
        if (target) {
            target.classList.add('active');
            target.scrollIntoView({ block: 'nearest' });
        }
    },

    /**
     * Format an ISO timestamp as a relative time string.
     */
    relativeTime(iso) {
        if (!iso) return '';
        const then = new Date(iso).getTime();
        if (isNaN(then)) return '';
        const seconds = Math.max(0, Math.floor((Date.now() - then) / 1000));
        if (seconds < 60) return 'just now';
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) return `${minutes}m ago`;
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return `${hours}h ago`;
        const days = Math.floor(hours / 24);
        return `${days}d ago`;
    },
};

window.SessionsView = SessionsView;
