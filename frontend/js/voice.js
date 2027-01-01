/**
 * Voice view logic.
 */
const VoiceView = {
    /**
     * Initialize the voice view.
     */
    init() {
        // Initialize tabs
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const tab = btn.dataset.tab;
                this.switchTab(tab);
            });
        });

        // Initialize TTS
        document.getElementById('tts-btn').addEventListener('click', () => {
            this.generateSpeech();
        });

        // Initialize STT
        const uploadArea = document.getElementById('stt-upload');
        const fileInput = document.getElementById('stt-file-input');

        uploadArea.addEventListener('click', () => fileInput.click());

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
                this.transcribeFiles(files);
            }
        });

        fileInput.addEventListener('change', (e) => {
            if (e.target.files.length > 0) {
                this.transcribeFiles(e.target.files);
            }
        });
    },

    /**
     * Switch between TTS and STT tabs.
     */
    switchTab(tab) {
        // Update buttons
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tab === tab);
        });

        // Update panels
        document.querySelectorAll('.voice-panel').forEach(panel => {
            panel.classList.toggle('active', panel.id === `${tab}-panel`);
        });

        // Hide results
        this.hideResults();
    },

    /**
     * Hide all result areas.
     */
    hideResults() {
        document.getElementById('tts-result').innerHTML = '';
        document.getElementById('stt-result').innerHTML = '';
    },

    /**
     * Generate speech from text.
     */
    async generateSpeech() {
        const text = document.getElementById('tts-text').value.trim();
        if (!text) {
            showToast('Please enter some text', 'error');
            return;
        }

        const resultArea = document.getElementById('tts-result');
        resultArea.innerHTML = `
            <div class="result-card">
                <p class="placeholder">Generating speech...</p>
            </div>
        `;

        try {
            // Send to API
            const response = await fetch('/api/audio/speak', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text, provider: 'edge-tts' }),
            });

            if (!response.ok) {
                throw new Error('Speech generation failed');
            }

            // Get audio blob
            const blob = await response.blob();
            const url = URL.createObjectURL(blob);

            // Show audio player
            resultArea.innerHTML = `
                <div class="result-card">
                    <h3>Generated Speech</h3>
                    <audio controls src="${url}"></audio>
                    <p class="hint">Click to play</p>
                </div>
            `;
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
     * Transcribe multiple files.
     */
    async transcribeFiles(files) {
        const resultArea = document.getElementById('stt-result');

        // Show listening state
        const statusHtml = `
            <div class="result-card">
                <p class="placeholder">Transcribing ${files.length} file(s)...</p>
            </div>
        `;
        resultArea.innerHTML = statusHtml;

        // Transcribe each file
        let allResults = [];

        for (const file of files) {
            const formData = new FormData();
            formData.append('file', file);

            try {
                const response = await fetch('/api/audio/transcribe', {
                    method: 'POST',
                    body: formData,
                });

                const data = await response.json();

                if (data.error) {
                    allResults.push({ file: file.name, error: data.error });
                } else {
                    allResults.push({ file: file.name, text: data.result });
                }
            } catch (error) {
                allResults.push({ file: file.name, error: error.message });
            }
        }

        // Show results
        let resultsHtml = '';
        for (const result of allResults) {
            if (result.error) {
                resultsHtml += `
                    <div class="result-card error">
                        <h3>${result.file}</h3>
                        <p>Error: ${result.error}</p>
                    </div>
                `;
            } else {
                resultsHtml += `
                    <div class="result-card">
                        <h3>${result.file}</h3>
                        <p class="transcription-text">${result.text}</p>
                    </div>
                `;
            }
        }

        resultArea.innerHTML = resultsHtml;
    },
};
