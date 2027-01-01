/**
 * Image generation view logic.
 */
const ImageGenView = {
    /**
     * Initialize the image generation view.
     */
    init() {
        document.getElementById('imagegen-btn').addEventListener('click', () => {
            this.generateImage();
        });

        // Load history
        this.loadHistory();
    },

    /**
     * Generate an image.
     */
    async generateImage() {
        const prompt = document.getElementById('imagegen-prompt').value.trim();
        if (!prompt) {
            showToast('Please enter a prompt', 'error');
            return;
        }

        const resultArea = document.getElementById('imagegen-result');
        resultArea.innerHTML = `
            <div class="progress-container">
                <div class="progress-bar">
                    <div class="progress-fill"></div>
                </div>
                <p class="status-text">Generating image...</p>
            </div>
        `;

        try {
            // Send to API
            const response = await fetch('/api/image/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ prompt, provider: 'comfyui' }),
            });

            if (!response.ok) {
                throw new Error('Image generation failed');
            }

            const data = await response.json();

            if (data.status === 'ready' && data.image) {
                // Show result
                resultArea.innerHTML = `
                    <div class="result-card">
                        <h3>Generated Image</h3>
                        <img src="data:image/png;base64,${data.image}" alt="Generated">
                        <button class="download-btn" onclick="ImageGenView.download('${data.image}', 'generated.png')">
                            Download
                        </button>
                    </div>
                `;

                // Add to history
                this.addToHistory(prompt, data.image);
            } else {
                throw new Error(data.error || 'Generation failed');
            }
        } catch (error) {
            resultArea.innerHTML = `
                <div class="result-card error">
                    <h3>Error</h3>
                    <p>${error.message}</p>
                </div>
            `;
        }
    },

    /**
     * Add to history.
     */
    addToHistory(prompt, data) {
        let history = this.getHistory();

        // Add to front
        history.unshift({ prompt, data, timestamp: Date.now() });

        // Keep only 10 items
        if (history.length > 10) history = history.slice(0, 10);

        // Save
        localStorage.setItem('imagegen_history', JSON.stringify(history));

        // Update UI
        this.renderHistory();
    },

    /**
     * Get history from localStorage.
     */
    getHistory() {
        try {
            return JSON.parse(localStorage.getItem('imagegen_history') || '[]');
        } catch {
            return [];
        }
    },

    /**
     * Render history items.
     */
    renderHistory() {
        const history = this.getHistory();
        const container = document.getElementById('imagegen-history-items');

        if (history.length === 0) {
            container.innerHTML = `
                <div class="empty-history">
                    <p>No generated images yet</p>
                </div>
            `;
            return;
        }

        container.innerHTML = history.map((item, index) => `
            <div class="history-item" onclick="ImageGenView.loadImageFromHistory(${index})">
                <img src="data:image/png;base64,${item.data}" alt="History">
                <span class="history-prompt">${item.prompt}</span>
            </div>
        `).join('');
    },

    /**
     * Load an image from history.
     */
    loadImageFromHistory(index) {
        const history = this.getHistory();
        const item = history[index];
        if (!item) return;

        document.getElementById('imagegen-prompt').value = item.prompt;
        this.generateImage();
    },

    /**
     * Download the image.
     */
    download(data, filename) {
        const link = document.createElement('a');
        link.href = `data:image/png;base64,${data}`;
        link.download = filename;
        link.click();
    },

    /**
     * Load history on init.
     */
    loadHistory() {
        this.renderHistory();
    },
};