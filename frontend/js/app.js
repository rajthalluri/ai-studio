/**
 * Main application entry point.
 */
const App = {
    /**
     * Initialize the application.
     */
    init() {
        // Initialize all views
        ChatView.init();
        VisionView.init();
        DocsView.init();
        VoiceView.init();
        ImageGenView.init();

        // Initialize settings
        Settings.init();

        // Initialize sessions drawer
        SessionsView.init();

        // Initialize modals (vision, docs, voice, imagegen, settings)
        this.initModals();

        // Initialize provider/selector
        this.initProviderSelector();

        // Command-center UI: theme, model-health pill, Cmd+K palette
        if (typeof Theme !== 'undefined') Theme.init();
        if (typeof ModelPill !== 'undefined') ModelPill.init();
        if (typeof CommandPalette !== 'undefined') CommandPalette.init();

        // Load models if needed
        this.loadModels();
    },

    /**
     * Initialize modal behavior: close on backdrop click, close buttons,
     * and the Escape key.
     */
    initModals() {
        document.querySelectorAll('.modal').forEach(modal => {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    modal.classList.remove('active');
                }
            });
        });

        document.querySelectorAll('[data-close-modal]').forEach(btn => {
            btn.addEventListener('click', () => {
                const modal = btn.closest('.modal');
                if (modal) modal.classList.remove('active');
            });
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                const open = document.querySelectorAll('.modal.active');
                if (open.length > 0) {
                    open[open.length - 1].classList.remove('active');
                }
            }
        });
    },

    /**
     * Initialize provider selector.
     */
    initProviderSelector() {
        const providerSelect = document.getElementById('provider-select');
        if (providerSelect) {
            providerSelect.addEventListener('change', () => {
                this.loadModels();
                if (typeof ModelPill !== 'undefined') {
                    ModelPill.sync();
                    ModelPill.checkProvider(providerSelect.value);
                }
            });
        }
    },

    /**
     * Load models.
     */
    async loadModels() {
        const provider = API.getProvider();
        const selector = document.getElementById('model-select');

        if (!selector) return;

        // Show loading
        selector.innerHTML = '<option value="">Loading...</option>';

        try {
            const { models, defaultModel } = await API.getModels(provider);

            // Update selector
            if (models.length === 0) {
                selector.innerHTML = '<option value="">No models found</option>';
                if (typeof ModelPill !== 'undefined') ModelPill.sync();
                return;
            }

            // Clear and populate
            selector.innerHTML = '';

            // Default option
            const defaultOption = document.createElement('option');
            defaultOption.value = '';
            defaultOption.textContent = 'Default';
            selector.appendChild(defaultOption);

            // Add models
            models.forEach(model => {
                const option = document.createElement('option');
                option.value = model.id;
                option.textContent = model.owned_by ? `${model.id} (${model.owned_by})` : model.id;
                selector.appendChild(option);
            });

            // Preselect the configured default model when available
            if (defaultModel && models.some(m => m.id === defaultModel)) {
                selector.value = defaultModel;
            }
            if (typeof ModelPill !== 'undefined') ModelPill.sync();

        } catch (error) {
            selector.innerHTML = '<option value="">Error loading models</option>';
            if (typeof ModelPill !== 'undefined') {
                ModelPill.sync();
                ModelPill.checkProvider(provider);
            }
        }
    },
};

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    App.init();
});

/**
 * Fill the chat input from a suggestion chip.
 */
window.useSuggestion = (text) => {
    const input = document.getElementById('chat-input');
    if (!input) return;
    input.value = text;
    input.focus();
    input.dispatchEvent(new Event('input'));
};

/**
 * Open a modal by element id.
 */
window.openModal = (id) => {
    const modal = document.getElementById(id);
    if (modal) modal.classList.add('active');
};
