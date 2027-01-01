/**
 * Chat view logic.
 */
const ChatView = {
    messages: [],
    isStreaming: false,
    currentSessionId: null,
    welcomeHtml: '',
    attachments: [],
    pendingImages: [],
    _abortController: null,
    _audioCtx: null,
    _captureNode: null,
    _pcmChunks: [],
    _sourceRate: 0,
    _streamTimer: null,
    _streamedText: '',
    _dictationPrefix: '',
    _transcribeBusy: false,
    _micStream: null,
    isRecording: false,
    _stickToBottom: true,
    _slashOpen: false,
    _slashIndex: 0,

    sendIconSvg: `
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="12" y1="19" x2="12" y2="5"/>
            <polyline points="5 12 12 5 19 12"/>
        </svg>`,

    stopIconSvg: `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
            <rect x="6" y="6" width="12" height="12" rx="2.5"/>
        </svg>`,

    userAvatarSvg: `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/>
            <circle cx="12" cy="7" r="4"/>
        </svg>`,

    aiAvatarSvg: `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 8V4H8"/>
            <rect width="16" height="12" x="4" y="8" rx="2"/>
            <path d="M2 14h2"/>
            <path d="M20 14h2"/>
            <path d="M15 13v2"/>
            <path d="M9 13v2"/>
        </svg>`,

    /**
     * Initialize the chat view.
     */
    init() {
        if (typeof Render !== 'undefined') Render.init();

        const input = document.getElementById('chat-input');
        const sendBtn = document.getElementById('send-btn');

        // Send on Enter (without Shift); the slash-command menu takes
        // priority for arrows/Enter while it is open.
        input.addEventListener('keydown', (e) => {
            if (this._slashOpen && this._slashKey(e)) return;
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                this.sendMessage();
            }
        });

        // Slash-command menu ("/voice", "/image", "/doc", "/read")
        this._initSlashMenu();

        // Auto-resize textarea
        input.addEventListener('input', () => {
            input.style.height = 'auto';
            input.style.height = Math.min(input.scrollHeight, 200) + 'px';
        });

        // Pasted images (right-click > Copy Image, screenshots, etc.)
        input.addEventListener('paste', (e) => this.handlePaste(e));

        sendBtn.addEventListener('click', () => {
            if (this.isStreaming) {
                this.stopGeneration();
            } else {
                this.sendMessage();
            }
        });

        // Voice dictation via the oMLX Whisper STT endpoint
        const micBtn = document.getElementById('mic-btn');
        if (micBtn) {
            micBtn.addEventListener('click', () => this.toggleRecording());
        }

        // Remember the welcome markup so newChat() can restore it
        const container = document.getElementById('chat-messages');
        const welcome = container ? container.querySelector('.welcome-message') : null;
        if (welcome) {
            this.welcomeHtml = welcome.outerHTML;
        }

        // Scroll tracking: remember whether the user is near the bottom so
        // streaming updates never yank them away, and surface the
        // "Jump to latest" pill when they scroll up.
        if (container) {
            container.addEventListener('scroll', () => this._handleScroll(container));
        }
        const jumpPill = document.getElementById('jump-pill');
        if (jumpPill && container) {
            jumpPill.addEventListener('click', () => {
                this._stickToBottom = true;
                container.scrollTop = container.scrollHeight;
                jumpPill.classList.remove('show');
            });
        }

        // Message action buttons (copy / read aloud / export) and the
        // in-message mini-player (event delegation survives the frequent
        // re-renders during streaming)
        if (container) {
            container.addEventListener('click', (e) => {
                // Turn actions on the latest assistant response:
                // regenerate / edit & resend / branch
                const turnBtn = e.target.closest('[data-turn-action]');
                if (turnBtn) {
                    e.stopPropagation();
                    const action = turnBtn.dataset.turnAction;
                    if (action === 'regenerate') this.regenerate();
                    else if (action === 'edit-last') this.editLast();
                    else if (action === 'branch') this.branchCurrent();
                    return;
                }

                // Mini-player controls on the message being read
                const playerBtn = e.target.closest('[data-player]');
                if (playerBtn && typeof ReadAloud !== 'undefined') {
                    e.stopPropagation();
                    const act = playerBtn.dataset.player;
                    if (act === 'toggle') ReadAloud.togglePause();
                    else if (act === 'stop') ReadAloud.stop();
                    else if (act === 'prev') ReadAloud.step(-1);
                    else if (act === 'next') ReadAloud.step(1);
                    else if (act === 'gear') ReadAloud.toggleSettingsAt(playerBtn);
                    return;
                }

                // Export dropdown toggle
                const menuBtn = e.target.closest('[data-export-menu]');
                if (menuBtn) {
                    e.stopPropagation();
                    const wrap = menuBtn.closest('.msg-export-wrap');
                    const wasOpen = wrap.classList.contains('open');
                    this._closeExportMenus();
                    if (!wasOpen) wrap.classList.add('open');
                    return;
                }

                // Export dropdown items
                const exportItem = e.target.closest('[data-export]');
                if (exportItem) {
                    if (exportItem.dataset.export === 'pdf') {
                        this.exportPdf([Number(exportItem.dataset.index)]);
                    } else if (exportItem.dataset.export === 'all') {
                        const indices = [];
                        this.messages.forEach((m, i) => {
                            if (m.role === 'assistant') indices.push(i);
                        });
                        this.exportPdf(indices);
                    }
                    return;
                }

                // Read aloud (pill row)
                const btn = e.target.closest('[data-read]');
                if (!btn || typeof ReadAloud === 'undefined') return;
                const index = Number(btn.dataset.index);
                ReadAloud.readMessage(index);
                return;
            });

            // Copy buttons (separate listener to keep the read handler simple)
            container.addEventListener('click', (e) => {
                const copyBtn = e.target.closest('[data-copy]');
                if (!copyBtn) return;
                const msg = this.messages[Number(copyBtn.dataset.index)];
                if (msg && navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(msg.content).then(() => {
                        if (typeof showToast === 'function') showToast('Response copied', 'success');
                    }).catch(() => {});
                }
            });

            // Close export menus on any outside click
            document.addEventListener('click', () => this._closeExportMenus());
        }

        // Floating selection toolbar ("read from here", "ask about this")
        if (typeof SelectionBar !== 'undefined') SelectionBar.init();

        // Initialize read-aloud preferences and voice catalog
        if (typeof ReadAloud !== 'undefined') ReadAloud.init();
    },

    /**
     * Start a fresh chat (clears messages and any active session).
     */
    newChat() {
        this.messages = [];
        this.currentSessionId = null;
        this._stickToBottom = true;
        const jumpPill = document.getElementById('jump-pill');
        if (jumpPill) jumpPill.classList.remove('show');
        this.setPageTitle(null);
        this.updateHeroMode();
        if (typeof ReadAloud !== 'undefined') ReadAloud.stop();
        if (this._abortController) {
            this._abortController.abort();
            this._abortController = null;
        }
        this.isStreaming = false;
        this.setStreamingUI(false);
        this.attachments = [];
        this.pendingImages = [];
        this.renderAttachments();
        const container = document.getElementById('chat-messages');
        if (container) {
            container.innerHTML = this.welcomeHtml || '';
        }
    },

    /**
     * Toggle the centered "hero" layout: while the chat is empty the
     * welcome card and composer sit centered in the viewport; once a
     * conversation exists the composer returns to its bottom dock.
     */
    updateHeroMode() {
        const container = document.getElementById('chat-container');
        if (container) {
            container.classList.toggle('hero-mode', this.messages.length === 0);
        }
    },

    /**
     * Reflect the open session in the browser tab title: the session label
     * when a session is open, otherwise the app name.
     */
    setPageTitle(title) {
        const label = title && title.trim() ? title.trim() : 'AI Studio';
        document.title = label;
    },

    /**
     * Load a persisted session into the chat view.
     */
    async loadSession(session, messages) {
        this.messages = messages
            .filter((m) => m.role !== 'system')
            .map((m) => ({ role: m.role, content: m.content }));
        this.currentSessionId = session.id;
        this.setPageTitle(session.title);
        if (typeof ReadAloud !== 'undefined') ReadAloud.stop();

        const container = document.getElementById('chat-messages');
        if (container && this.welcomeHtml) {
            container.innerHTML = this.welcomeHtml;
        }
        this.renderMessages();

        // Switch provider (triggers model loading) then restore the model
        const providerSelect = document.getElementById('provider-select');
        if (providerSelect && session.provider && providerSelect.value !== session.provider) {
            providerSelect.value = session.provider;
            providerSelect.dispatchEvent(new Event('change'));
        }
        if (session.model) {
            await App.loadModels();
            const modelSelect = document.getElementById('model-select');
            if (modelSelect) {
                const option = Array.from(modelSelect.options).find((o) => o.value === session.model);
                if (option) modelSelect.value = session.model;
            }
        }
    },

    /**
     * Toggle voice dictation: start or stop recording from the microphone.
     */
    toggleRecording() {
        if (this.isRecording) {
            this.stopRecording();
        } else {
            this.startRecording();
        }
    },

    /**
     * Start recording from the microphone with live streaming
     * transcription: raw PCM is captured continuously and re-transcribed
     * every few seconds so text appears in the chat box in real time.
     */
    async startRecording() {
        const micBtn = document.getElementById('mic-btn');
        try {
            this._micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (err) {
            showToast('Microphone access denied: ' + err.message, 'error');
            return;
        }

        this._pcmChunks = [];
        this._streamedText = '';
        this._transcribeBusy = false;
        const input = document.getElementById('chat-input');
        this._dictationPrefix = (input.value || '').trim();

        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this._audioCtx = new AudioCtx();
        this._sourceRate = this._audioCtx.sampleRate;

        const source = this._audioCtx.createMediaStreamSource(this._micStream);
        this._captureNode = this._audioCtx.createScriptProcessor(4096, 1, 1);
        this._captureNode.onaudioprocess = (e) => {
            this._pcmChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
        };
        // Route through a zero-gain node so the audio graph keeps
        // processing without playing the microphone back.
        const silentGain = this._audioCtx.createGain();
        silentGain.gain.value = 0;
        source.connect(this._captureNode);
        this._captureNode.connect(silentGain);
        silentGain.connect(this._audioCtx.destination);

        // Transcribe the audio accumulated so far every few seconds.
        this._streamTimer = setInterval(() => this._streamTranscribe(), 3000);

        this.isRecording = true;
        micBtn.classList.add('recording');
        micBtn.title = 'Stop dictation';
        showToast('Listening… your words appear live in the chat box', 'info');
    },

    /**
     * Stop recording, release the microphone, and run a final
     * transcription pass over everything that was said.
     */
    stopRecording() {
        if (this._streamTimer) {
            clearInterval(this._streamTimer);
            this._streamTimer = null;
        }
        if (this._captureNode) {
            this._captureNode.onaudioprocess = null;
            this._captureNode.disconnect();
            this._captureNode = null;
        }
        if (this._micStream) {
            this._micStream.getTracks().forEach((t) => t.stop());
            this._micStream = null;
        }
        if (this._audioCtx) {
            this._audioCtx.close();
            this._audioCtx = null;
        }
        this.isRecording = false;
        const micBtn = document.getElementById('mic-btn');
        micBtn.classList.remove('recording');
        micBtn.title = 'Dictate a voice message';
        this._finalizeDictation();
    },

    /**
     * Concatenate all captured PCM chunks into one Float32Array.
     */
    _concatPcm() {
        if (!this._pcmChunks.length) return null;
        let total = 0;
        for (const chunk of this._pcmChunks) total += chunk.length;
        const out = new Float32Array(total);
        let offset = 0;
        for (const chunk of this._pcmChunks) {
            out.set(chunk, offset);
            offset += chunk.length;
        }
        return out;
    },

    /**
     * Transcribe the audio captured so far and update the chat input
     * live. Skips ticks while a previous request is still in flight.
     */
    _streamTranscribe() {
        if (this._transcribeBusy) return;
        const raw = this._concatPcm();
        if (!raw || raw.length < this._sourceRate * 0.5) return;

        this._transcribeBusy = true;
        const formData = new FormData();
        formData.append(
            'audio',
            this._buildWav(this._resample(raw, this._sourceRate, 16000), 16000),
            'dictation.wav'
        );
        fetch('/api/audio/transcribe', { method: 'POST', body: formData })
            .then((response) => response.json())
            .then((data) => {
                if (data.status === 'success' && !data.error) {
                    this._streamedText = (data.result || '').trim();
                    this._applyDictationText();
                }
            })
            .catch(() => {
                // Keep the previous text; retry on the next tick.
            })
            .finally(() => {
                this._transcribeBusy = false;
            });
    },

    /**
     * Final transcription pass over the full recording when the mic
     * is stopped, replacing the streamed draft text.
     */
    async _finalizeDictation() {
        const raw = this._concatPcm();
        this._pcmChunks = [];
        if (!raw || raw.length < this._sourceRate * 0.3) return;

        const micBtn = document.getElementById('mic-btn');
        micBtn.classList.add('transcribing');
        try {
            const formData = new FormData();
            formData.append(
                'audio',
                this._buildWav(this._resample(raw, this._sourceRate, 16000), 16000),
                'dictation.wav'
            );
            const response = await fetch('/api/audio/transcribe', {
                method: 'POST',
                body: formData,
            });
            const data = await response.json();
            if (!response.ok || data.error || data.status !== 'success') {
                throw new Error(data.detail || data.error || 'Transcription failed');
            }
            const text = (data.result || '').trim();
            if (text) this._streamedText = text;
            this._applyDictationText();
        } catch (err) {
            showToast('Transcription failed: ' + err.message, 'error');
        } finally {
            micBtn.classList.remove('transcribing');
        }
    },

    /**
     * Write the dictated text into the chat input, preserving any
     * text that was already there before dictation started.
     */
    _applyDictationText() {
        const input = document.getElementById('chat-input');
        input.value = [this._dictationPrefix, this._streamedText]
            .filter(Boolean)
            .join(' ');
        input.dispatchEvent(new Event('input'));
        input.focus();
    },

    /**
     * Resample mono Float32 audio from one sample rate to another.
     */
    _resample(samples, fromRate, toRate) {
        if (fromRate === toRate) return samples;
        const ratio = fromRate / toRate;
        const outLength = Math.floor(samples.length / ratio);
        const out = new Float32Array(outLength);
        for (let i = 0; i < outLength; i++) {
            const pos = i * ratio;
            const idx = Math.floor(pos);
            const frac = pos - idx;
            const a = samples[idx];
            const b = samples[Math.min(idx + 1, samples.length - 1)];
            out[i] = a + (b - a) * frac;
        }
        return out;
    },

    /**
     * Encode mono Float32 samples as a 16-bit PCM WAV blob. Whisper's
     * server-side decoder handles WAV natively, so no ffmpeg is required
     * on the server for browser recordings.
     */
    _buildWav(samples, sampleRate) {
        if (!sampleRate || sampleRate <= 0) sampleRate = 16000;
        const dataSize = samples.length * 2;
        const buffer = new ArrayBuffer(44 + dataSize);
        const view = new DataView(buffer);
        const writeString = (offset, str) => {
            for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
        };
        writeString(0, 'RIFF');
        view.setUint32(4, 36 + dataSize, true);
        writeString(8, 'WAVE');
        writeString(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        writeString(36, 'data');
        view.setUint32(40, dataSize, true);
        let offset = 44;
        for (let i = 0; i < samples.length; i++) {
            const s = Math.max(-1, Math.min(1, samples[i]));
            view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
            offset += 2;
        }
        return new Blob([buffer], { type: 'audio/wav' });
    },

    /**
     * Send a message.
     */
    async sendMessage() {
        const input = document.getElementById('chat-input');
        const content = input.value.trim();
        const pendingAttachments = this.attachments.slice();
        const pendingImageUrls = this.pendingImages.map((image) => image.dataUrl);

        if ((!content && !pendingAttachments.length && !pendingImageUrls.length) || this.isStreaming) return;

        // Hide welcome message
        const welcome = document.querySelector('.welcome-message');
        if (welcome) {
            welcome.style.display = 'none';
        }

        // Add user message
        this.addMessage(
            'user',
            content || (pendingImageUrls.length ? 'Please analyze the attached image(s).' : 'Please analyze the attached file(s).'),
            pendingAttachments,
            this.pendingImages.slice()
        );
        input.value = '';
        input.style.height = 'auto';

        // Clear the composer attachments; they belong to this message only
        this.attachments = [];
        this.pendingImages = [];
        this.renderAttachments();

        // Lock the composer and show the typing indicator while generating
        this.isStreaming = true;
        this._abortController = new AbortController();
        this.showTypingIndicator();
        this.setStreamingUI(true);

        // Get Selected model
        const provider = API.getProvider();
        const model = API.getModel();

        // Live metrics strip while the response generates
        if (typeof StatusBar !== 'undefined') StatusBar.start(provider, model);

        // Ensure a persistent session exists (chat still works statelessly if not)
        if (!this.currentSessionId) {
            try {
                const title = content.slice(0, 60) ||
                    (pendingImageUrls.length ? '📷 Image analysis' :
                    (pendingAttachments.length ? '📎 ' + (pendingAttachments[0].filename || 'Attachment') : ''));
                const session = await API.createSession(provider, model, title);
                this.currentSessionId = session.id;
                this.setPageTitle(session.title || title);
                // Surface the new session in the left panel right away
                if (typeof SessionsView !== 'undefined') SessionsView.onSessionCreated();
            } catch (error) {
                showToast('Session storage unavailable — chat will not be saved', 'error');
            }
        }

        try {
            const result = await API.chat(
                this.messages.map(m => ({ role: m.role, content: m.content })),
                provider,
                model,
                true,
                this.currentSessionId,
                pendingAttachments,
                this._abortController.signal,
                pendingImageUrls
            );

            if (typeof result.stream === 'function') {
                // Streaming: the typing indicator stays visible until the
                // first token arrives, so slow models never show a blank bubble
                await this.consumeStream(result.stream());
            } else {
                if (result.type === 'error') {
                    this.addMessage('assistant', 'Error: ' + this.stringifyError(result.content));
                } else {
                this.addMessage('assistant', String(result.content ?? ''));
                }
            }
        } catch (error) {
            if (!this._isAbortError(error)) {
                this.addMessage('assistant', 'Error: ' + this.stringifyError(error && error.message ? error.message : error));
            }
        } finally {
            this.isStreaming = false;
            this._abortController = null;
            this.setStreamingUI(false);
            this.hideTypingIndicator();
            if (typeof StatusBar !== 'undefined') StatusBar.stop();
            // Final render so diagrams and formatting apply to the completed message
            this.renderMessages();
            // Auto-read the fresh response when the user enabled it
            if (typeof ReadAloud !== 'undefined') ReadAloud.maybeAutoRead();
        }
    },

    /**
     * Consume a streaming chat response, rendering tokens as they arrive.
     * The typing indicator stays visible until the first token, so there is
     * never a blank message bubble while the model is thinking.
     */
    async consumeStream(stream) {
        let full = '';
        let index = -1;
        let started = false;

        try {
            for await (const data of stream) {
                if (data.error !== undefined) {
                    if (started) {
                        this.updateStreamingMessage(index, full + '\n\nError: ' + this.stringifyError(data.error));
                    } else {
                        this.hideTypingIndicator();
                        this.addMessage('assistant', 'Error: ' + this.stringifyError(data.error));
                    }
                    return;
                }
                if (data.text) {
                    if (!started) {
                        started = true;
                        this.hideTypingIndicator();
                        this.addMessage('assistant', '');
                        index = this.messages.length - 1;
                    }
                    full += data.text;
                    if (typeof StatusBar !== 'undefined') StatusBar.addChars(data.text.length);
                    this.updateStreamingMessage(index, full);
                }
            }
        } catch (error) {
            if (this._isAbortError(error)) {
                // User pressed Stop — keep whatever was streamed so far
                return;
            }
            this.hideTypingIndicator();
            const errorMsg = 'Error: ' + this.stringifyError(error.message || error);
            if (started) {
                this.updateStreamingMessage(index, full + '\n\n' + errorMsg);
            } else {
                this.addMessage('assistant', errorMsg);
            }
            return;
        }

        if (!started) {
            this.addMessage('assistant', 'Error: the model returned an empty response');
        }

        // Final pass: mermaid diagrams render only on the completed message
        if (this._streamRenderTimer) {
            clearTimeout(this._streamRenderTimer);
            this._streamRenderTimer = null;
        }
        this.renderMessages();
    },

    /**
     * Update an in-flight streaming message, following the scroll only when
     * the user is already near the bottom.
     */
    updateStreamingMessage(index, content) {
        this.messages[index].content = content;
        const container = document.getElementById('chat-messages');
        const nearBottom =
            container.scrollHeight - container.scrollTop - container.clientHeight < 140;
        this._stickToBottom = nearBottom;

        // Throttle re-renders so long streams stay smooth
        if (this._streamRenderTimer) return;
        this._streamRenderTimer = setTimeout(() => {
            this._streamRenderTimer = null;
            this.renderMessages({ scrollToBottom: nearBottom });
        }, 120);
    },

    /**
     * Convert any error value to a readable string (never "[object Object]").
     */
    stringifyError(value) {
        if (typeof value === 'string') return value;
        if (value === undefined || value === null) return 'Unknown error';
        try {
            return JSON.stringify(value);
        } catch (e) {
            return String(value);
        }
    },

    /**
     * Add a message to the chat.
     */
    addMessage(role, content, attachments = [], images = []) {
        const message = { role, content };
        if (attachments && attachments.length) {
            message.attachments = attachments;
        }
        if (images && images.length) {
            message.images = images;
        }
        this.messages.push(message);
        this.renderMessages();
    },

    /**
     * Attach an uploaded file (from the Documents tool) to the next message.
     */
    attachFile(file) {
        if (!file || !file.path) return;
        if (this.attachments.some((a) => a.path === file.path)) {
            showToast('That file is already attached', 'info');
            return;
        }
        this.attachments.push({ path: file.path, filename: file.filename || file.name || file.path });
        this.renderAttachments();
    },

    /**
     * Remove a pending attachment by index.
     */
    removeAttachment(index) {
        this.attachments.splice(index, 1);
        this.renderAttachments();
    },

    /**
     * Pick image files out of a paste event (clipboard images).
     */
    handlePaste(e) {
        const items = e.clipboardData && e.clipboardData.items;
        if (!items) return;
        for (const item of items) {
            if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
                const file = item.getAsFile();
                if (file) {
                    e.preventDefault();
                    this.addPastedImage(file);
                }
                return;
            }
        }
    },

    /**
     * Stage a pasted image as vision input for the next message.
     */
    addPastedImage(file) {
        if (this.pendingImages.length >= 4) {
            showToast('You can attach up to 4 images per message', 'info');
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            this.pendingImages.push({
                dataUrl: reader.result,
                name: file.name || 'pasted-image',
            });
            this.renderAttachments();
        };
        reader.onerror = () => showToast('Could not read the pasted image', 'error');
        reader.readAsDataURL(file);
    },

    /**
     * Remove a pending pasted image by index.
     */
    removePendingImage(index) {
        this.pendingImages.splice(index, 1);
        this.renderAttachments();
    },

    /**
     * Render the pending attachment chips above the composer.
     */
    renderAttachments() {
        const container = document.getElementById('chat-attachments');
        if (!container) return;
        if (!this.attachments.length && !this.pendingImages.length) {
            container.innerHTML = '';
            container.classList.remove('has-attachments');
            return;
        }
        container.classList.add('has-attachments');
        const imageChips = this.pendingImages
            .map((image, index) => `
                <span class="image-attach-chip">
                    <img src="${image.dataUrl}" alt="${this.escapeHtml(image.name)}" title="${this.escapeHtml(image.name)}">
                    <button type="button" class="attachment-remove" data-image-index="${index}" title="Remove image">×</button>
                </span>
            `)
            .join('');
        const fileChips = this.attachments
            .map((file, index) => {
                const ext = this._fileExt(file.filename || file.path);
                const size = file.size ? `<span class="chip-size">${this._formatSize(file.size)}</span>` : '';
                return `
                <span class="attachment-chip" title="${this.escapeHtml(file.filename)}">
                    <span class="chip-ext ext-${ext.cls}">${this.escapeHtml(ext.label)}</span>
                    <span class="chip-name">${this.escapeHtml(file.filename)}</span>
                    ${size}
                    <button type="button" class="attachment-remove" data-attachment-index="${index}" title="Remove">×</button>
                </span>`;
            })
            .join('');
        container.innerHTML = imageChips + fileChips;

        // Wire the remove buttons (the chips live outside #chat-messages,
        // so they must be wired here, not in renderMessages)
        container.querySelectorAll('[data-attachment-index]').forEach((btn) => {
            btn.addEventListener('click', () => this.removeAttachment(Number(btn.dataset.attachmentIndex)));
        });
        container.querySelectorAll('[data-image-index]').forEach((btn) => {
            btn.addEventListener('click', () => this.removePendingImage(Number(btn.dataset.imageIndex)));
        });
    },

    /**
     * Render the messages.
     */
    renderMessages({ scrollToBottom = true } = {}) {
        const container = document.getElementById('chat-messages');

        // Centered hero layout while empty, bottom dock once chatting
        this.updateHeroMode();

        // A full re-render replaces the DOM the selection lived in,
        // so the floating toolbar must go away with it
        if (typeof SelectionBar !== 'undefined') SelectionBar.hide();

        // Keep welcome message if empty
        if (this.messages.length === 0) {
            return;
        }

        // Build messages
        const html = this.messages.map((msg, index) => {
            const isLast = index === this.messages.length - 1;
            if (msg.role === 'assistant') {
                const isPlaying = typeof ReadAloud !== 'undefined' &&
                    ReadAloud.isActive &&
                    ReadAloud.queue.length > 0 &&
                    ReadAloud.queue[ReadAloud.pos] === index;
                const showTurnActions = isLast && !this.isStreaming;
                return `
            <div class="message ${msg.role}" data-msg-index="${index}">
                <div class="message-avatar">${this.aiAvatarSvg}</div>
                <div class="message-content md-body" data-message-index="${index}">
                    ${Render.markdown(msg.content)}
                </div>
                ${isPlaying ? this.miniPlayerHtml() : this.pillRowHtml(index, showTurnActions)}
            </div>
                `;
            }
            return `
            <div class="message ${msg.role}">
                <div class="message-avatar">${this.userAvatarSvg}</div>
                <div class="message-content">
                    ${(msg.images && msg.images.length)
                        ? `<div class="message-images">${msg.images
                            .map((img) => `<img class="message-image" src="${img.dataUrl}" alt="${this.escapeHtml(img.name || 'image')}">`)
                            .join('')}</div>`
                        : ''}
                    <p>${this.escapeHtml(msg.content)}</p>
                    ${(msg.attachments && msg.attachments.length)
                        ? `<div class="message-attachments">${msg.attachments
                            .map((a) => this.attachmentChipHtml(a, true))
                            .join('')}</div>`
                        : ''}
                </div>
            </div>
            `;
        }).join('');

        container.innerHTML = html;

        // Syntax highlighting + diagrams (diagrams only once the stream is done,
        // so in-flight mermaid source never gets rendered as a broken chart)
        Render.enhance(container, { allowDiagrams: !this.isStreaming });

        if (scrollToBottom && this._stickToBottom !== false) {
            container.scrollTop = container.scrollHeight;
            const jump = document.getElementById('jump-pill');
            if (jump) jump.classList.remove('show');
        }
    },

    /**
     * The compact action pill row under an assistant response:
     * Regenerate · Edit & resend · Branch (latest turn only) followed by
     * Copy · Read aloud · Export (PDF dropdown).
     */
    pillRowHtml(index, showTurnActions = false) {
        const turnActions = showTurnActions ? `
                    <button type="button" class="msg-action-btn" data-turn-action="regenerate" title="Regenerate this response">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="23 4 23 10 17 10"/>
                            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
                        </svg>
                        Regenerate
                    </button>
                    <button type="button" class="msg-action-btn" data-turn-action="edit-last" title="Edit your last message and resend">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                        </svg>
                        Edit &amp; resend
                    </button>
                    <button type="button" class="msg-action-btn" data-turn-action="branch" title="Fork this conversation into a new session">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <line x1="6" y1="3" x2="6" y2="15"/>
                            <circle cx="18" cy="6" r="3"/>
                            <circle cx="6" cy="18" r="3"/>
                            <path d="M18 9a9 9 0 0 1-9 9"/>
                        </svg>
                        Branch
                    </button>` : '';
        return `
                <div class="msg-actions">
                    ${turnActions}
                    <button type="button" class="msg-action-btn" data-copy data-index="${index}" title="Copy this response">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <rect x="9" y="9" width="12" height="12" rx="2"/>
                            <path d="M5 15V5a2 2 0 0 1 2-2h10"/>
                        </svg>
                        Copy
                    </button>
                    <button type="button" class="msg-action-btn" data-read="message" data-index="${index}" title="Read this response aloud">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"/>
                            <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
                            <path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>
                        </svg>
                        Read aloud
                    </button>
                    <div class="msg-export-wrap">
                        <button type="button" class="msg-action-btn" data-export-menu title="Export this response">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M12 3v12"/>
                                <polyline points="7 10 12 15 17 10"/>
                                <path d="M4 19h16"/>
                            </svg>
                            Export
                            <svg class="export-chevron" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="6 9 12 15 18 9"/>
                            </svg>
                        </button>
                        <div class="msg-export-menu">
                            <button type="button" data-export="pdf" data-index="${index}">
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                                    <polyline points="14 2 14 8 20 8"/>
                                </svg>
                                Download PDF
                            </button>
                            <button type="button" data-export="all">
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>
                                    <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
                                </svg>
                                Export whole conversation
                            </button>
                        </div>
                    </div>
                </div>`;
    },

    /**
     * The mini-player pill shown inside the message currently being read.
     */
    miniPlayerHtml() {
        const ra = ReadAloud;
        const paused = ra.state !== 'playing';
        const label = ra.state === 'loading'
            ? 'Generating speech…'
            : ra.state === 'paused' ? 'Paused' : 'Speaking';
        const progress = ra.queue.length > 1
            ? ` · ${ra.pos + 1} of ${ra.queue.length}`
            : '';
        return `
                <div class="msg-actions">
                    <div class="mini-player">
                        <button type="button" class="mp-btn" data-player="toggle" title="${paused ? 'Play / resume' : 'Pause'}">
                            ${paused ? ra.playIconSvg : ra.pauseIconSvg}
                        </button>
                        <span class="mp-label">${label}${progress}</span>
                        <button type="button" class="mp-btn mp-ghost" data-player="prev" title="Previous response">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <polygon points="19 20 9 12 19 4 19 20" fill="currentColor" stroke="none"/>
                                <line x1="5" y1="19" x2="5" y2="5"/>
                            </svg>
                        </button>
                        <button type="button" class="mp-btn mp-ghost" data-player="next" title="Next response">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <polygon points="5 4 15 12 5 20 5 4" fill="currentColor" stroke="none"/>
                                <line x1="19" y1="5" x2="19" y2="19"/>
                            </svg>
                        </button>
                        <button type="button" class="mp-gear" data-player="gear" title="Voice and speed settings">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <circle cx="12" cy="12" r="3"/>
                                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                            </svg>
                        </button>
                        <button type="button" class="mp-btn mp-stop" data-player="stop" title="Stop reading">
                            <svg viewBox="0 0 24 24" fill="currentColor">
                                <rect x="6" y="6" width="12" height="12" rx="2"/>
                            </svg>
                        </button>
                    </div>
                </div>`;
    },

    /**
     * Close any open export dropdown menus.
     */
    _closeExportMenus() {
        document.querySelectorAll('.msg-export-wrap.open').forEach((wrap) => {
            wrap.classList.remove('open');
        });
    },

    /**
     * Export assistant responses to PDF via the browser print dialog.
     * Renders the markdown into a hidden iframe with document styling,
     * then triggers print (the user picks "Save as PDF").
     */
    exportPdf(indices) {
        const parts = (indices || [])
            .map((i) => this.messages[i])
            .filter((m) => m && m.role === 'assistant' && m.content);
        if (!parts.length) {
            if (typeof showToast === 'function') showToast('Nothing to export', 'info');
            return;
        }

        const multiple = parts.length > 1;
        const now = new Date();
        const body = parts.map((msg, n) => `
            ${multiple ? `<h2 class="exp-num">Response ${n + 1}</h2>` : ''}
            <div class="exp-md">${Render.markdown(msg.content)}</div>
        `).join('<hr class="exp-sep"/>');

        const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<title>AI Studio — ${multiple ? 'Conversation export' : 'Response'}</title>
<style>
    @page { margin: 22mm 18mm; }
    body {
        font-family: 'Georgia', 'Times New Roman', serif;
        color: #2b2620;
        font-size: 12.5pt;
        line-height: 1.65;
        max-width: 100%;
    }
    .exp-title { font-size: 16pt; margin: 0 0 2px; }
    .exp-meta { color: #8a8177; font-size: 9.5pt; margin: 0 0 18px; font-family: sans-serif; }
    .exp-num { font-size: 11pt; color: #b4552d; font-family: sans-serif; margin: 0 0 6px; }
    .exp-sep { border: none; border-top: 1px solid #e4ddd2; margin: 22px 0; }
    h1, h2, h3, h4 { line-height: 1.3; }
    pre {
        background: #f6f2ea; border: 1px solid #e4ddd2; border-radius: 6px;
        padding: 10px 12px; overflow-wrap: break-word; white-space: pre-wrap;
        font-size: 10pt;
    }
    code { font-family: 'SF Mono', Menlo, monospace; font-size: 10pt; }
    table { border-collapse: collapse; width: 100%; }
    th, td { border: 1px solid #d8d0c2; padding: 6px 9px; text-align: left; }
    blockquote { border-left: 3px solid #b4552d; margin: 0 0 0 4px; padding: 2px 14px; color: #5c554b; }
    img { max-width: 100%; }
</style>
</head>
<body>
    <h1 class="exp-title">AI Studio</h1>
    <p class="exp-meta">Exported ${now.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })} at ${now.toLocaleTimeString()}</p>
    ${body}
</body>
</html>`;

        const iframe = document.createElement('iframe');
        iframe.setAttribute('aria-hidden', 'true');
        iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
        document.body.appendChild(iframe);

        const cleanup = () => setTimeout(() => iframe.remove(), 60000);
        const doPrint = () => {
            try {
                iframe.contentWindow.focus();
                iframe.contentWindow.print();
            } finally {
                cleanup();
            }
        };

        const doc = iframe.contentDocument;
        doc.open();
        doc.write(html);
        doc.close();
        if (doc.readyState === 'complete') {
            setTimeout(doPrint, 150);
        } else {
            iframe.onload = () => setTimeout(doPrint, 150);
        }
    },

    /**
     * Quote a passage (from the selection toolbar) into the composer
     * so the user can ask a follow-up about it.
     */
    insertQuote(text) {
        const input = document.getElementById('chat-input');
        if (!input) return;
        const passage = text.length > 600 ? text.slice(0, 600).trimEnd() + '…' : text;
        let prefix = '';
        if (input.value && !input.value.endsWith('\n\n')) {
            prefix = input.value.endsWith('\n') ? '\n' : '\n\n';
        }
        input.value = `${input.value}${prefix}> "${passage}"\n\n`;
        input.focus();
        input.dispatchEvent(new Event('input'));
        input.setSelectionRange(input.value.length, input.value.length);
    },

    /**
     * Show the typing indicator.
     */
    showTypingIndicator() {
        const container = document.getElementById('chat-messages');
        const indicator = document.createElement('div');
        indicator.className = 'typing-indicator';
        indicator.id = 'typing-indicator';
        indicator.innerHTML = `
            <div class="message-avatar">${this.aiAvatarSvg}</div>
            <div class="message-content">
                <div class="typing-dots">
                    <span></span>
                    <span></span>
                    <span></span>
                </div>
                <span class="typing-label">Thinking…</span>
            </div>
        `;
        container.appendChild(indicator);
        container.scrollTop = container.scrollHeight;
    },

    /**
     * Hide the typing indicator.
     */
    hideTypingIndicator() {
        const indicator = document.getElementById('typing-indicator');
        if (indicator) {
            indicator.remove();
        }
    },

    /**
     * Stop the in-flight generation when the user presses the stop button.
     */
    stopGeneration() {
        if (this._abortController) {
            this._abortController.abort();
        }
    },

    /**
     * Lock/unlock the composer while the model is generating.
     */
    setStreamingUI(active) {
        const input = document.getElementById('chat-input');
        const sendBtn = document.getElementById('send-btn');
        if (input) {
            input.disabled = active;
            input.placeholder = active ? 'Generating response…' : 'Message your local model...';
            if (!active) {
                input.focus();
            }
        }
        if (sendBtn) {
            sendBtn.classList.toggle('stop-mode', active);
            sendBtn.title = active ? 'Stop generating' : 'Send message';
            sendBtn.innerHTML = active ? this.stopIconSvg : this.sendIconSvg;
        }
    },

    /**
     * True when an error comes from aborting an in-flight request.
     */
    _isAbortError(error) {
        return (error && error.name === 'AbortError') ||
            (this._abortController && this._abortController.signal.aborted);
    },

    /**
     * Track whether the user is reading near the bottom of the chat;
     * when they scroll up, surface the "Jump to latest" pill and stop
     * auto-following the stream.
     */
    _handleScroll(container) {
        const nearBottom =
            container.scrollHeight - container.scrollTop - container.clientHeight < 80;
        this._stickToBottom = nearBottom;
        const jump = document.getElementById('jump-pill');
        if (jump) {
            jump.classList.toggle('show', !nearBottom && this.messages.length > 0);
        }
    },

    /**
     * Wire the slash-command menu that pops up above the composer when
     * the message starts with "/".
     */
    _initSlashMenu() {
        const menu = document.getElementById('slash-menu');
        const input = document.getElementById('chat-input');
        if (!menu || !input) return;
        menu.querySelectorAll('.slash-item').forEach((el) => {
            el.addEventListener('click', () => this._runSlash(el.dataset.cmd));
        });
        input.addEventListener('input', () => this._refreshSlashMenu());
        input.addEventListener('blur', () => setTimeout(() => this._closeSlashMenu(), 150));
    },

    _refreshSlashMenu() {
        const menu = document.getElementById('slash-menu');
        const input = document.getElementById('chat-input');
        if (!menu || !input) return;
        const value = input.value.trim().toLowerCase();
        const active = value.startsWith('/') && !value.includes(' ');
        let any = false;
        menu.querySelectorAll('.slash-item').forEach((el) => {
            const show = active && el.dataset.cmd.startsWith(value);
            el.style.display = show ? '' : 'none';
            if (show) any = true;
        });
        menu.classList.toggle('open', any);
        this._slashOpen = any;
        if (any) {
            this._slashIndex = 0;
            this._slashHighlight();
        }
    },

    _closeSlashMenu() {
        const menu = document.getElementById('slash-menu');
        if (menu) menu.classList.remove('open');
        this._slashOpen = false;
    },

    /**
     * Handle arrow/Enter/Escape while the slash menu is open.
     * Returns true when the key was consumed.
     */
    _slashKey(e) {
        const menu = document.getElementById('slash-menu');
        if (!menu || !menu.classList.contains('open')) {
            this._slashOpen = false;
            return false;
        }
        const items = Array.from(menu.querySelectorAll('.slash-item'))
            .filter((el) => el.style.display !== 'none');
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            this._slashIndex = Math.min(items.length - 1, this._slashIndex + 1);
            this._slashHighlight();
            return true;
        }
        if (e.key === 'ArrowUp') {
            e.preventDefault();
            this._slashIndex = Math.max(0, this._slashIndex - 1);
            this._slashHighlight();
            return true;
        }
        if (e.key === 'Enter') {
            e.preventDefault();
            if (items[this._slashIndex]) this._runSlash(items[this._slashIndex].dataset.cmd);
            return true;
        }
        if (e.key === 'Escape') {
            this._closeSlashMenu();
            return true;
        }
        return false;
    },

    _slashHighlight() {
        const menu = document.getElementById('slash-menu');
        if (!menu) return;
        const items = Array.from(menu.querySelectorAll('.slash-item'))
            .filter((el) => el.style.display !== 'none');
        items.forEach((el, i) => el.classList.toggle('sel', i === this._slashIndex));
    },

    /**
     * Execute a slash command: clear the composer and trigger the
     * matching existing tool/action.
     */
    _runSlash(cmd) {
        this._closeSlashMenu();
        const input = document.getElementById('chat-input');
        if (input) {
            input.value = '';
            input.style.height = 'auto';
        }
        if (cmd === '/voice') {
            const mic = document.getElementById('mic-btn');
            if (mic) mic.click();
        } else if (cmd === '/image') {
            window.openModal('vision-modal');
        } else if (cmd === '/doc') {
            window.openModal('docs-modal');
        } else if (cmd === '/read') {
            if (window.CommandPalette) CommandPalette._toggleAutoRead();
        }
    },

    /**
     * Regenerate the latest response: drop the trailing assistant +
     * user turn (in the UI and in the persisted session), then resend
     * the user message with its original attachments.
     */
    async regenerate() {
        if (this.isStreaming) return;
        const removed = this._popTrailingTurn();
        if (!removed) return;
        await this._trimPersisted(removed.count);
        this._restoreComposer(removed.userMessage);
        this.renderMessages();
        this.sendMessage();
    },

    /**
     * Put the last user message back into the composer (with its
     * attachments) so it can be edited and resent.
     */
    editLast() {
        if (this.isStreaming) return;
        const removed = this._popTrailingTurn();
        if (!removed) return;
        this._trimPersisted(removed.count);
        this._restoreComposer(removed.userMessage);
        this.renderMessages();
        const input = document.getElementById('chat-input');
        if (input) input.focus();
    },

    /**
     * Fork the current session so the conversation can continue in a
     * separate copy.
     */
    async branchCurrent() {
        if (this.isStreaming) return;
        if (!this.currentSessionId) {
            if (typeof showToast === 'function') {
                showToast('Send a message first — branching needs a saved session', 'info');
            }
            return;
        }
        try {
            const data = await API.forkSession(this.currentSessionId);
            await this.loadSession(data.session, data.messages || []);
            if (typeof SessionsView !== 'undefined') SessionsView.load();
            if (typeof showToast === 'function') showToast('Branched into a new session', 'success');
        } catch (error) {
            if (typeof showToast === 'function') {
                showToast(error.message || 'Failed to branch session', 'error');
            }
        }
    },

    /**
     * Remove the trailing assistant messages and the user message that
     * triggered them. Returns null when there is nothing to remove.
     */
    _popTrailingTurn() {
        const popped = [];
        while (this.messages.length && this.messages[this.messages.length - 1].role === 'assistant') {
            popped.push(this.messages.pop());
        }
        if (!this.messages.length || this.messages[this.messages.length - 1].role !== 'user') {
            // Nothing sensible to resend — put what was popped back
            while (popped.length) this.messages.push(popped.pop());
            return null;
        }
        const userMessage = this.messages.pop();
        return { count: popped.length + 1, userMessage };
    },

    /**
     * Mirror a client-side message removal in the persisted session so
     * Regenerate / Edit & resend do not leave duplicates behind.
     */
    async _trimPersisted(count) {
        if (!this.currentSessionId || !count) return;
        try {
            await API.trimSessionMessages(this.currentSessionId, count);
        } catch (error) {
            if (typeof showToast === 'function') {
                showToast('Saved history could not be updated: ' + this.stringifyError(error.message || error), 'error');
            }
        }
    },

    /**
     * Restore a removed user message's text and attachments into the
     * composer so it can be resent.
     */
    _restoreComposer(message) {
        const input = document.getElementById('chat-input');
        if (!input) return;
        this.attachments = (message.attachments || []).slice();
        this.pendingImages = (message.images || []).map((image) => ({
            dataUrl: image.dataUrl,
            name: image.name,
        }));
        this.renderAttachments();
        input.value = message.content || '';
        input.dispatchEvent(new Event('input'));
        input.style.height = 'auto';
        input.style.height = Math.min(input.scrollHeight, 200) + 'px';
    },

    /**
     * Attachment chip markup with a colored file-type badge and size.
     */
    attachmentChipHtml(attachment, sent) {
        const name = attachment.filename || attachment.path || 'attachment';
        const ext = this._fileExt(name);
        const size = attachment.size ? `<span class="chip-size">${this._formatSize(attachment.size)}</span>` : '';
        return `
            <span class="attachment-chip${sent ? ' sent' : ''}" title="${this.escapeHtml(name)}">
                <span class="chip-ext ext-${ext.cls}">${this.escapeHtml(ext.label)}</span>
                <span class="chip-name">${this.escapeHtml(name)}</span>
                ${size}
            </span>`;
    },

    /**
     * Map a filename to a short badge label + color class.
     */
    _fileExt(name) {
        const raw = (String(name).split('.').pop() || '').toLowerCase();
        const map = {
            pdf: ['PDF', 'pdf'],
            png: ['PNG', 'img'], jpg: ['JPG', 'img'], jpeg: ['JPG', 'img'],
            gif: ['GIF', 'img'], webp: ['WEBP', 'img'], svg: ['SVG', 'img'],
            csv: ['CSV', 'sheet'], xls: ['XLS', 'sheet'], xlsx: ['XLSX', 'sheet'],
            doc: ['DOC', 'doc'], docx: ['DOCX', 'doc'],
            ppt: ['PPT', 'slide'], pptx: ['PPTX', 'slide'],
            txt: ['TXT', 'txt'], md: ['MD', 'txt'],
        };
        const hit = map[raw];
        return hit
            ? { label: hit[0], cls: hit[1] }
            : { label: (raw || 'file').toUpperCase().slice(0, 4), cls: 'file' };
    },

    /**
     * Human-readable byte size.
     */
    _formatSize(bytes) {
        const n = Number(bytes);
        if (!isFinite(n) || n <= 0) return '';
        const units = ['B', 'KB', 'MB', 'GB'];
        let i = 0;
        let v = n;
        while (v >= 1024 && i < units.length - 1) {
            v /= 1024;
            i += 1;
        }
        return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
    },

    /**
     * Escape HTML.
     */
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text === undefined || text === null ? '' : String(text);
        return div.innerHTML;
    },
};
