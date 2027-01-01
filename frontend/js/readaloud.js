/**
 * Read-aloud playback for chat responses.
 *
 * Speaks assistant messages through the local oMLX Kokoro TTS endpoint
 * (POST /api/audio/speak). Playback UI is a mini-player pill rendered
 * inside the message being read (see ChatView.renderMessages):
 * pause/resume, stop, previous/next, voice selection, and speech rate.
 * Supports starting mid-message from a text selection offset.
 */
const ReadAloud = {
    // Queue of assistant-message indices (into ChatView.messages)
    queue: [],
    pos: -1,
    isActive: false,
    isPaused: false,
    // Playback state for the mini-player label: 'loading' | 'playing' | 'paused'
    state: 'loading',
    // Character offset into the first message's speech text (for
    // "read from here" on a text selection); 0 = start of the message
    _startOffset: 0,

    // User preferences (persisted in localStorage)
    voices: [],
    voice: 'af_heart',
    speed: 1.0,
    autoRead: false,

    audio: null,
    _objectUrl: null,
    _loadSeq: 0,

    /**
     * Initialize read-aloud preferences, voice catalog, and the
     * voice/speed settings popover (anchored to the mini-player gear).
     */
    init() {
        this.voice = localStorage.getItem('ra_voice') || this.voice;
        const storedSpeed = parseFloat(localStorage.getItem('ra_speed'));
        if (storedSpeed >= 0.5 && storedSpeed <= 2) this.speed = storedSpeed;
        this.autoRead = localStorage.getItem('ra_auto') === '1';

        const voiceSelect = document.getElementById('ra-voice');
        if (voiceSelect) {
            voiceSelect.addEventListener('change', () => {
                this.voice = voiceSelect.value;
                localStorage.setItem('ra_voice', this.voice);
                this._applySettingsChange();
            });
        }

        const speedSelect = document.getElementById('ra-speed');
        if (speedSelect) {
            speedSelect.value = String(this.speed);
            speedSelect.addEventListener('change', () => {
                this.speed = parseFloat(speedSelect.value);
                localStorage.setItem('ra_speed', String(this.speed));
                this._applySettingsChange();
            });
        }

        const autoReadBox = document.getElementById('ra-autoread');
        if (autoReadBox) {
            autoReadBox.checked = this.autoRead;
            autoReadBox.addEventListener('change', () => {
                this.autoRead = autoReadBox.checked;
                localStorage.setItem('ra_auto', this.autoRead ? '1' : '0');
            });
        }

        // Close the settings popover when clicking elsewhere
        document.addEventListener('click', (e) => {
            const pop = document.getElementById('ra-settings-pop');
            if (pop && pop.classList.contains('open') && !pop.contains(e.target)) {
                this.toggleSettings(false);
            }
        });

        this.loadVoices();
    },

    /**
     * Load the Kokoro voice catalog from the backend.
     */
    async loadVoices() {
        try {
            const response = await fetch('/api/tts/voices');
            if (!response.ok) throw new Error('HTTP ' + response.status);
            const data = await response.json();
            this.voices = data.voices || [];
            if (data.default_voice && !this.voices.some((v) => v.id === this.voice)) {
                // keep stored preference, but fall back if unknown
            }
            if (!this.voices.some((v) => v.id === this.voice) && this.voices.length) {
                this.voice = data.default_voice || this.voices[0].id;
            }
        } catch (error) {
            this.voices = [];
        }
        this._renderVoiceOptions();
    },

    /**
     * Populate the voice <select>, grouped by language.
     */
    _renderVoiceOptions() {
        const select = document.getElementById('ra-voice');
        if (!select) return;

        const groups = new Map();
        this.voices.forEach((v) => {
            if (!groups.has(v.language)) groups.set(v.language, []);
            groups.get(v.language).push(v);
        });

        select.innerHTML = '';
        groups.forEach((voices, language) => {
            const optgroup = document.createElement('optgroup');
            optgroup.label = language;
            voices.forEach((v) => {
                const option = document.createElement('option');
                option.value = v.id;
                option.textContent = `${v.name} (${v.gender === 'Female' ? 'F' : 'M'})`;
                optgroup.appendChild(option);
            });
            select.appendChild(optgroup);
        });

        if (this.voices.some((v) => v.id === this.voice)) {
            select.value = this.voice;
        }
    },

    /**
     * Toggle the voice/speed settings popover.
     */
    toggleSettings(force) {
        const pop = document.getElementById('ra-settings-pop');
        if (!pop) return;
        const open = typeof force === 'boolean' ? force : !pop.classList.contains('open');
        pop.classList.toggle('open', open);
        if (open && this._settingsAnchor) {
            this._positionSettingsPop();
        }
    },

    /**
     * Toggle the settings popover, anchored to the given element
     * (the mini-player gear button).
     */
    toggleSettingsAt(anchorEl) {
        this._settingsAnchor = anchorEl;
        const pop = document.getElementById('ra-settings-pop');
        if (pop && pop.classList.contains('open') && this._settingsAnchor === anchorEl) {
            this.toggleSettings(false);
            return;
        }
        this.toggleSettings(true);
    },

    /**
     * Position the settings popover above (or below, if near the top)
     * the anchor element.
     */
    _positionSettingsPop() {
        const pop = document.getElementById('ra-settings-pop');
        const anchor = this._settingsAnchor;
        if (!pop || !anchor) return;
        const rect = anchor.getBoundingClientRect();
        const popRect = pop.getBoundingClientRect();
        let left = rect.left + rect.width / 2 - popRect.width / 2;
        left = Math.max(10, Math.min(left, window.innerWidth - popRect.width - 10));
        let top = rect.top - popRect.height - 10;
        if (top < 10) top = rect.bottom + 10;
        pop.style.left = left + 'px';
        pop.style.top = top + 'px';
    },

    /**
     * Voice/speed changed: if playback is running, re-generate the current
     * segment so the change takes effect immediately.
     */
    _applySettingsChange() {
        if (!this.isActive) return;
        this._teardownAudio();
        this._playCurrent();
    },

    // ------------------------------------------------------------------
    // Public playback API
    // ------------------------------------------------------------------

    /**
     * Speak a single assistant message from its beginning.
     */
    readMessage(index) {
        this.start([index], 0);
    },

    /**
     * Speak a message starting from a user text selection inside it.
     * Reads from the selected passage through the end of the response.
     */
    readFromSelection(index, selectedText) {
        const msg = ChatView.messages[index];
        if (!msg || msg.role !== 'assistant') return;
        const full = this._speechText(msg.content);
        if (!full) return;
        const offset = this._findSpeechOffset(full, selectedText);
        this.start([index], offset);
    },

    /**
     * Speak this assistant message and every assistant response after it.
     */
    readFrom(index) {
        const indices = [];
        for (let i = index; i < ChatView.messages.length; i++) {
            if (ChatView.messages[i].role === 'assistant') indices.push(i);
        }
        this.start(indices);
    },

    /**
     * Speak every assistant response in the conversation.
     */
    readAll() {
        const indices = [];
        ChatView.messages.forEach((m, i) => {
            if (m.role === 'assistant') indices.push(i);
        });
        this.start(indices);
    },

    /**
     * Start playback over the given message indices.
     * `startOffset` is a character offset into the first message's
     * speech text (used by "read from here" on a selection).
     */
    start(indices, startOffset = 0) {
        const playable = (indices || []).filter((i) => {
            const msg = ChatView.messages[i];
            return msg && msg.role === 'assistant' && this._speechText(msg.content);
        });
        if (!playable.length) {
            if (typeof showToast === 'function') {
                showToast('No readable AI response found', 'info');
            }
            return;
        }

        this.stopAudio();
        this.queue = playable;
        this.pos = 0;
        this.isActive = true;
        this.isPaused = false;
        this._startOffset = Math.max(0, Number(startOffset) || 0);
        this.state = 'loading';
        this._refreshUI();
        this._playCurrent();
    },

    /**
     * Pause or resume playback. Also handles pausing while a speech
     * request is still loading (the in-flight request is discarded).
     */
    togglePause() {
        if (!this.isActive) return;
        if (this.audio && !this.audio.paused) {
            this.audio.pause();
            this.isPaused = true;
            this.state = 'paused';
        } else if (this.audio && this.audio.paused) {
            this.audio.play();
            this.isPaused = false;
            this.state = 'playing';
        } else if (!this.isPaused) {
            // Segment still loading — discard the request and pause
            this._loadSeq++;
            this.isPaused = true;
            this.state = 'paused';
        } else {
            // Paused while loading — resume playback
            this.isPaused = false;
            this.state = 'loading';
            this._playCurrent();
        }
        this._refreshUI();
    },

    /**
     * Stop playback entirely and remove the mini-player.
     */
    stop() {
        this.isActive = false;
        this.isPaused = false;
        this.queue = [];
        this.pos = -1;
        this._startOffset = 0;
        this._loadSeq++; // invalidate any in-flight speech request
        this.stopAudio();
        this._highlight(null);
        this._refreshUI();
    },

    /**
     * Jump to the previous / next message in the queue.
     */
    step(delta) {
        if (!this.isActive) return;
        const next = this.pos + delta;
        if (next < 0 || next >= this.queue.length) return;
        this.pos = next;
        this.isPaused = false;
        this.stopAudio();
        this._playCurrent();
    },

    /**
     * Called automatically when a new assistant response finishes
     * streaming, if auto-read is enabled.
     */
    maybeAutoRead() {
        if (!this.autoRead) return;
        const last = ChatView.messages.length - 1;
        if (last >= 0 && ChatView.messages[last].role === 'assistant') {
            this.start([last]);
        }
    },

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    /**
     * Generate and play the audio for the current queue position.
     */
    async _playCurrent() {
        if (!this.isActive) return;
        if (this.pos >= this.queue.length) {
            this.stop();
            if (typeof showToast === 'function') showToast('Finished reading', 'info');
            return;
        }

        const msgIndex = this.queue[this.pos];
        const msg = ChatView.messages[msgIndex];
        let text = msg ? this._speechText(msg.content) : '';
        if (text && this.pos === 0 && this._startOffset > 0) {
            text = text.slice(this._startOffset);
        }
        if (!text) {
            this.pos++;
            return this._playCurrent();
        }

        const seq = ++this._loadSeq;
        this._highlight(msgIndex);
        this.state = 'loading';
        this._refreshUI();

        try {
            const response = await fetch('/api/audio/speak', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    text,
                    voice: this.voice,
                    speed: this.speed,
                    format: 'wav',
                }),
            });
            if (!response.ok) throw new Error('Speech generation failed (HTTP ' + response.status + ')');
            const blob = await response.blob();
            if (seq !== this._loadSeq || !this.isActive) return;
            this._playBlob(blob);
        } catch (error) {
            if (seq !== this._loadSeq || !this.isActive) return;
            if (typeof showToast === 'function') {
                showToast('Read aloud failed: ' + (error.message || error), 'error');
            }
            this.stop();
        }
    },

    /**
     * Wire up an <audio> element for a generated blob and start playback.
     */
    _playBlob(blob) {
        this.stopAudio();
        this._objectUrl = URL.createObjectURL(blob);
        const audio = new Audio(this._objectUrl);
        this.audio = audio;

        audio.addEventListener('ended', () => {
            if (this.audio !== audio) return;
            this.audio = null;
            this._releaseObjectUrl();
            this.pos++;
            this._playCurrent();
        });
        audio.addEventListener('error', () => {
            if (this.audio !== audio) return;
            this.audio = null;
            this._releaseObjectUrl();
            // Skip the broken segment and continue with the next one
            this.pos++;
            this._playCurrent();
        });

        this.state = 'playing';
        this._refreshUI();
        audio.play().catch(() => {
            this.isPaused = true;
            this.state = 'paused';
            this._refreshUI();
        });
    },

    /**
     * Pause and release the current audio element.
     */
    stopAudio() {
        if (this.audio) {
            this.audio.pause();
            this.audio = null;
        }
        this._releaseObjectUrl();
    },

    _releaseObjectUrl() {
        if (this._objectUrl) {
            URL.revokeObjectURL(this._objectUrl);
            this._objectUrl = null;
        }
    },

    /**
     * Locate where a DOM selection starts inside the speech-friendly text
     * of a message, so "read from here" can begin at the selected passage.
     * Returns a character offset, or 0 when the selection can't be matched.
     */
    _findSpeechOffset(speechText, selectedText) {
        const normalize = (s) => String(s).replace(/\s+/g, ' ').trim();
        const sel = normalize(selectedText);
        if (!sel) return 0;

        // Exact (whitespace-normalized) match first
        let idx = speechText.indexOf(sel);
        if (idx !== -1) return idx;

        // Selection may span formatting that collapsed differently —
        // try its leading chunk, then its first few words
        const head = sel.slice(0, 80);
        idx = speechText.indexOf(head);
        if (idx !== -1) return idx;

        const words = sel.split(' ').filter(Boolean).slice(0, 6).join(' ');
        if (words) {
            idx = speechText.indexOf(words);
            if (idx !== -1) return idx;
        }
        return 0;
    },

    /**
     * Convert markdown to plain speech-friendly text.
     */
    _speechText(markdown) {
        if (!markdown) return '';
        let text = String(markdown);
        text = text.replace(/```[\s\S]*?```/g, ' ');            // code / mermaid blocks
        text = text.replace(/`([^`]*)`/g, '$1');                 // inline code
        text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');       // images
        text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');     // links -> link text
        text = text.replace(/https?:\/\/\S+/g, ' ');             // bare URLs
        text = text.replace(/^#{1,6}\s+/gm, '');                 // heading markers
        text = text.replace(/^\s*[-*+]\s+/gm, '');               // list bullets
        text = text.replace(/[*_~>|]/g, ' ');                    // emphasis/table markers
        text = text.replace(/\s+/g, ' ').trim();
        return text;
    },

    /**
     * Highlight the message currently being read and scroll it into view.
     */
    _highlight(msgIndex) {
        document.querySelectorAll('.message.speaking').forEach((el) => {
            el.classList.remove('speaking');
        });
        if (msgIndex === null || msgIndex === undefined) return;
        const content = document.querySelector(
            `.message-content[data-message-index="${msgIndex}"]`
        );
        if (content) {
            const message = content.closest('.message');
            if (message) {
                message.classList.add('speaking');
                message.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }
        }
    },

    /**
     * Re-render the message list so the mini-player reflects the current
     * playback state. Skipped during streaming, where renderMessages is
     * already called on its own timer and reads this state directly.
     */
    _refreshUI() {
        if (typeof ChatView === 'undefined' || ChatView.isStreaming) return;
        ChatView.renderMessages({ scrollToBottom: false });
    },

    playIconSvg: `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
            <polygon points="6 3 20 12 6 21 6 3"/>
        </svg>`,

    pauseIconSvg: `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
            <rect x="5" y="4" width="5" height="16" rx="1.5"/>
            <rect x="14" y="4" width="5" height="16" rx="1.5"/>
        </svg>`,
};
