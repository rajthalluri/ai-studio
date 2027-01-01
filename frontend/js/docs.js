/**
 * Documents view logic.
 */
const DocsView = {
    /**
     * Initialize the documents view.
     */
    init() {
        const uploadArea = document.getElementById('docs-upload');
        const fileInput = document.getElementById('docs-file-input');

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
        const allowedExtensions = ['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.csv', '.txt', '.md'];
        const extension = '.' + file.name.split('.').pop().toLowerCase();

        if (!allowedExtensions.includes(extension)) {
            showToast('Unsupported file type: ' + extension, 'error');
            return;
        }

        // Show upload progress
        this.showProgress(file);

        // Create FormData
        const formData = new FormData();
        formData.append('file', file);

        // Upload
        fetch('/api/upload/document', {
            method: 'POST',
            body: formData,
        })
        .then(res => res.json())
        .then(data => {
            this.hideProgress();
            this.showResult(file.name, data);
        })
        .catch(error => {
            this.hideProgress();
            this.showError('Upload failed: ' + error.message);
        });
    },

    /**
     * Show upload progress.
     */
    showProgress(file) {
        const container = document.getElementById('docs-results');
        const progressHtml = `
            <div class="upload-progress">
                <div class="upload-info">
                    <svg class="file-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                        <polyline points="14 2 14 8 20 8"/>
                    </svg>
                    <div class="file-details">
                        <span class="file-name">${this.escapeHtml(file.name)}</span>
                        <span class="file-size">${this.formatSize(file.size)}</span>
                    </div>
                </div>
                <div class="progress-bar">
                    <div class="progress-fill"></div>
                </div>
                <p class="status-text">Uploading...</p>
            </div>
        `;
        container.insertAdjacentHTML('beforeend', progressHtml);
        container.scrollTop = container.scrollHeight;
    },

    /**
     * Hide upload progress.
     */
    hideProgress() {
        const progress = document.querySelector('.upload-progress');
        if (progress) progress.remove();
    },

    /**
     * Show error.
     */
    showError(message) {
        const container = document.getElementById('docs-results');
        const errorHtml = `
            <div class="result-card error">
                <div class="result-header">
                    <svg class="result-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                        <circle cx="12" cy="12" r="10"/>
                        <line x1="15" y1="9" x2="9" y2="15"/>
                        <line x1="9" y1="9" x2="15" y2="15"/>
                    </svg>
                    <h3>Error</h3>
                </div>
                <p>${this.escapeHtml(message)}</p>
            </div>
        `;
        container.insertAdjacentHTML('beforeend', errorHtml);
        container.scrollTop = container.scrollHeight;
    },

    /**
     * Show result.
     */
    showResult(filename, data) {
        const container = document.getElementById('docs-results');
        const resultHtml = `
            <div class="result-card">
                <div class="result-header">
                    <svg class="result-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                        <polyline points="14 2 14 8 20 8"/>
                    </svg>
                    <h3>${this.escapeHtml(filename)}</h3>
                    <span class="result-type">${this.formatSize(data.size || 0)}</span>
                </div>
                ${data.path ? `
                <div class="result-actions">
                    <button type="button" class="attach-to-chat-btn"
                        data-path="${this.escapeHtml(data.path)}"
                        data-filename="${this.escapeHtml(data.filename || filename)}">
                        📎 Attach to chat
                    </button>
                </div>` : ''}
                <div class="result-content">
                    <h4>Extracted text</h4>
                    <p>${this.escapeHtml(data.text || 'No text extracted')}</p>
                    ${data.has_image ? '<p class="note">Image handled by OCR</p>' : ''}
                </div>
            </div>
        `;
        container.insertAdjacentHTML('beforeend', resultHtml);
        container.scrollTop = container.scrollHeight;

        // Wire the attach button for the card we just added
        const card = container.lastElementChild;
        const attachBtn = card && card.querySelector('.attach-to-chat-btn');
        if (attachBtn) {
            attachBtn.addEventListener('click', () => {
                ChatView.attachFile({
                    path: attachBtn.dataset.path,
                    filename: attachBtn.dataset.filename,
                    size: data.size || 0,
                });
                const modal = document.getElementById('docs-modal');
                if (modal) modal.classList.remove('active');
                showToast('Attached — it will be included with your next message', 'success');
            });
        }
    },

    /**
     * Format bytes.
     */
    formatSize(bytes) {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    },

    /**
     * Escape HTML.
     */
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    },
};
