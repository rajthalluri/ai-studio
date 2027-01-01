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

        // Client-side title search
        const searchInput = document.getElementById('sessions-search');
        if (searchInput) {
            searchInput.addEventListener('input', () => this._filter(searchInput.value));
        }

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                this.closeMenus();
                if (this.isMobile() && panel.classList.contains('open')) {
                    this.close();
                }
            }
        });

        // Clicking anywhere outside an open row menu closes it; scrolling
        // would detach a fixed-position menu from its row, so close it too.
        document.addEventListener('click', () => this.closeMenus());
        document.addEventListener('scroll', () => this.closeMenus(), true);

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

        // Group unpinned sessions by recency: Today / Yesterday / This
        // Week / Older, matching the rail design.
        const groups = [
            ['Today', []],
            ['Yesterday', []],
            ['This Week', []],
            ['Older', []],
        ];
        const now = new Date();
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
        const weekAgo = startOfToday - 6 * 24 * 60 * 60 * 1000;
        rest.forEach((session) => {
            const ts = new Date(session.updated_at || session.created_at || 0).getTime();
            if (ts >= startOfToday) groups[0][1].push(session);
            else if (ts >= startOfYesterday) groups[1][1].push(session);
            else if (ts >= weekAgo) groups[2][1].push(session);
            else groups[3][1].push(session);
        });
        groups.forEach(([label, items]) => {
            if (items.length === 0) return;
            list.appendChild(this.renderSectionLabel(label));
            items.forEach((session) => list.appendChild(this.renderItem(session)));
        });

        // Scroll the active session into view so it is easy to find
        const activeEl = list.querySelector('.session-item.active');
        if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });

        // Re-apply any active search filter to the freshly rendered list
        const searchInput = document.getElementById('sessions-search');
        this._filter(searchInput ? searchInput.value : '');
    },

    /**
     * Show only sessions whose title matches the search text (case
     * insensitive, empty query shows everything).
     */
    _filter(query) {
        const list = document.getElementById('sessions-list');
        if (!list) return;
        const q = (query || '').trim().toLowerCase();
        list.querySelectorAll('.session-item').forEach((item) => {
            const title = (item.dataset.title || '').toLowerCase();
            item.style.display = !q || title.includes(q) ? '' : 'none';
        });
        // Hide section labels whose section is now empty
        list.querySelectorAll('.sessions-section-label').forEach((label) => {
            let el = label.nextElementSibling;
            let anyVisible = false;
            while (el && !el.classList.contains('sessions-section-label')) {
                if (el.classList.contains('session-item') && el.style.display !== 'none') {
                    anyVisible = true;
                    break;
                }
                el = el.nextElementSibling;
            }
            label.style.display = anyVisible ? '' : 'none';
        });
    },

    /**
     * Close any open session row menu.
     */
    closeMenus() {
        document.querySelectorAll('.session-menu.open').forEach((menu) => {
            menu.classList.remove('open');
        });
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
        item.dataset.title = (session.title || 'New session').toLowerCase();

        const timeAgo = this.relativeTime(session.updated_at || session.created_at);
        const count = session.message_count || 0;

        // Provider / model / message count stay available via the tooltip
        // now that rows are a single line.
        item.title = [session.provider || '?', session.model || 'default', `${count} message${count === 1 ? '' : 's'}`].join(' · ');

        item.innerHTML = `
            <div class="session-item-title">${ChatView.escapeHtml(session.title || 'New session')}</div>
            <span class="session-item-time">${timeAgo}</span>
            <button class="session-more-btn" title="Session options" aria-haspopup="true">⋯</button>
            <div class="session-menu" role="menu">
                <button class="session-menu-item session-pin" role="menuitem">${session.pinned ? '📌 Unpin' : '📌 Pin to top'}</button>
                <button class="session-menu-item session-fork" role="menuitem">⑂ Fork session</button>
                <button class="session-menu-item session-rename" role="menuitem">✎ Rename</button>
                <button class="session-menu-item session-delete" role="menuitem">🗑 Delete</button>
            </div>
        `;

        const moreBtn = item.querySelector('.session-more-btn');
        const menu = item.querySelector('.session-menu');
        moreBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const wasOpen = menu.classList.contains('open');
            this.closeMenus();
            if (wasOpen) return;
            // Fixed-position so the dropdown is never clipped by the list.
            const rect = moreBtn.getBoundingClientRect();
            menu.style.top = `${rect.bottom + 4}px`;
            menu.style.right = `${window.innerWidth - rect.right}px`;
            menu.style.visibility = 'hidden';
            menu.classList.add('open');
            const menuRect = menu.getBoundingClientRect();
            if (menuRect.bottom > window.innerHeight - 8) {
                menu.style.top = `${Math.max(8, rect.top - menuRect.height - 4)}px`;
            }
            menu.style.visibility = '';
        });
        menu.addEventListener('click', (e) => e.stopPropagation());

        item.addEventListener('click', (e) => {
            if (e.target.closest('.session-more-btn, .session-menu')) return;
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
        if (seconds < 60) return 'now';
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) return `${minutes}m`;
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return `${hours}h`;
        const days = Math.floor(hours / 24);
        if (days < 7) return `${days}d`;
        const weeks = Math.floor(days / 7);
        if (weeks < 5) return `${weeks}w`;
        return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    },
};

window.SessionsView = SessionsView;
