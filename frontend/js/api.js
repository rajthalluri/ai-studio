/**
 * API client for the AI Studio.
 */
const API = {
    baseUrl: '',

    /**
     * Get the current provider and model from the UI.
     */
    getProvider() {
        return document.getElementById('provider-select')?.value || 'codex';
    },

    getModel() {
        return document.getElementById('model-select')?.value || '';
    },

    /**
     * Send a chat message.
     */
    async chat(messages, provider, model, stream = true, sessionId = null, attachments = null, signal = null, images = null) {
        const body = { messages, provider, model, stream };
        if (sessionId) {
            body.session_id = sessionId;
        }
        if (attachments && attachments.length) {
            body.attachments = attachments;
        }
        if (images && images.length) {
            body.images = images;
        }
        const response = await fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal,
        });

        if (!response.ok) {
            const error = await response.json().catch(() => null);
            throw new Error(this._extractErrorMessage(error, 'Chat request failed'));
        }

        if (stream) {
            return this._handleStreamingResponse(response);
        } else {
            const data = await response.json();
            return { type: 'message', content: data.response };
        }
    },

    /**
     * Extract a readable message from an error payload.
     * FastAPI errors look like { detail: ... }; detail may be a string
     * or a structured object, so never concatenate it raw.
     */
    _extractErrorMessage(error, fallback) {
        const detail = error ? error.detail : null;
        if (typeof detail === 'string' && detail) {
            return detail;
        }
        if (detail !== null && detail !== undefined) {
            try {
                return JSON.stringify(detail);
            } catch (e) {
                return fallback;
            }
        }
        return fallback;
    },

    /**
     * Handle a streaming response.
     */
    async _handleStreamingResponse(response) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        return {
            async *stream() {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;

                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split('\n');
                    buffer = lines.pop() || '';

                    for (const line of lines) {
                        if (line.startsWith('data: ')) {
                            try {
                                const data = JSON.parse(line.slice(6));
                                yield data;
                            } catch (e) {
                                // Skip invalid JSON
                            }
                        }
                    }
                }

                // Handle any remaining buffer
                if (buffer.startsWith('data: ')) {
                    try {
                        const data = JSON.parse(buffer.slice(6));
                        yield data;
                    } catch (e) {}
                }
            },
        };
    },

    /**
     * Get available models for a provider.
     */
    async getModels(provider) {
        const response = await fetch(`/api/models/${provider}`);
        if (!response.ok) {
            return { models: [], defaultModel: '' };
        }

        const data = await response.json();
        return {
            models: data.models || [],
            defaultModel: data.default_model || '',
        };
    },

    // =========================================================================
    // Session persistence helpers
    // =========================================================================

    async _sessionRequest(url, options = {}) {
        const response = await fetch(url, {
            headers: { 'Content-Type': 'application/json' },
            ...options,
        });
        if (!response.ok) {
            const error = await response.json().catch(() => null);
            throw new Error(this._extractErrorMessage(error, `Request failed (${response.status})`));
        }
        return response.json();
    },

    /**
     * Create a new chat session.
     */
    createSession(provider, model = '', title = null) {
        return this._sessionRequest('/api/sessions', {
            method: 'POST',
            body: JSON.stringify({ provider, model, title }),
        });
    },

    /**
     * List all sessions.
     */
    listSessions() {
        return this._sessionRequest('/api/sessions');
    },

    /**
     * Get one session with its messages.
     */
    getSession(sid) {
        return this._sessionRequest(`/api/sessions/${encodeURIComponent(sid)}`);
    },

    /**
     * Rename a session.
     */
    renameSession(sid, title) {
        return this._sessionRequest(`/api/sessions/${encodeURIComponent(sid)}`, {
            method: 'PATCH',
            body: JSON.stringify({ title }),
        });
    },

    /**
     * Pin or unpin a session.
     */
    pinSession(sid, pinned) {
        return this._sessionRequest(`/api/sessions/${encodeURIComponent(sid)}`, {
            method: 'PATCH',
            body: JSON.stringify({ pinned }),
        });
    },

    /**
     * Fork a session: copy its full context into a new session.
     * Returns { session, messages } for the new fork.
     */
    forkSession(sid) {
        return this._sessionRequest(`/api/sessions/${encodeURIComponent(sid)}/fork`, {
            method: 'POST',
        });
    },

    /**
     * Delete a session.
     */
    deleteSession(sid) {
        return this._sessionRequest(`/api/sessions/${encodeURIComponent(sid)}`, {
            method: 'DELETE',
        });
    },

    /**
     * Delete the ``count`` most recent messages of a session (used by
     * Regenerate / Edit & resend so replaced turns aren't duplicated).
     */
    trimSessionMessages(sid, count) {
        return this._sessionRequest(
            `/api/sessions/${encodeURIComponent(sid)}/messages?count=${encodeURIComponent(count)}`,
            { method: 'DELETE' }
        );
    },

    /**
     * Upload a file.
     */
    async uploadFile(file, path) {
        const formData = new FormData();
        formData.append('file', file);

        const response = await fetch(path, {
            method: 'POST',
            body: formData,
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.detail || 'Upload failed');
        }

        return response.json();
    },

    /**
     * Health check.
     */
    async health() {
        const response = await fetch('/health');
        if (!response.ok) {
            throw new Error('Server is not running');
        }
        return response.json();
    },
};
/**
 * Toast notification system.
 */
function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) {
        console.warn('Toast container not found');
        return;
    }

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;

    container.appendChild(toast);

    // Auto-remove after 3 seconds
    setTimeout(() => {
        if (toast.parentNode) {
            toast.parentNode.removeChild(toast);
        }
    }, 3000);
}

// Make it globally available
window.showToast = showToast;
