/**
 * Settings view logic.
 */
const Settings = {
    /**
     * Initialize the settings view.
     */
    init() {
        // Load saved settings
        this.loadSettings();

        // Initialize controls
        this.initControls();
    },

    /**
     * Load settings from localStorage.
     */
    loadSettings() {
        const saved = localStorage.getItem('ai_studio_settings');
        if (saved) {
            const settings = JSON.parse(saved);
            if (settings.provider) {
                const el = document.getElementById('settings-provider');
                if (el) el.value = settings.provider;
            }
            if (settings.base_url) {
                const el = document.getElementById('settings-base-url');
                if (el) el.value = settings.base_url;
            }
            if (settings.api_key) {
                const el = document.getElementById('settings-api-key');
                if (el) el.value = settings.api_key;
            }
            if (settings.temperature !== undefined) {
                const el = document.getElementById('settings-temperature');
                const valueEl = document.getElementById('temperature-value');
                if (el) el.value = settings.temperature;
                if (valueEl) valueEl.textContent = settings.temperature;
            }
            // Note: max_tokens is not in the UI, skip it
        }
    },

    /**
     * Initialize controls.
     */
    initControls() {
        // Provider change
        const providerSelect = document.getElementById('settings-provider');
        if (providerSelect) {
            providerSelect.addEventListener('change', (e) => {
                this.updateProviderUrl(e.target.value);
            });
        }

        // Temperature change
        const tempSlider = document.getElementById('settings-temperature');
        const tempValue = document.getElementById('temperature-value');
        if (tempSlider && tempValue) {
            tempSlider.addEventListener('input', (e) => {
                tempValue.textContent = e.target.value;
            });
        }

        // Max tokens change
        const tokensInput = document.getElementById('settings-max-tokens');
        const tokensValue = document.getElementById('max-tokens-value');
        if (tokensInput && tokensValue) {
            tokensInput.addEventListener('input', (e) => {
                tokensValue.textContent = e.target.value;
            });
        }

        // Save settings
        const saveBtn = document.getElementById('save-settings');
        if (saveBtn) {
            saveBtn.addEventListener('click', () => {
                this.saveSettings();
            });
        }

        // Reset settings
        const resetBtn = document.getElementById('reset-settings');
        if (resetBtn) {
            resetBtn.addEventListener('click', () => {
                this.resetSettings();
            });
        }

        // Close modal
        document.getElementById('close-settings').addEventListener('click', () => {
            this.hideModal();
        });

        // Click outside to close
        document.getElementById('settings-modal').addEventListener('click', (e) => {
            if (e.target.id === 'settings-modal') {
                this.hideModal();
            }
        });
    },

    /**
     * Update provider URL based on selection.
     */
    updateProviderUrl(provider) {
        const urls = {
            'lmstudio': 'http://localhost:1234/v1',
            'ollama': 'http://localhost:11434/v1',
            'omlx': 'http://127.0.0.1:9000/v1',
            'custom': '',
        };

        const urlInput = document.getElementById('settings-base-url');
        if (urlInput) {
            if (urls[provider] !== undefined) {
                urlInput.value = urls[provider];
            } else {
                urlInput.value = '';
            }
        }
    },

    /**
     * Save settings to localStorage.
     */
    saveSettings() {
        const settings = {
            provider: document.getElementById('settings-provider')?.value || 'omlx',
            base_url: document.getElementById('settings-base-url')?.value || 'http://127.0.0.1:9000/v1',
            api_key: document.getElementById('settings-api-key')?.value || '',
            temperature: parseFloat(document.getElementById('settings-temperature')?.value || '0.7'),
        };

        localStorage.setItem('ai_studio_settings', JSON.stringify(settings));

        // Update API if provider changed
        if (settings.provider) {
            window.APIProvider = settings.provider;
            window.APIKey = settings.api_key;
        }

        // Update model list
        if (typeof loadModels === 'function') {
            loadModels();
        }

        this.hideModal();
        showToast('Settings saved', 'success');
    },

    /**
     * Reset settings to default.
     */
    resetSettings() {
        const defaults = {
            provider: 'omlx',
            base_url: 'http://127.0.0.1:9000/v1',
            api_key: '',
            temperature: 0.7,
            max_tokens: 4096,
        };

        localStorage.setItem('ai_studio_settings', JSON.stringify(defaults));
        this.loadSettings();
        this.updateProviderUrl(defaults.provider);

        showToast('Settings reset to default', 'success');
    },

    /**
     * Show the settings modal.
     */
    showModal() {
        document.getElementById('settings-modal').classList.add('active');
    },

    /**
     * Hide the settings modal.
     */
    hideModal() {
        document.getElementById('settings-modal').classList.remove('active');
    },
};
