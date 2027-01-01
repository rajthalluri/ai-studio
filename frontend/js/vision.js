/**
 * Vision view logic.
 */
const VisionView = {
    selectedFile: null,
    imageDataUrl: null,

    /**
     * Initialize the vision view.
     */
    init() {
        const uploadArea = document.getElementById('vision-upload');
        const fileInput = document.getElementById('vision-file-input');

        // Click to upload
        uploadArea.addEventListener('click', () => fileInput.click());

        // Drag and drop
        uploadArea.addEventListener('dragover', (e) => {
            e.preventDefault();
            uploadArea.classList.add('drag-over');
        });

        uploadArea.addEventListener('dragleave', () => {
            uploadArea.classList.remove('drag-over');
        });

        uploadArea.addEventListener('drop', (e) => {
            e.preventDefault();
            uploadArea.classList.remove('drag-over');
            const files = e.dataTransfer.files;
            if (files.length > 0) {
                this.handleFile(files[0]);
            }
        });

        // File input change
        fileInput.addEventListener('change', (e) => {
            if (e.target.files.length > 0) {
                this.handleFile(e.target.files[0]);
            }
        });
    },

    /**
     * Handle an uploaded file.
     */
    handleFile(file) {
        if (!file.type.startsWith('image/')) {
            showToast('Please upload an image file', 'error');
            return;
        }

        this.selectedFile = file;
        this.previewImage(file);
    },

    /**
     * Preview the image.
     */
    previewImage(file) {
        const container = document.getElementById('vision-upload');
        const reader = new FileReader();

        reader.onload = (e) => {
            this.imageDataUrl = e.target.result;
            container.innerHTML = `
                <div class="image-preview">
                    <img src="${e.target.result}" alt="Preview">
                    <p>${file.name}</p>
                    <button class="remove-btn" onclick="VisionView.clearSelection()">Remove</button>
                </div>
            `;
            this.showAnalyzeControls();
        };

        reader.readAsDataURL(file);
    },

    /**
     * Add the prompt box and Analyze button below the preview.
     */
    showAnalyzeControls() {
        const container = document.getElementById('vision-upload');
        if (!container) return;
        const controls = document.createElement('div');
        controls.className = 'vision-analyze-controls';
        controls.innerHTML = `
            <textarea id="vision-prompt" rows="2" placeholder="What should the model look for? (optional)"></textarea>
            <button id="vision-analyze-btn" class="primary-btn">Analyze image</button>
        `;
        container.appendChild(controls);
        controls.querySelector('#vision-analyze-btn').addEventListener('click', () => this.analyze());
    },

    /**
     * Analyze the selected image with the currently selected provider/model.
     */
    async analyze() {
        if (!this.imageDataUrl) return;

        const button = document.getElementById('vision-analyze-btn');
        const results = document.getElementById('vision-results');
        const promptInput = document.getElementById('vision-prompt');
        const prompt = promptInput ? promptInput.value.trim() : '';

        if (button) {
            button.disabled = true;
            button.textContent = 'Analyzing...';
        }
        if (results) {
            results.innerHTML = '<div class="result-card"><p>Analyzing image…</p></div>';
        }

        try {
            const base64 = this.imageDataUrl.split(',')[1];
            const response = await fetch('/api/vision/analyze', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    image: base64,
                    prompt: prompt || 'Describe this image.',
                    provider: API.getProvider(),
                    model: API.getModel(),
                }),
            });
            const data = await response.json().catch(() => null);
            if (!response.ok) {
                const detail = data && typeof data.detail === 'string'
                    ? data.detail
                    : `Analysis failed (${response.status})`;
                throw new Error(detail);
            }
            this.showAnalysisResult(data.result || 'No response generated');
        } catch (error) {
            this.showAnalysisError(error.message || 'Analysis failed');
        } finally {
            if (button) {
                button.disabled = false;
                button.textContent = 'Analyze image';
            }
        }
    },

    /**
     * Render the analysis result in #vision-results.
     */
    showAnalysisResult(text) {
        const results = document.getElementById('vision-results');
        if (!results) return;
        results.innerHTML = `
            <div class="result-card">
                <div class="result-header">
                    <svg class="result-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                        <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                        <circle cx="8.5" cy="8.5" r="1.5"/>
                        <polyline points="21 15 16 10 5 21"/>
                    </svg>
                    <h3>Analysis</h3>
                </div>
                <div class="result-content"><p>${this.escapeHtml(text)}</p></div>
            </div>
        `;
    },

    /**
     * Render an analysis error in #vision-results.
     */
    showAnalysisError(message) {
        const results = document.getElementById('vision-results');
        if (!results) return;
        results.innerHTML = `
            <div class="result-card error">
                <div class="result-header"><h3>Error</h3></div>
                <p>${this.escapeHtml(message)}</p>
            </div>
        `;
    },

    /**
     * Escape HTML for safe rendering.
     */
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    },

    /**
     * Clear the selected file.
     */
    clearSelection() {
        this.selectedFile = null;
        this.imageDataUrl = null;
        const results = document.getElementById('vision-results');
        if (results) results.innerHTML = '';
        const container = document.getElementById('vision-upload');
        container.innerHTML = `
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                <circle cx="8.5" cy="8.5" r="1.5"/>
                <polyline points="21 15 16 10 5 21"/>
            </svg>
            <p>Drop images here or click to upload</p>
            <input type="file" id="vision-file-input" multiple accept="image/*" hidden>
        `;
        this.initUploadArea();
    },

    /**
     * Initialize the upload area.
     */
    initUploadArea() {
        const uploadArea = document.getElementById('vision-upload');
        const fileInput = document.getElementById('vision-file-input');

        uploadArea.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', (e) => {
            if (e.target.files.length > 0) {
                this.handleFile(e.target.files[0]);
            }
        });
    },
};
