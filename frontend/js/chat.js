/**
 * Chat view logic.
 */
const ChatView = {
    messages: [],
    isStreaming: false,
    currentSessionId: null,
    welcomeHtml: '',
    attachments: [],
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

        // Send on Enter (without Shift)
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                this.sendMessage();
            }
        });

        // Auto-resize textarea
        input.addEventListener('input', () => {
            input.style.height = 'auto';
            input.style.height = Math.min(input.scrollHeight, 200) + 'px';
        });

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

        // Read-aloud action buttons on assistant messages (event delegation
        // survives the frequent re-renders during streaming)
        if (container) {
            container.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-read]');
                if (!btn || typeof ReadAloud === 'undefined') return;
                const index = Number(btn.dataset.index);
                if (btn.dataset.read === 'from') {
                    ReadAloud.readFrom(index);
                } else {
                    ReadAloud.readMessage(index);
                }
            });
        }

        // Initialize the read-aloud player bar
        if (typeof ReadAloud !== 'undefined') ReadAloud.init();
    },

    /**
     * Start a fresh chat (clears messages and any active session).
     */
    newChat() {
        this.messages = [];
        this.currentSessionId = null;
        if (typeof ReadAloud !== 'undefined') ReadAloud.stop();
        if (this._abortController) {
            this._abortController.abort();
            this._abortController = null;
        }
        this.isStreaming = false;
        this.setStreamingUI(false);
        this.attachments = [];
        this.renderAttachments();
        const container = document.getElementById('chat-messages');
        if (container) {
            container.innerHTML = this.welcomeHtml || '';
        }
    },

    /**
     * Load a persisted session into the chat view.
     */
    async loadSession(session, messages) {
        this.messages = messages
            .filter((m) => m.role !== 'system')
            .map((m) => ({ role: m.role, content: m.content }));
        this.currentSessionId = session.id;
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

        if ((!content && !pendingAttachments.length) || this.isStreaming) return;

        // Hide welcome message
        const welcome = document.querySelector('.welcome-message');
        if (welcome) {
            welcome.style.display = 'none';
        }

        // Add user message
        this.addMessage('user', content || 'Please analyze the attached file(s).', pendingAttachments);
        input.value = '';
        input.style.height = 'auto';

        // Clear the composer attachments; they belong to this message only
        this.attachments = [];
        this.renderAttachments();

        // Lock the composer and show the typing indicator while generating
        this.isStreaming = true;
        this._abortController = new AbortController();
        this.showTypingIndicator();
        this.setStreamingUI(true);

        // Get Selected model
        const provider = API.getProvider();
        const model = API.getModel();

        // Ensure a persistent session exists (chat still works statelessly if not)
        if (!this.currentSessionId) {
            try {
                const title = content.slice(0, 60) ||
                    (pendingAttachments.length ? '📎 ' + (pendingAttachments[0].filename || 'Attachment') : '');
                const session = await API.createSession(provider, model, title);
                this.currentSessionId = session.id;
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
                this._abortController.signal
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
    addMessage(role, content, attachments = []) {
        const message = { role, content };
        if (attachments && attachments.length) {
            message.attachments = attachments;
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
     * Render the pending attachment chips above the composer.
     */
    renderAttachments() {
        const container = document.getElementById('chat-attachments');
        if (!container) return;
        if (!this.attachments.length) {
            container.innerHTML = '';
            container.classList.remove('has-attachments');
            return;
        }
        container.classList.add('has-attachments');
        container.innerHTML = this.attachments
            .map((file, index) => `
                <span class="attachment-chip" title="${this.escapeHtml(file.filename)}">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
                    </svg>
                    ${this.escapeHtml(file.filename)}
                    <button type="button" class="attachment-remove" data-attachment-index="${index}" title="Remove">×</button>
                </span>
            `)
            .join('');

        // Wire the remove buttons (the chips live outside #chat-messages,
        // so they must be wired here, not in renderMessages)
        container.querySelectorAll('.attachment-remove').forEach((btn) => {
            btn.addEventListener('click', () => this.removeAttachment(Number(btn.dataset.attachmentIndex)));
        });
    },

    /**
     * Render the messages.
     */
    renderMessages({ scrollToBottom = true } = {}) {
        const container = document.getElementById('chat-messages');

        // Keep welcome message if empty
        if (this.messages.length === 0) {
            return;
        }

        // Build messages
        const html = this.messages.map((msg, index) => {
            const isLast = index === this.messages.length - 1;
            if (msg.role === 'assistant') {
                return `
            <div class="message ${msg.role}" data-msg-index="${index}">
                <div class="message-avatar">${this.aiAvatarSvg}</div>
                <div class="message-content md-body" data-message-index="${index}">
                    ${Render.markdown(msg.content)}
                </div>
                <div class="msg-actions">
                    <button type="button" class="msg-action-btn" data-read="message" data-index="${index}" title="Read this response aloud">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"/>
                            <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
                            <path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>
                        </svg>
                        Read aloud
                    </button>
                    <button type="button" class="msg-action-btn" data-read="from" data-index="${index}" title="Read this response and all replies after it">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <polygon points="5 4 15 12 5 20 5 4" fill="currentColor" stroke="none"/>
                            <line x1="19" y1="5" x2="19" y2="19"/>
                        </svg>
                        Read from here
                    </button>
                </div>
            </div>
                `;
            }
            return `
            <div class="message ${msg.role}">
                <div class="message-avatar">${this.userAvatarSvg}</div>
                <div class="message-content">
                    <p>${this.escapeHtml(msg.content)}</p>
                    ${(msg.attachments && msg.attachments.length)
                        ? `<div class="message-attachments">${msg.attachments
                            .map((a) => `<span class="attachment-chip sent">📎 ${this.escapeHtml(a.filename || a.path)}</span>`)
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

        if (scrollToBottom) {
            container.scrollTop = container.scrollHeight;
        }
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
     * Escape HTML.
     */
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text === undefined || text === null ? '' : String(text);
        return div.innerHTML;
    },
};
