// Web Installer - ESPLoader.js Version
// Full control over UI/UX, no Shadow DOM, no imposed dialogs
// Version is defined in version.js

let currentLang = 'en';
let config = null;
let pageConfig = null;
let selectedProject = null;
let selectedProjectVersion = null;
let preferredVersionId = null;
let firmwareVersionCatalogOptions = [];
let allProjects = [];
let translations = {}; // Will be loaded from lang files
let esploader = null; // ESPLoader instance
let port = null; // Serial port
let monitorPort = null; // Serial port for monitor
let monitorReader = null; // Monitor reader reference
let monitorRunning = false; // Monitor state flag
let firstUserInteractionDone = false; // Track first click for browser check audio
let browserErrorSoundPlayed = false; // Track if browser error sound already played

/** Install stepper (6 steps); all false until user runs the flow */
let installStepSelection = false;
let installStepPort = false;
let installStepConnect = false;
let installStepDownload = false;
let installStepEraseWrite = false;
let installStepBinWriteLatched = false;
let installStepFlashComplete = false;
let installWizardFlashRunning = false;
let installStepErrorIndex = -1;
let installStepperMode = 'flash'; // flash | monitor
let monitorStepSelection = false;
let monitorStepPort = false;
let monitorStepConnect = false;
let monitorStepErrorIndex = -1;
let themeModePreference = 'auto'; // light | auto | dark
let themeMediaQuery = null;

// Audio queue system to prevent sound overlap
let audioQueue = [];
let isPlayingAudio = false;

// Process audio queue
async function processAudioQueue() {
    if (isPlayingAudio || audioQueue.length === 0) {
        return;
    }
    
    isPlayingAudio = true;
    const { soundPath, volume, event } = audioQueue.shift();
    
    // Log what's playing
    console.log(`🔊 Playing audio: ${event} | Path: ${soundPath} | Volume: ${volume} | Queue remaining: ${audioQueue.length}`);
    
    try {
        const audio = new Audio(soundPath);
        audio.volume = volume;
        
        // Wait for audio to finish playing
        await new Promise((resolve, reject) => {
            audio.onended = () => {
                console.log(`✅ Finished audio: ${event}`);
                resolve();
            };
            audio.onerror = reject;
            audio.play().catch(reject);
        });
    } catch (error) {
        console.log(`❌ Could not play audio for ${event}:`, error);
    }
    
    isPlayingAudio = false;
    
    // Process next sound in queue
    if (audioQueue.length > 0) {
        processAudioQueue();
    }
}

// Unified audio feedback system with verbosity levels
// Plays audio at different stages of the flash process based on verbosity setting
function playAudioFeedback(event) {
    // Check if audio feedback is enabled
    if (!pageConfig?.audio_feedback?.enabled) {
        return;
    }
    
    const verbosity = pageConfig.audio_feedback.verbosity || 'normal';
    const volume = pageConfig.audio_feedback.volume || 0.7;
    const events = pageConfig.audio_feedback.events || {};
    
    // Define verbosity levels - which events play at each level
    const verbosityLevels = {
        minimal: ['start', 'success', 'error'],
        normal: ['start', 'boot_prompt', 'connected', 'erasing', 'flashing_start', 'success', 'error'],
        verbose: ['start', 'dialog_open', 'port_selected', 'boot_prompt', 'connecting', 'connected', 
                  'erasing', 'erase_complete', 'flashing_start', 'flashing_progress', 
                  'writing_complete', 'rebooting', 'success', 'error']
    };
    
    // Check if this event should play at current verbosity level
    const allowedEvents = verbosityLevels[verbosity] || verbosityLevels.normal;
    if (!allowedEvents.includes(event) && !event.startsWith('error_')) {
        return;
    }
    
    // Get sound path for this event
    let soundPath = events[event];
    
    // If event is an error category, check for specific error sound
    if (event.startsWith('error_')) {
        const category = event.replace('error_', '');
        soundPath = events[`error_${category}`] || events.error || 'sounds/error.mp3';
    }
    
    // Trim whitespace and check if sound path is valid
    if (soundPath && typeof soundPath === 'string') {
        soundPath = soundPath.trim();
    }
    
    // If no sound configured or empty string, skip
    if (!soundPath || soundPath === "") {
        return;
    }
    
    // Replace [lang] placeholder with current language code
    if (soundPath.includes('[lang]')) {
        const langCode = currentLang || 'en'; // Fallback to 'en' if not set
        soundPath = soundPath.split('[lang]').join(langCode); // Simple string replacement
        console.log(`Audio path resolved: ${soundPath} (language: ${langCode})`);
    }
    
    // Add to queue instead of playing immediately
    audioQueue.push({ soundPath, volume, event });
    processAudioQueue();
}

// Legacy function wrappers for backward compatibility
function playCongratulationsSound() {
    playAudioFeedback('success');
}

function playStartSound() {
    playAudioFeedback('start');
}

function playErrorSound(errorMessage) {
    const category = categorizeError(errorMessage);
    playAudioFeedback(`error_${category}`);
}

const DEFAULT_FLASH_BAUDRATE_OPTIONS = [921600, 460800, 230400, 115200];
const DEFAULT_FLASH_BAUDRATE = 921600;
const DEFAULT_MONITOR_BAUDRATE_OPTIONS = [2000000, 1500000, 1000000, 921600, 460800, 230400, 115200, 74880, 57600, 38400, 19200, 9600];
const DEFAULT_MONITOR_BAUDRATE = 115200;

function getFlashBaudrateConfig() {
    const raw = pageConfig?.flash_baudrate;
    let options = [...DEFAULT_FLASH_BAUDRATE_OPTIONS];
    if (raw?.options && Array.isArray(raw.options)) {
        const parsed = raw.options
            .map(x => parseInt(x, 10))
            .filter(n => Number.isFinite(n) && n > 0);
        if (parsed.length) options = parsed;
    }
    let def = parseInt(raw?.default, 10);
    if (!Number.isFinite(def) || !options.includes(def)) {
        def = options.includes(DEFAULT_FLASH_BAUDRATE) ? DEFAULT_FLASH_BAUDRATE : options[0];
    }
    // macOS override: lower default baudrate to improve flash stability
    if (getBrowserInfo().os === 'macOS' && options.includes(115200)) {
        def = 115200;
    }
    return { options, default: def };
}

function getSelectedFlashBaudrate() {
    const { options, default: def } = getFlashBaudrateConfig();
    const root = document.getElementById('flashBaudrateDropdown');
    if (!root) {
        const saved = localStorage.getItem('flashBaudrate');
        const n = parseInt(saved, 10);
        if (Number.isFinite(n) && n > 0 && options.includes(n)) return n;
        return def;
    }
    const v = parseInt(root.dataset.selectedBaudrate, 10);
    if (Number.isFinite(v) && v > 0 && options.includes(v)) return v;
    return def;
}

function closeFlashBaudrateDropdown() {
    const root = document.getElementById('flashBaudrateDropdown');
    const btn = document.getElementById('flashBaudrateDropdownBtn');
    const list = document.getElementById('flashBaudrateDropdownList');
    if (!root || !btn || !list) return;
    root.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    list.hidden = true;
}

function openFlashBaudrateDropdown() {
    const root = document.getElementById('flashBaudrateDropdown');
    const btn = document.getElementById('flashBaudrateDropdownBtn');
    const list = document.getElementById('flashBaudrateDropdownList');
    if (!root || !btn || !list) return;
    root.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    list.hidden = false;
}

function syncFlashBaudrateDropdownAriaSelected(rate) {
    const list = document.getElementById('flashBaudrateDropdownList');
    if (!list) return;
    const key = String(rate);
    list.querySelectorAll('[role="option"]').forEach(el => {
        el.setAttribute('aria-selected', el.dataset.baudrate === key ? 'true' : 'false');
    });
}

function setFlashBaudrateSelection(rate, opts = {}) {
    const root = document.getElementById('flashBaudrateDropdown');
    const btn = document.getElementById('flashBaudrateDropdownBtn');
    const valueEl = document.getElementById('flashBaudrateDropdownValue');
    if (!root || !valueEl) return;
    const { options } = getFlashBaudrateConfig();
    const useRate = options.includes(rate) ? rate : getFlashBaudrateConfig().default;
    root.dataset.selectedBaudrate = String(useRate);
    valueEl.textContent = String(useRate);
    if (btn) {
        btn.title = String(useRate);
    }
    syncFlashBaudrateDropdownAriaSelected(useRate);
    if (opts.persist !== false) {
        localStorage.setItem('flashBaudrate', String(useRate));
    }
}

function attachFlashBaudrateDropdownShellOnce() {
    if (attachFlashBaudrateDropdownShellOnce._done) return;
    const btn = document.getElementById('flashBaudrateDropdownBtn');
    const root = document.getElementById('flashBaudrateDropdown');
    const list = document.getElementById('flashBaudrateDropdownList');
    if (!btn || !root || !list) return;
    attachFlashBaudrateDropdownShellOnce._done = true;

    btn.addEventListener('click', e => {
        e.stopPropagation();
        if (!root.classList.contains('open')) {
            openFlashBaudrateDropdown();
            const sel = list.querySelector('[role="option"][aria-selected="true"]') || list.querySelector('[role="option"]');
            sel?.focus();
        } else {
            closeFlashBaudrateDropdown();
        }
    });

    btn.addEventListener('keydown', e => {
        if (e.key === 'Escape' && root.classList.contains('open')) {
            e.preventDefault();
            closeFlashBaudrateDropdown();
            return;
        }
        if (e.key === 'ArrowDown' && root.classList.contains('open')) {
            e.preventDefault();
            (list.querySelector('[role="option"][aria-selected="true"]') || list.querySelector('[role="option"]'))?.focus();
            return;
        }
        if ((e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') && !root.classList.contains('open')) {
            e.preventDefault();
            openFlashBaudrateDropdown();
            (list.querySelector('[role="option"][aria-selected="true"]') || list.querySelector('[role="option"]'))?.focus();
        }
    });

    list.addEventListener('keydown', e => {
        const items = [...list.querySelectorAll('[role="option"]')];
        const i = items.indexOf(document.activeElement);
        if (e.key === 'Escape') {
            e.preventDefault();
            closeFlashBaudrateDropdown();
            btn.focus();
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (items.length === 0) return;
            const next = i >= 0 ? (i + 1) % items.length : 0;
            items[next].focus();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (items.length === 0) return;
            const next = i <= 0 ? items.length - 1 : i - 1;
            items[next].focus();
        } else if (e.key === 'Home') {
            e.preventDefault();
            items[0]?.focus();
        } else if (e.key === 'End') {
            e.preventDefault();
            items[items.length - 1]?.focus();
        }
    });

    document.addEventListener('click', () => {
        if (root.classList.contains('open')) {
            closeFlashBaudrateDropdown();
        }
    });

    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape' || !root.classList.contains('open')) return;
        const t = document.activeElement;
        if (t && (t === btn || list.contains(t))) return;
        closeFlashBaudrateDropdown();
    });
}

function initFlashBaudrateSelector() {
    const root = document.getElementById('flashBaudrateDropdown');
    const btn = document.getElementById('flashBaudrateDropdownBtn');
    const list = document.getElementById('flashBaudrateDropdownList');
    if (!root || !btn || !list) return;

    const { options, default: defaultBaud } = getFlashBaudrateConfig();

    list.textContent = '';
    options.forEach(rate => {
        const li = document.createElement('li');
        li.className = 'flash-baudrate-dropdown-item';
        li.setAttribute('role', 'option');
        li.tabIndex = -1;
        li.dataset.baudrate = String(rate);
        li.textContent = String(rate);

        li.addEventListener('click', e => {
            e.stopPropagation();
            setFlashBaudrateSelection(rate);
            closeFlashBaudrateDropdown();
            btn.focus();
        });

        li.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setFlashBaudrateSelection(rate);
                closeFlashBaudrateDropdown();
                btn.focus();
            }
        });

        list.appendChild(li);
    });

    const saved = localStorage.getItem('flashBaudrate');
    const savedNum = parseInt(saved, 10);
    let initial = defaultBaud;
    if (Number.isFinite(savedNum) && options.includes(savedNum)) {
        initial = savedNum;
    } else if (saved) {
        localStorage.setItem('flashBaudrate', String(defaultBaud));
    }

    setFlashBaudrateSelection(initial, { persist: false });

    attachFlashBaudrateDropdownShellOnce();
}

function getMonitorBaudrateConfig() {
    const raw = pageConfig?.serial_monitor;
    let options = [...DEFAULT_MONITOR_BAUDRATE_OPTIONS];
    if (raw?.options && Array.isArray(raw.options)) {
        const parsed = raw.options
            .map(x => parseInt(x, 10))
            .filter(n => Number.isFinite(n) && n > 0);
        if (parsed.length) options = parsed;
    }
    let def = parseInt(raw?.default, 10);
    if (!Number.isFinite(def) || !options.includes(def)) {
        def = options.includes(DEFAULT_MONITOR_BAUDRATE) ? DEFAULT_MONITOR_BAUDRATE : options[0];
    }
    return { options, default: def };
}

function getSelectedMonitorBaudrate() {
    const { options, default: def } = getMonitorBaudrateConfig();
    const root = document.getElementById('monitorBaudrateDropdown');
    if (!root) {
        const saved = localStorage.getItem('monitorBaudrate');
        const n = parseInt(saved, 10);
        if (Number.isFinite(n) && n > 0 && options.includes(n)) return n;
        return def;
    }
    const v = parseInt(root.dataset.selectedBaudrate, 10);
    if (Number.isFinite(v) && v > 0 && options.includes(v)) return v;
    return def;
}

function closeMonitorBaudrateDropdown() {
    const root = document.getElementById('monitorBaudrateDropdown');
    const btn = document.getElementById('monitorBaudrateDropdownBtn');
    const list = document.getElementById('monitorBaudrateDropdownList');
    if (!root || !btn || !list) return;
    root.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    list.hidden = true;
}

function openMonitorBaudrateDropdown() {
    const root = document.getElementById('monitorBaudrateDropdown');
    const btn = document.getElementById('monitorBaudrateDropdownBtn');
    const list = document.getElementById('monitorBaudrateDropdownList');
    if (!root || !btn || !list) return;
    root.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    list.hidden = false;
}

function syncMonitorBaudrateDropdownAriaSelected(rate) {
    const list = document.getElementById('monitorBaudrateDropdownList');
    if (!list) return;
    const key = String(rate);
    list.querySelectorAll('[role="option"]').forEach(el => {
        el.setAttribute('aria-selected', el.dataset.baudrate === key ? 'true' : 'false');
    });
}

function setMonitorBaudrateSelection(rate, opts = {}) {
    const root = document.getElementById('monitorBaudrateDropdown');
    const btn = document.getElementById('monitorBaudrateDropdownBtn');
    const valueEl = document.getElementById('monitorBaudrateDropdownValue');
    if (!root || !valueEl) return;
    const { options } = getMonitorBaudrateConfig();
    const useRate = options.includes(rate) ? rate : getMonitorBaudrateConfig().default;
    root.dataset.selectedBaudrate = String(useRate);
    valueEl.textContent = String(useRate);
    if (btn) {
        btn.title = String(useRate);
    }
    syncMonitorBaudrateDropdownAriaSelected(useRate);
    if (opts.persist !== false) {
        localStorage.setItem('monitorBaudrate', String(useRate));
    }
}

function attachMonitorBaudrateDropdownShellOnce() {
    if (attachMonitorBaudrateDropdownShellOnce._done) return;
    const btn = document.getElementById('monitorBaudrateDropdownBtn');
    const root = document.getElementById('monitorBaudrateDropdown');
    const list = document.getElementById('monitorBaudrateDropdownList');
    if (!btn || !root || !list) return;
    attachMonitorBaudrateDropdownShellOnce._done = true;

    btn.addEventListener('click', e => {
        e.stopPropagation();
        if (!root.classList.contains('open')) {
            openMonitorBaudrateDropdown();
            const sel = list.querySelector('[role="option"][aria-selected="true"]') || list.querySelector('[role="option"]');
            sel?.focus();
        } else {
            closeMonitorBaudrateDropdown();
        }
    });

    btn.addEventListener('keydown', e => {
        if (e.key === 'Escape' && root.classList.contains('open')) {
            e.preventDefault();
            closeMonitorBaudrateDropdown();
            return;
        }
        if (e.key === 'ArrowDown' && root.classList.contains('open')) {
            e.preventDefault();
            (list.querySelector('[role="option"][aria-selected="true"]') || list.querySelector('[role="option"]'))?.focus();
            return;
        }
        if ((e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') && !root.classList.contains('open')) {
            e.preventDefault();
            openMonitorBaudrateDropdown();
            (list.querySelector('[role="option"][aria-selected="true"]') || list.querySelector('[role="option"]'))?.focus();
        }
    });

    list.addEventListener('keydown', e => {
        const items = [...list.querySelectorAll('[role="option"]')];
        const i = items.indexOf(document.activeElement);
        if (e.key === 'Escape') {
            e.preventDefault();
            closeMonitorBaudrateDropdown();
            btn.focus();
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (items.length === 0) return;
            const next = i >= 0 ? (i + 1) % items.length : 0;
            items[next].focus();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (items.length === 0) return;
            const next = i <= 0 ? items.length - 1 : i - 1;
            items[next].focus();
        } else if (e.key === 'Home') {
            e.preventDefault();
            items[0]?.focus();
        } else if (e.key === 'End') {
            e.preventDefault();
            items[items.length - 1]?.focus();
        }
    });

    document.addEventListener('click', () => {
        if (root.classList.contains('open')) {
            closeMonitorBaudrateDropdown();
        }
    });

    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape' || !root.classList.contains('open')) return;
        const t = document.activeElement;
        if (t && (t === btn || list.contains(t))) return;
        closeMonitorBaudrateDropdown();
    });
}

function initMonitorBaudrateSelector() {
    const root = document.getElementById('monitorBaudrateDropdown');
    const btn = document.getElementById('monitorBaudrateDropdownBtn');
    const list = document.getElementById('monitorBaudrateDropdownList');
    if (!root || !btn || !list) return;

    const { options, default: defaultBaud } = getMonitorBaudrateConfig();

    list.textContent = '';
    options.forEach(rate => {
        const li = document.createElement('li');
        li.className = 'flash-baudrate-dropdown-item';
        li.setAttribute('role', 'option');
        li.tabIndex = -1;
        li.dataset.baudrate = String(rate);
        li.textContent = String(rate);

        li.addEventListener('click', e => {
            e.stopPropagation();
            setMonitorBaudrateSelection(rate);
            closeMonitorBaudrateDropdown();
            btn.focus();
        });

        li.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setMonitorBaudrateSelection(rate);
                closeMonitorBaudrateDropdown();
                btn.focus();
            }
        });

        list.appendChild(li);
    });

    const saved = localStorage.getItem('monitorBaudrate');
    const savedNum = parseInt(saved, 10);
    let initial = defaultBaud;
    if (Number.isFinite(savedNum) && options.includes(savedNum)) {
        initial = savedNum;
    } else if (saved) {
        localStorage.setItem('monitorBaudrate', String(defaultBaud));
    }

    setMonitorBaudrateSelection(initial, { persist: false });

    attachMonitorBaudrateDropdownShellOnce();
}

function resetInstallWizardProgress() {
    installStepperMode = 'flash';
    installStepSelection = false;
    installStepPort = false;
    installStepConnect = false;
    installStepDownload = false;
    installStepEraseWrite = false;
    installStepBinWriteLatched = false;
    installStepFlashComplete = false;
    installWizardFlashRunning = false;
    installStepErrorIndex = -1;
}

function resetMonitorWizardProgress() {
    monitorStepSelection = false;
    monitorStepPort = false;
    monitorStepConnect = false;
    monitorStepErrorIndex = -1;
}

function computeInstallStepErrorIndex() {
    if (installStepFlashComplete) return -1;
    if (installStepEraseWrite) return 5;
    if (installStepDownload) return 4;
    if (installStepConnect) return 3;
    if (installStepPort) return 2;
    if (installStepSelection) return 1;
    return 0;
}

function computeMonitorStepErrorIndex() {
    if (monitorStepConnect) return -1;
    if (monitorStepPort) return 2;
    if (monitorStepSelection) return 1;
    return 0;
}

function updateInstallStepper() {
    const roots = Array.from(document.querySelectorAll('.install-stepper'));
    if (roots.length === 0) return;

    const isMonitorMode = installStepperMode === 'monitor';
    const done = isMonitorMode
        ? [monitorStepSelection, monitorStepPort, monitorStepConnect]
        : [
            installStepSelection,
            installStepPort,
            installStepConnect,
            installStepDownload,
            installStepEraseWrite,
            installStepFlashComplete
        ];

    let currentIndex = done.findIndex(v => !v);
    if (currentIndex < 0) currentIndex = done.length - 1;
    const forcedErrorIndex = isMonitorMode ? monitorStepErrorIndex : installStepErrorIndex;
    if (forcedErrorIndex >= 0) currentIndex = forcedErrorIndex;

    roots.forEach((root) => {
        root.classList.toggle('install-stepper-monitor-mode', isMonitorMode);
        const steps = root.querySelectorAll('.install-stepper-step');
        steps.forEach((step, i) => {
            const isVisible = i < done.length;
            const isDone = isVisible && !!done[i];
            const isCurrent = !isDone && i === currentIndex;
            const isError = forcedErrorIndex === i;
            step.classList.toggle('is-hidden-step', !isVisible);
            step.classList.toggle('is-done', isDone);
            step.classList.toggle('is-current', isCurrent);
            step.classList.toggle('is-error', isError);
            step.classList.toggle('is-pending', !isDone && !isCurrent);
            step.setAttribute('aria-current', isCurrent ? 'step' : 'false');
        });

        root.querySelectorAll('.install-stepper-connector').forEach((seg, i) => {
            const isVisible = i < done.length - 1;
            seg.classList.toggle('is-hidden-step', !isVisible);
            if (!isVisible) {
                seg.classList.remove('is-filled', 'is-flow', 'is-error');
                return;
            }
            const leftDone = !!done[i];
            const rightDone = !!done[i + 1];
            const rightCurrent = forcedErrorIndex < 0 && (i + 1) === currentIndex && !rightDone;
            const rightError = forcedErrorIndex >= 0 && (i + 1) === forcedErrorIndex;

            seg.classList.toggle('is-filled', leftDone && rightDone);
            seg.classList.toggle('is-flow', leftDone && rightCurrent);
            seg.classList.toggle('is-error', leftDone && rightError);
        });
    });
}

function syncInstallStepperLabels() {
    const keys = installStepperMode === 'monitor'
        ? [
            'wizardStepSelection',
            'wizardStepPort',
            'wizardStepConnect',
            '',
            '',
            ''
        ]
        : [
            'wizardStepSelection',
            'wizardStepPort',
            'wizardStepConnect',
            'wizardStepDownload',
            'wizardStepErase',
            'wizardStepFlashDone'
        ];
    keys.forEach((key, i) => {
        const top = document.getElementById(`installStepperLabel${i}`);
        if (top) top.textContent = key ? translate(key) : '';
        const bottom = document.getElementById(`installStepperBottomLabel${i}`);
        if (bottom) bottom.textContent = key ? translate(key) : '';
    });
    document.querySelectorAll('.install-stepper')
        .forEach((nav) => nav.setAttribute('aria-label', translate('wizardAriaLabel')));
}

function getStoredTheme() {
    return localStorage.getItem('installerTheme');
}

function resolveEffectiveTheme(mode) {
    if (mode === 'dark' || mode === 'light') return mode;
    const prefersDark = !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    return prefersDark ? 'dark' : 'light';
}

function updateThemeModeSwitchUI(mode) {
    const map = {
        light: document.getElementById('themeModeLightBtn'),
        auto: document.getElementById('themeModeAutoBtn'),
        dark: document.getElementById('themeModeDarkBtn')
    };
    Object.entries(map).forEach(([key, el]) => {
        if (!el) return;
        const active = key === mode;
        el.classList.toggle('is-active', active);
        el.setAttribute('aria-checked', active ? 'true' : 'false');
    });
}

function updateHeaderLogoForTheme(themeMode) {
    const logo = document.getElementById('headerLogo');
    if (!logo || !pageConfig?.branding) return;

    const isDark = themeMode === 'dark';
    const lightLogo = pageConfig.branding.logo;
    const darkLogo = pageConfig.branding.logo_dark || lightLogo;
    const targetLogo = isDark ? darkLogo : lightLogo;

    if (!targetLogo) {
        logo.classList.remove('visible');
        return;
    }

    logo.onerror = () => {
        if (isDark && darkLogo && darkLogo !== lightLogo && lightLogo) {
            logo.onerror = () => logo.classList.remove('visible');
            logo.src = lightLogo;
            logo.classList.add('visible');
            return;
        }
        logo.classList.remove('visible');
    };

    logo.src = targetLogo;
    logo.classList.add('visible');
}

function applyTheme(mode, opts = {}) {
    const preferred = (mode === 'light' || mode === 'dark' || mode === 'auto') ? mode : 'auto';
    themeModePreference = preferred;
    const effective = resolveEffectiveTheme(preferred);
    document.documentElement.setAttribute('data-theme', effective);
    document.documentElement.setAttribute('data-theme-mode', preferred);
    if (document.body) {
        document.body.setAttribute('data-theme', effective);
        document.body.setAttribute('data-theme-mode', preferred);
        document.body.classList.toggle('dark-theme', effective === 'dark');
    }
    updateHeaderLogoForTheme(effective);
    if (opts.persist) {
        localStorage.setItem('installerTheme', preferred);
    }
    updateThemeModeSwitchUI(preferred);
}

function initThemeToggle() {
    const lightBtn = document.getElementById('themeModeLightBtn');
    const autoBtn = document.getElementById('themeModeAutoBtn');
    const darkBtn = document.getElementById('themeModeDarkBtn');
    if (!lightBtn || !autoBtn || !darkBtn || initThemeToggle._done) return;
    initThemeToggle._done = true;
    const stored = getStoredTheme();
    if (stored === 'light' || stored === 'dark' || stored === 'auto') {
        applyTheme(stored, { persist: false });
    } else {
        applyTheme('auto', { persist: false });
    }
    lightBtn.addEventListener('click', () => applyTheme('light', { persist: true }));
    autoBtn.addEventListener('click', () => applyTheme('auto', { persist: true }));
    darkBtn.addEventListener('click', () => applyTheme('dark', { persist: true }));

    if (window.matchMedia) {
        themeMediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        themeMediaQuery.addEventListener('change', () => {
            if (themeModePreference === 'auto') {
                applyTheme('auto', { persist: false });
            }
        });
    }
}

function isVersionSelectorEnabled() {
    return pageConfig?.firmware_versions?.enabled !== false;
}

function getProjectVersions(project) {
    if (!project || !Array.isArray(project.versions)) return [];
    return project.versions.filter(v => v && v.enabled !== false);
}

function getVersionById(project, versionId) {
    if (!versionId) return null;
    const versions = getProjectVersions(project);
    return versions.find((v, idx) => (v.id || v.version || `v${idx}`) === versionId) || null;
}

function getActiveProjectVersion(project) {
    const versions = getProjectVersions(project);
    if (versions.length === 0) return null;
    return versions.find(v => v.active === true) || versions[0];
}

function getCurrentProjectVersion(project) {
    const globalPreferred = getVersionById(project, preferredVersionId);
    if (globalPreferred) return globalPreferred;

    if (project && selectedProject === project && selectedProjectVersion) {
        return selectedProjectVersion;
    }

    return getActiveProjectVersion(project);
}

function getProjectDisplayVersion(project) {
    const currentVersion = getCurrentProjectVersion(project);
    if (currentVersion?.version) return currentVersion.version;
    const activeVersion = getActiveProjectVersion(project);
    if (activeVersion?.version) return activeVersion.version;
    return project?.version || '';
}

function getProjectReleaseNotes(project) {
    const currentVersion = getCurrentProjectVersion(project);
    if (currentVersion?.releaseNotes) return currentVersion.releaseNotes;
    const activeVersion = getActiveProjectVersion(project);
    if (activeVersion?.releaseNotes) return activeVersion.releaseNotes;
    return project?.releaseNotes || '';
}

function getProjectDownloadFirmware(project) {
    const currentVersion = getCurrentProjectVersion(project);
    if (currentVersion?.downloadFirmware) {
        return currentVersion.downloadFirmware;
    }
    const root = currentVersion?.firmware?.root;
    if (root) {
        return `firmware/${root}/esp3dfw.bin`;
    }
    return project?.downloadFirmware || '';
}

// U35: debug symbols package (.elf) of the selected version, if config.json gives one.
function getProjectDownloadSymbols(project) {
    const currentVersion = getCurrentProjectVersion(project);
    return currentVersion?.downloadSymbols || '';
}

// U17: a version can suggest "Erase all flash memory" without ticking it.
// config.json versions[].eraseAllNote holds the lang key of the text (e.g. "eraseAllNoteA14").
function updateEraseAllNote() {
    const noteEl = document.getElementById('eraseAllNote');
    if (!noteEl) return;
    const key = selectedProjectVersion?.eraseAllNote;
    if (typeof key === 'string' && key) {
        noteEl.textContent = translate(key);
        noteEl.hidden = false;
    } else {
        noteEl.textContent = '';
        noteEl.hidden = true;
    }
}

function inferLegacyVersionId(projectId) {
    const legacyMap = {
        btpendantfluidnc8bt: '2.0.0a12',
        btpendantfluidnc8wifi: '2.0.0a12',
        btpendantfluidnc4bt: '2.0.0a12',
        btpendantfluidnc4wifi: '2.0.0a12'
    };
    return legacyMap[projectId] || null;
}

function resolveVersionCounts(project, projectCounts, currentVersion) {
    if (!projectCounts) return null;
    const versionsMap = projectCounts.versions;
    if (!versionsMap || typeof versionsMap !== 'object') {
        return null;
    }

    const candidateIds = [
        currentVersion?.id || null,
        currentVersion?.version || null
    ].filter(Boolean);

    for (const id of candidateIds) {
        if (versionsMap[id]) {
            console.log(`[FlashCounts] ${project?.id}: matched versions key "${id}"`);
            return versionsMap[id];
        }
    }

    const byVersionField = Object.values(versionsMap).find(v => v?.version && candidateIds.includes(v.version));
    if (byVersionField) {
        console.log(`[FlashCounts] ${project?.id}: matched by inner version field`);
        return byVersionField;
    }

    console.log(`[FlashCounts] ${project?.id}: no version match for candidates`, candidateIds);
    return null;
}

function buildVersionBadgeElement(project) {
    const displayVersion = getProjectDisplayVersion(project);
    const releaseNotes = getProjectReleaseNotes(project);
    if (!displayVersion) return null;

    if (releaseNotes) {
        const versionLink = document.createElement('a');
        versionLink.className = 'project-version project-version-link';
        versionLink.href = releaseNotes;
        versionLink.target = '_blank';
        versionLink.rel = 'noopener';
        versionLink.title = translate('whatsNew') || "What's New";
        versionLink.innerHTML = `<span class="version-text">Version: ${displayVersion}</span><span class="version-icon">📋</span>`;
        return versionLink;
    }

    const version = document.createElement('span');
    version.className = 'project-version';
    version.textContent = `Version: ${displayVersion}`;
    return version;
}

function refreshProjectVersionInCarousel(projectIndex) {
    if (projectIndex < 0 || projectIndex >= carouselProjects.length) return;
    const project = carouselProjects[projectIndex];
    const cards = document.querySelectorAll(`.project-card[data-project-index="${projectIndex}"]`);

    cards.forEach(card => {
        const badgesContainer = card.querySelector('.project-badges-row');
        if (!badgesContainer) return;

        const currentVersionEl = badgesContainer.querySelector('.project-version');
        if (currentVersionEl) {
            currentVersionEl.remove();
        }

        const versionEl = buildVersionBadgeElement(project);
        if (versionEl) {
            badgesContainer.appendChild(versionEl);
        }

        const downloadLink = card.querySelector('.firmware-download-link');
        if (downloadLink) {
            const downloadHref = getProjectDownloadFirmware(project);
            if (downloadHref) {
                downloadLink.href = downloadHref;
                downloadLink.style.display = '';
            } else {
                downloadLink.style.display = 'none';
            }
        }

        const symbolsLink = card.querySelector('.firmware-symbols-link');
        if (symbolsLink) {
            const symbolsHref = getProjectDownloadSymbols(project);
            if (symbolsHref) {
                symbolsLink.href = symbolsHref;
                symbolsLink.style.display = '';
            } else {
                symbolsLink.style.display = 'none';
            }
        }
    });
}

function updateSelectedProjectInfo(project) {
    if (!project) return;

    const nameEl = document.getElementById('selectedProjectName');
    const versionEl = document.getElementById('selectedProjectVersion');
    const descEl = document.getElementById('selectedProjectDesc');

    if (nameEl) {
        nameEl.textContent = project.name;
    }

    const selectedVersionText = getProjectDisplayVersion(project);
    if (versionEl) {
        versionEl.textContent = selectedVersionText ? `${translate('version')}: ${selectedVersionText}` : '';
    }

    if (descEl) {
        const description = project.description[currentLang] || project.description.en;
        descEl.textContent = description;
    }

}

function applyProjectVersionDefaults() {
    if (!config?.projects || !Array.isArray(config.projects)) return;
    config.projects.forEach(project => {
        const activeVersion = getActiveProjectVersion(project);
        if (!activeVersion) return;
        if (!project.version && activeVersion.version) {
            project.version = activeVersion.version;
        }
        if (!project.releaseNotes && activeVersion.releaseNotes) {
            project.releaseNotes = activeVersion.releaseNotes;
        }
        if (!project.firmware && activeVersion.firmware) {
            project.firmware = activeVersion.firmware;
        }
    });
}

const DEFAULT_VERSION_TAG_PRESETS = {
    latest: { icon: '⭐', short: 'Latest' },
    last: { icon: '⭐', short: 'Last' },
    stable: { icon: '✓', short: 'Stable' },
    new: { icon: '✨', short: 'New' },
    preview: { icon: '🔭', short: 'Preview' },
    beta: { icon: '🧪', short: 'Beta' },
    legacy: { icon: '📦', short: 'Legacy' },
    rc: { icon: '◉', short: 'RC' }
};

function normalizeOneTagPreset(key, val) {
    if (typeof val === 'string') {
        const icon = val.trim();
        if (!icon) return null;
        return { icon, short: key };
    }
    if (!val || typeof val !== 'object') return null;
    const icon = typeof val.icon === 'string' ? val.icon.trim() : '';
    const shortRaw = typeof val.short === 'string' ? val.short.trim()
        : (typeof val.label === 'string' ? val.label.trim() : '');
    if (!icon && !shortRaw) return null;
    return {
        icon: icon || '🏷',
        short: shortRaw || key
    };
}

function mergeVersionTagPresets(fromPage) {
    const merged = { ...DEFAULT_VERSION_TAG_PRESETS };
    if (!fromPage || typeof fromPage !== 'object') return merged;
    Object.entries(fromPage).forEach(([key, val]) => {
        const normalized = normalizeOneTagPreset(key, val);
        if (normalized) merged[key] = normalized;
    });
    return merged;
}

function getVersionTagPresets() {
    const fromPage = pageConfig?.firmware_versions?.tag_presets
        ?? pageConfig?.firmware_version_tag_presets;
    return mergeVersionTagPresets(fromPage);
}

function getVersionOptionTagDisplay(option) {
    if (!option) return null;
    const tagIcon = option.tagIcon ? String(option.tagIcon).trim() : '';
    const tagLabel = option.tagLabel ? String(option.tagLabel).trim() : '';
    const tag = option.tag ? String(option.tag).trim() : '';

    if (tagIcon) {
        return {
            icon: tagIcon,
            text: tagLabel,
            title: [tagLabel, tag].filter(Boolean).join(' · ') || tagIcon
        };
    }
    if (tag) {
        const key = tag.toLowerCase();
        const preset = getVersionTagPresets()[key];
        if (preset) {
            return {
                icon: preset.icon,
                text: tagLabel || preset.short,
                title: tagLabel ? `${preset.short} (${tagLabel})` : preset.short
            };
        }
        return {
            icon: '🏷',
            text: tagLabel || tag,
            title: tag
        };
    }
    if (tagLabel) {
        return { icon: '🏷', text: tagLabel, title: tagLabel };
    }
    return null;
}

function fillFirmwareVersionTagPill(pillEl, display) {
    if (!pillEl) return;
    pillEl.textContent = '';
    if (!display || (!display.icon && !display.text)) {
        pillEl.hidden = true;
        return;
    }
    pillEl.hidden = false;
    if (display.icon) {
        const iconSpan = document.createElement('span');
        iconSpan.className = 'firmware-version-tag-icon';
        iconSpan.setAttribute('aria-hidden', 'true');
        iconSpan.textContent = display.icon;
        pillEl.appendChild(iconSpan);
    }
    if (display.text) {
        const textSpan = document.createElement('span');
        textSpan.className = 'firmware-version-tag-text';
        textSpan.textContent = display.text;
        pillEl.appendChild(textSpan);
    }
}

function collectAvailableVersionOptions(projects) {
    const map = new Map();
    (projects || []).forEach(project => {
        getProjectVersions(project).forEach((versionItem, index) => {
            const optionId = versionItem.id || versionItem.version || `v${index}`;
            const tagRaw = versionItem.versionTag ?? versionItem.tag;
            const tag = typeof tagRaw === 'string' ? tagRaw.trim() : (tagRaw || '');
            const tagIconRaw = versionItem.versionTagIcon ?? versionItem.tagIcon;
            const tagIcon = typeof tagIconRaw === 'string' ? tagIconRaw.trim() : (tagIconRaw || '');
            const tagLabelRaw = versionItem.versionTagLabel ?? versionItem.tagLabel;
            const tagLabel = typeof tagLabelRaw === 'string' ? tagLabelRaw.trim() : (tagLabelRaw || '');

            const entry = {
                id: optionId,
                label: versionItem.label || versionItem.version || optionId,
                tag: tag || null,
                tagIcon: tagIcon || null,
                tagLabel: tagLabel || null
            };

            if (!map.has(optionId)) {
                map.set(optionId, entry);
            } else {
                const cur = map.get(optionId);
                if (!cur.tag && !cur.tagIcon && !cur.tagLabel) {
                    cur.tag = entry.tag;
                    cur.tagIcon = entry.tagIcon;
                    cur.tagLabel = entry.tagLabel;
                }
            }
        });
    });
    return Array.from(map.values());
}

const VERSION_COLLATOR = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: 'base'
});

function compareCatalogVersionOptionsDesc(a, b) {
    const aKey = String(a?.label || a?.id || '');
    const bKey = String(b?.label || b?.id || '');
    return VERSION_COLLATOR.compare(bKey, aKey);
}

function getDefaultCatalogVersionId(projects, options) {
    const activeCounts = {};
    (projects || []).forEach(project => {
        const activeVersion = getActiveProjectVersion(project);
        const activeId = activeVersion ? (activeVersion.id || activeVersion.version) : null;
        if (!activeId) return;
        activeCounts[activeId] = (activeCounts[activeId] || 0) + 1;
    });

    let bestId = null;
    let bestCount = -1;
    Object.entries(activeCounts).forEach(([id, count]) => {
        if (count > bestCount) {
            bestId = id;
            bestCount = count;
        }
    });

    if (bestId && options.some(o => o.id === bestId)) {
        return bestId;
    }
    return options.length > 0 ? options[0].id : null;
}

function projectSupportsVersion(project, versionId) {
    if (!versionId) return true;
    const versions = getProjectVersions(project);
    if (versions.length === 0) return true;
    return !!getVersionById(project, versionId);
}

function closeFirmwareVersionDropdown() {
    const root = document.getElementById('firmwareVersionDropdown');
    const btn = document.getElementById('firmwareVersionDropdownBtn');
    const list = document.getElementById('firmwareVersionDropdownList');
    if (!root || !btn || !list) return;
    root.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    list.hidden = true;
}

function openFirmwareVersionDropdown() {
    const root = document.getElementById('firmwareVersionDropdown');
    const btn = document.getElementById('firmwareVersionDropdownBtn');
    const list = document.getElementById('firmwareVersionDropdownList');
    if (!root || !btn || !list) return;
    root.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    list.hidden = false;
}

function syncFirmwareVersionDropdownButton(selectedOption) {
    const valueEl = document.getElementById('firmwareVersionDropdownValue');
    const pillEl = document.getElementById('firmwareVersionDropdownPill');
    const btn = document.getElementById('firmwareVersionDropdownBtn');
    if (!valueEl || !pillEl || !btn) return;
    valueEl.textContent = selectedOption ? selectedOption.label : '';
    const tagDisplay = getVersionOptionTagDisplay(selectedOption);
    fillFirmwareVersionTagPill(pillEl, tagDisplay);
    const titleParts = [selectedOption?.label, tagDisplay?.title].filter(Boolean);
    btn.title = titleParts.join(' — ');
}

function refreshFirmwareVersionDropdownAriaSelected(selectedId) {
    const list = document.getElementById('firmwareVersionDropdownList');
    if (!list) return;
    list.querySelectorAll('[role="option"]').forEach(optEl => {
        optEl.setAttribute('aria-selected', optEl.dataset.versionId === selectedId ? 'true' : 'false');
    });
}

function buildFirmwareVersionDropdownMenu(options, selectedId) {
    const list = document.getElementById('firmwareVersionDropdownList');
    if (!list) return;
    list.textContent = '';

    options.forEach(opt => {
        const li = document.createElement('li');
        li.className = 'firmware-version-dropdown-item';
        li.setAttribute('role', 'option');
        li.tabIndex = -1;
        li.dataset.versionId = opt.id;
        li.setAttribute('aria-selected', opt.id === selectedId ? 'true' : 'false');

        const tagDisplay = getVersionOptionTagDisplay(opt);
        if (tagDisplay && (tagDisplay.icon || tagDisplay.text)) {
            const pill = document.createElement('span');
            pill.className = 'firmware-version-dropdown-pill';
            fillFirmwareVersionTagPill(pill, tagDisplay);
            li.appendChild(pill);
        }

        const label = document.createElement('span');
        label.className = 'firmware-version-dropdown-item-label';
        label.textContent = opt.label;
        li.appendChild(label);

        li.addEventListener('click', e => {
            e.stopPropagation();
            applyFirmwareCatalogVersionChoice(opt.id);
        });

        li.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                applyFirmwareCatalogVersionChoice(opt.id);
            }
        });

        list.appendChild(li);
    });
}

function applyFirmwareCatalogVersionChoice(versionId) {
    preferredVersionId = versionId || null;
    if (selectedProject) {
        selectedProjectVersion = getCurrentProjectVersion(selectedProject) || getActiveProjectVersion(selectedProject);
        updateEraseAllNote();
    }
    initCarousel();
    loadFlashCounts();
    addLog(`🔁 Firmware version selected: ${preferredVersionId}`, 'info');
    const opt = firmwareVersionCatalogOptions.find(o => o.id === versionId);
    syncFirmwareVersionDropdownButton(opt || null);
    refreshFirmwareVersionDropdownAriaSelected(versionId);
    closeFirmwareVersionDropdown();
    document.getElementById('firmwareVersionDropdownBtn')?.focus();
}

function initFirmwareVersionDropdownShellOnce() {
    if (initFirmwareVersionDropdownShellOnce._done) return;
    const btn = document.getElementById('firmwareVersionDropdownBtn');
    const root = document.getElementById('firmwareVersionDropdown');
    const list = document.getElementById('firmwareVersionDropdownList');
    if (!btn || !root || !list) return;
    initFirmwareVersionDropdownShellOnce._done = true;

    btn.addEventListener('click', e => {
        e.stopPropagation();
        if (!root.classList.contains('open')) {
            openFirmwareVersionDropdown();
            const sel = list.querySelector('[role="option"][aria-selected="true"]') || list.querySelector('[role="option"]');
            sel?.focus();
        } else {
            closeFirmwareVersionDropdown();
        }
    });

    btn.addEventListener('keydown', e => {
        if (e.key === 'Escape' && root.classList.contains('open')) {
            e.preventDefault();
            closeFirmwareVersionDropdown();
            return;
        }
        if (e.key === 'ArrowDown' && root.classList.contains('open')) {
            e.preventDefault();
            (list.querySelector('[role="option"][aria-selected="true"]') || list.querySelector('[role="option"]'))?.focus();
            return;
        }
        if ((e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') && !root.classList.contains('open')) {
            e.preventDefault();
            openFirmwareVersionDropdown();
            (list.querySelector('[role="option"][aria-selected="true"]') || list.querySelector('[role="option"]'))?.focus();
        }
    });

    list.addEventListener('keydown', e => {
        const items = [...list.querySelectorAll('[role="option"]')];
        const i = items.indexOf(document.activeElement);
        if (e.key === 'Escape') {
            e.preventDefault();
            closeFirmwareVersionDropdown();
            btn.focus();
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (items.length === 0) return;
            const next = i >= 0 ? (i + 1) % items.length : 0;
            items[next].focus();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (items.length === 0) return;
            const next = i <= 0 ? items.length - 1 : i - 1;
            items[next].focus();
        } else if (e.key === 'Home') {
            e.preventDefault();
            items[0]?.focus();
        } else if (e.key === 'End') {
            e.preventDefault();
            items[items.length - 1]?.focus();
        }
    });

    document.addEventListener('click', () => {
        if (root.classList.contains('open')) {
            closeFirmwareVersionDropdown();
        }
    });

    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape' || !root.classList.contains('open')) return;
        const t = document.activeElement;
        if (t && (t === btn || list.contains(t))) return;
        closeFirmwareVersionDropdown();
    });
}

function updateFirmwareVersionSelector() {
    const wrapper = document.getElementById('firmwareVersionOption');
    const root = document.getElementById('firmwareVersionDropdown');
    if (!wrapper || !root) return;

    const options = collectAvailableVersionOptions(allProjects).sort(compareCatalogVersionOptionsDesc);
    if (!isVersionSelectorEnabled() || options.length < 2) {
        wrapper.style.display = 'none';
        preferredVersionId = null;
        firmwareVersionCatalogOptions = [];
        closeFirmwareVersionDropdown();
        const list = document.getElementById('firmwareVersionDropdownList');
        if (list) list.textContent = '';
        return;
    }

    firmwareVersionCatalogOptions = options;
    wrapper.style.display = 'flex';

    const validPreferred = options.some(o => o.id === preferredVersionId);
    const selectedOptionId = validPreferred
        ? preferredVersionId
        : getDefaultCatalogVersionId(allProjects, options);
    preferredVersionId = selectedOptionId;

    buildFirmwareVersionDropdownMenu(options, selectedOptionId);
    const selectedOpt = options.find(o => o.id === selectedOptionId);
    syncFirmwareVersionDropdownButton(selectedOpt || null);

    initFirmwareVersionDropdownShellOnce();
}

// Flash event logging to server
// Called ONLY at the very end of flash process (after reset + port close)
// Only works when analytics is enabled (requires PHP backend)
async function logFlashEvent(projectId, projectName, action, success, errorMsg = null, errorCategory = null) {
    // Skip logging if analytics disabled
    if (!pageConfig?.analytics) {
        return;
    }
    
    try {
        const logData = {
            projectId: projectId,
            projectName: projectName,
            action: action,
            success: success,
            baudrate: getSelectedFlashBaudrate(),
            timestamp: new Date().toISOString()
        };
        if (selectedProjectVersion) {
            logData.projectVersionId = selectedProjectVersion.id || selectedProjectVersion.version || null;
            logData.projectVersion = selectedProjectVersion.version || selectedProjectVersion.id || null;
        }
        
        if (errorMsg) {
            const category = errorCategory || categorizeError(errorMsg);
            
            // Check if this error category should be logged
            const errorLogging = pageConfig?.error_logging;
            if (errorLogging?.enabled !== false) {
                // If error_logging.categories exists, check if this category is enabled
                if (errorLogging?.categories && errorLogging.categories[category] === false) {
                    console.log(`Skipping error logging for category "${category}" (disabled in config)`);
                    return;
                }
            }
            
            logData.error = errorMsg;
            logData.errorCategory = category;
            logData.context = {
                browser: getBrowserInfo(),
                stage: currentStage || 'unknown',
                userAgent: navigator.userAgent
            };
        }
        
        console.log(`Logging flash event for "${projectName}"...`);
        
        // Send to PHP logging endpoint
        const response = await fetch('log-flash.php', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(logData)
        });
        
        if (!response.ok) {
            console.warn('Failed to log flash event:', response.statusText);
        } else {
            console.log(`Flash event logged successfully for "${projectName}"`);
            // After successful log, refresh counts
            loadFlashCounts();
        }
    } catch (error) {
        // Silent fail - don't interrupt user experience
        console.warn('Could not log flash event:', error);
    }
}

// Categorize error based on error message
function categorizeError(errorMsg) {
    const msg = errorMsg.toLowerCase();
    
    // User actions
    if (msg.includes('no port selected') || msg.includes('user cancelled')) {
        return 'user_cancel';
    }
    
    // Port issues
    if (msg.includes('failed to execute \'open\'') || 
        msg.includes('port is already open') ||
        msg.includes('access denied') ||
        msg.includes('port may be in use')) {
        return 'port_busy';
    }
    
    // Connection/timeout issues
    if (msg.includes('timeout') || 
        msg.includes('timed out') ||
        msg.includes('failed to connect') ||
        msg.includes('no response')) {
        return 'connection_timeout';
    }
    
    // Download/network issues
    if (msg.includes('failed to download') || 
        msg.includes('network') ||
        msg.includes('fetch') ||
        msg.includes('http')) {
        return 'download_failed';
    }
    
    // Hardware/chip issues
    if (msg.includes('chip') || 
        msg.includes('flash') ||
        msg.includes('memory') ||
        msg.includes('stub') ||
        msg.includes('bootloader')) {
        return 'hardware_error';
    }
    
    // Browser compatibility
    if (msg.includes('serial') && msg.includes('not supported') ||
        msg.includes('navigator.serial') ||
        msg.includes('undefined')) {
        return 'wrong_browser';
    }
    
    return 'flash_error';
}

// Get browser information for error context
function getBrowserInfo() {
    const ua = navigator.userAgent;
    let browser = 'Unknown';
    let version = '';
    
    if (ua.includes('Chrome') && !ua.includes('Edg')) {
        browser = 'Chrome';
        const match = ua.match(/Chrome\/(\d+)/);
        if (match) version = match[1];
    } else if (ua.includes('Edg')) {
        browser = 'Edge';
        const match = ua.match(/Edg\/(\d+)/);
        if (match) version = match[1];
    } else if (ua.includes('Firefox')) {
        browser = 'Firefox';
        const match = ua.match(/Firefox\/(\d+)/);
        if (match) version = match[1];
    } else if (ua.includes('Safari') && !ua.includes('Chrome')) {
        browser = 'Safari';
        const match = ua.match(/Version\/(\d+)/);
        if (match) version = match[1];
    } else if (ua.includes('Opera')) {
        browser = 'Opera';
        const match = ua.match(/Opera\/(\d+)/);
        if (match) version = match[1];
    }
    
    // Detect OS
    let os = 'Unknown';
    if (ua.includes('Windows')) os = 'Windows';
    else if (ua.includes('Mac')) os = 'macOS';
    else if (ua.includes('Linux')) os = 'Linux';
    else if (ua.includes('Android')) os = 'Android';
    else if (ua.includes('iOS') || ua.includes('iPhone')) os = 'iOS';
    
    return {
        name: browser,
        version: version,
        os: os,
        webSerial: 'serial' in navigator
    };
}

// Log wrong browser error (called from browser compatibility check)
// Only works when analytics is enabled (requires PHP backend)
function logWrongBrowserError() {
    // Skip if analytics disabled
    if (!pageConfig?.analytics) {
        return;
    }
    
    const browserInfo = getBrowserInfo();
    logFlashEvent(
        'browser_check',
        'N/A',
        'browser_check',
        false,
        `Unsupported browser: ${browserInfo.name} ${browserInfo.version} on ${browserInfo.os}`,
        'wrong_browser'
    );
}

// Load flash counts from server and update badges
// Only works when analytics is enabled (requires PHP backend)
async function loadFlashCounts() {
    // Skip if analytics disabled
    if (!pageConfig?.analytics) {
        return;
    }
    
    try {
        let counts = null;

        // Preferred path: PHP endpoint (when backend is available)
        try {
            const response = await fetch('get-flash-counts.php');
            if (response.ok) {
                counts = await response.json();
                console.log('[FlashCounts] loaded from get-flash-counts.php');
            } else {
                console.warn(`[FlashCounts] get-flash-counts.php returned ${response.status}, trying flash-counts.json`);
            }
        } catch (endpointError) {
            console.warn('[FlashCounts] get-flash-counts.php unavailable, trying flash-counts.json', endpointError);
        }

        // Fallback path: direct JSON file (static hosting / no PHP)
        if (!counts) {
            const response = await fetch('flash-counts.json');
            if (!response.ok) {
                console.warn(`[FlashCounts] flash-counts.json returned ${response.status}`);
                return;
            }
            counts = await response.json();
            console.log('[FlashCounts] loaded from flash-counts.json');
        }
        console.log('[FlashCounts] counts payload loaded:', counts);
        
        // Update each card with flash count badge
        const cards = document.querySelectorAll('.project-card');
        cards.forEach(card => {
            const projectIndex = parseInt(card.dataset.index);
            if (projectIndex >= 0 && projectIndex < carouselProjects.length) {
                const project = carouselProjects[projectIndex];
                const projectCounts = counts[project.id];
                const currentVersion = getCurrentProjectVersion(project);
                const versionCounts = resolveVersionCounts(project, projectCounts, currentVersion);
                let successCount = versionCounts?.success ?? 0;

                // Legacy fallback: historical totals before versioning belong to a12
                const legacyVersionId = inferLegacyVersionId(project.id);
                const currentVersionId = currentVersion ? (currentVersion.id || currentVersion.version) : null;
                if (!versionCounts && legacyVersionId && currentVersionId === legacyVersionId) {
                    successCount = projectCounts?.success ?? 0;
                    console.log(`[FlashCounts] ${project.id}: using legacy fallback for ${legacyVersionId}, success=${successCount}`);
                }

                console.log(`[FlashCounts] ${project.id}: currentVersion=${currentVersionId || 'none'}, success=${successCount}, hasProjectCounts=${!!projectCounts}`);
                
                if (projectCounts && successCount > 0) {
                    // Find or create flash count badge
                    let flashBadge = card.querySelector('.flash-count-badge');
                    
                    if (!flashBadge) {
                        // Create badge if doesn't exist
                        flashBadge = document.createElement('span');
                        flashBadge.className = 'flash-count-badge';
                        
                        // Insert in badges row container
                        const badgesRow = card.querySelector('.project-badges-row');
                        
                        if (badgesRow) {
                            badgesRow.appendChild(flashBadge);
                        } else {
                            // Fallback: insert after version
                            const content = card.querySelector('.project-content');
                            content.appendChild(flashBadge);
                        }
                    }
                    
                    // Update badge content with GitHub-style icon (show only success count)
                    flashBadge.innerHTML = `
                        <svg class="flash-icon" viewBox="0 0 16 16" width="16" height="16">
                            <path fill="currentColor" d="M8 0L0 8l8 8 8-8-8-8zm0 1.5L14.5 8 8 14.5 1.5 8 8 1.5z"/>
                            <path fill="currentColor" d="M8 4L5 8h2v4l3-4H8V4z"/>
                        </svg>
                        <span>${successCount.toLocaleString()}</span>
                    `;
                    const versionLabel = currentVersion?.version ? ` (${currentVersion.version})` : '';
                    flashBadge.title = `${successCount} successful flashes${versionLabel}`;
                    console.log(`[FlashCounts] ${project.id}: badge shown with success=${successCount}${versionLabel}`);
                } else {
                    const flashBadge = card.querySelector('.flash-count-badge');
                    if (flashBadge) {
                        flashBadge.remove();
                        console.log(`[FlashCounts] ${project.id}: badge removed (success=${successCount})`);
                    }
                }
            }
        });
    } catch (error) {
        console.warn('Could not load flash counts:', error);
        console.warn('[FlashCounts] loadFlashCounts failed:', error);
    }
}

// Console logging functions
function addLog(message, type = 'info') {
    const consoleEl = document.getElementById('consoleContainer');
    consoleEl.classList.add('active');
    
    const line = document.createElement('div');
    line.className = `console-line ${type}`;
    const timestamp = new Date().toLocaleTimeString();
    line.textContent = `[${timestamp}] ${message}`;
    consoleEl.appendChild(line);
    
    // Force scroll to bottom with smooth behavior
    requestAnimationFrame(() => {
        consoleEl.scrollTo({
            top: consoleEl.scrollHeight,
            behavior: 'smooth'
        });
    });
    
    // Also log to browser console for debugging
    console.log(`[${type.toUpperCase()}] ${message}`);
}

// Translation helper
function translate(key) {
    return translations[currentLang]?.[key] || translations['en']?.[key] || key;
}

// Load translation file
async function loadTranslations(lang) {
    try {
        const response = await fetch(`lang/${lang}.json`);
        const data = await response.json();
        translations[lang] = data;
    } catch (error) {
        console.error(`Failed to load ${lang} translations:`, error);
        addLog(`Failed to load ${lang} translations`, 'error');
    }
}

// Load page configuration
async function loadPageConfig() {
    try {
        const response = await fetch('page-config.json');
        pageConfig = await response.json();
        // Don't call applyPageConfig() here - will be called after language setup
    } catch (error) {
        console.error('Failed to load page config:', error);
        pageConfig = null;
    }
}

// Apply page configuration
function applyPageConfig() {
    if (!pageConfig) return;
    
    // Apply branding
    if (pageConfig.branding) {
        // Logo
        const currentTheme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
        updateHeaderLogoForTheme(currentTheme);
        
        // Favicon
        if (pageConfig.branding.favicon) {
            let favicon = document.querySelector('link[rel="icon"]');
            if (!favicon) {
                favicon = document.createElement('link');
                favicon.rel = 'icon';
                document.head.appendChild(favicon);
            }
            favicon.href = pageConfig.branding.favicon;
        }
    }
    
    // Apply links (GitHub button)
    if (pageConfig.links && pageConfig.links.github && pageConfig.links.github.enabled) {
        const actionsContainer = document.getElementById('headerActions');
        const reportMount = document.getElementById('headerReportIssueMount');

        if (reportMount) {
            reportMount.querySelectorAll('.header-btn').forEach(btn => btn.remove());
        } else {
            actionsContainer.querySelectorAll('.header-btn').forEach(btn => btn.remove());
        }

        const githubBtn = createHeaderButton(
            pageConfig.links.github.url,
            translate('reportIssue'),
            githubIcon()
        );

        const firmwareVersionSelector = actionsContainer.querySelector('#firmwareVersionOption');
        const languageSelector = actionsContainer.querySelector('.language-selector');
        if (reportMount) {
            reportMount.appendChild(githubBtn);
        } else if (firmwareVersionSelector) {
            actionsContainer.insertBefore(githubBtn, firmwareVersionSelector);
        } else if (languageSelector) {
            actionsContainer.insertBefore(githubBtn, languageSelector);
        } else {
            actionsContainer.appendChild(githubBtn);
        }
    }
    
    // Apply footer
    if (pageConfig.footer && pageConfig.footer.enabled) {
        const footer = document.getElementById('footer');
        footer.style.display = 'block';
        updateFooter();
    }
    
    // Check browser compatibility
    if (pageConfig.browser_compatibility && pageConfig.browser_compatibility.show_warning) {
        checkBrowserCompatibility();
    }
}

// Create header button
function createHeaderButton(url, text, iconSvg) {
    const btn = document.createElement('a');
    btn.className = 'header-btn';
    btn.href = url;
    btn.target = '_blank';
    btn.rel = 'noopener noreferrer';
    btn.innerHTML = iconSvg + '<span>' + text + '</span>';
    return btn;
}

// GitHub icon SVG
function githubIcon() {
    return `<svg viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/>
    </svg>`;
}

// Update footer content
function updateFooter() {
    if (!pageConfig || !pageConfig.footer) return;
    
    const footer = document.getElementById('footer');
    const footerText = document.getElementById('footerText');
    const footerLinks = document.getElementById('footerLinks');
    
    // Show footer if configured
    if (pageConfig.footer.enabled) {
        footer.style.display = 'block';
    }
    
    // Create footer content with version
    const versionSpan = document.createElement('span');
    versionSpan.id = 'version-info';
    versionSpan.className = 'version-info';
    versionSpan.textContent = 'Loading...';
    
    // Footer text with version - use translation
    footerText.innerHTML = '';
    footerText.appendChild(versionSpan);
    
    const separator1 = document.createElement('span');
    separator1.className = 'footer-separator';
    separator1.textContent = ' • ';
    footerText.appendChild(separator1);
    
    const copyrightSpan = document.createElement('span');
    copyrightSpan.textContent = translate('footerCopyright');
    footerText.appendChild(copyrightSpan);
    
    // Footer links - use translations with keys
    footerLinks.innerHTML = '';
    if (pageConfig.footer.links && pageConfig.footer.links.length > 0) {
        pageConfig.footer.links.forEach((link, index) => {
            if (index > 0) {
                const sep = document.createElement('span');
                sep.className = 'footer-separator';
                sep.textContent = ' • ';
                footerLinks.appendChild(sep);
            }
            
            const a = document.createElement('a');
            a.href = link.url;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = translate(link.key);
            footerLinks.appendChild(a);
        });
    }
    
    // Update version info after creating the element
    updateFooterVersion();
}

// Update page texts (title, subtitle, etc.)
function updatePageTexts() {
    // Title and subtitle from lang files
    document.getElementById('title').textContent = translate('title');
    document.getElementById('subtitle').textContent = translate('subtitle');
}

// Check browser compatibility
function checkBrowserCompatibility() {
    if (!('serial' in navigator)) {
        const warning = document.getElementById('browserWarning');
        const warningText = document.getElementById('browserWarningText');
        
        // Use translation from lang file
        warningText.textContent = translate('browserWarning');
        
        warning.classList.add('show');
        
        // Disable flash button
        const flashBtn = document.getElementById('flashButton');
        if (flashBtn) {
            flashBtn.disabled = true;
            flashBtn.textContent = 'Browser Not Supported';
        }
        
        // Log wrong browser error for analytics
        logWrongBrowserError();
    }
}

// Load configuration
async function loadConfig() {
    try {
        const response = await fetch('config.json');
        if (!response.ok) throw new Error('config.json: ' + response.status);
        config = await response.json();
        if (!config || !config.projects || !Array.isArray(config.projects)) {
            throw new Error('config.json: invalid format (missing projects array)');
        }
        // U16/U30: a card with "hidden": true is dropped here, so no carousel, grid,
        // version dropdown or link ever sees it ("enabled": false only greys a card out).
        config.projects = config.projects.filter(project => project && project.hidden !== true);
        applyProjectVersionDefaults();
        allProjects = config.projects;
        updateFirmwareVersionSelector();
        initCarousel();
        addLog(translate('configLoaded'), 'success');
    } catch (error) {
        console.error('Failed to load config:', error);
        addLog('Failed to load configuration', 'error');
        const container = document.getElementById('projectCards');
        if (container) {
            container.innerHTML = '<p class="alert alert-error">Could not load config.json. Use <strong>http://localhost:8181/</strong> (not file://).</p>';
        }
    }
}

// Render projects
function renderProjects() {
    const grid = document.getElementById('projectGrid');
    grid.innerHTML = '';
    
    if (!config || !config.projects) {
        grid.innerHTML = '<p>No projects available.</p>';
        return;
    }
    
    config.projects.forEach(project => {
        const card = document.createElement('div');
        card.className = 'project-card';
        
        // Check if project is enabled (default to true if not specified)
        const isEnabled = project.enabled !== false;
        
        // Add disabled class if project is disabled
        if (!isEnabled) {
            card.classList.add('disabled');
        }
        
        // Project image (top of card)
        let imageHtml = '';
        if (project.image) {
            imageHtml = `<img src="${project.image}" alt="${project.name}" class="project-image" onerror="this.style.display='none'">`;
        }
        
        // Description in current language
        const description = project.description[currentLang] || project.description.en;
        
        // Project icon (if available)
        let iconHtml = '';
        if (project.icon_left || project.icon) {
            const iconSrc = project.icon_left || project.icon;
            iconHtml = `<img src="${iconSrc}" alt="${project.name || ''}" class="project-icon" onerror="this.style.display='none'">`;
        }
        
        // Product link (if available)
        let productLinkHtml = '';
        if (project.url) {
            const linkText = translate('learnMore');
            productLinkHtml = `
                <a href="${project.url}" target="_blank" rel="noopener" class="project-link" onclick="event.stopPropagation()">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
                        <polyline points="15 3 21 3 21 9"/>
                        <line x1="10" y1="14" x2="21" y2="3"/>
                    </svg>
                    ${linkText}
                </a>
            `;
        }
        
        // Badge (if available)
        let badgeHtml = '';
        if (project.badge) {
            const badgeText = project.badge[currentLang] || project.badge.en;
            badgeHtml = `<span class="project-badge">${badgeText}</span>`;
        }
        
        card.innerHTML = `
            ${imageHtml}
            <div class="project-content">
                <div class="project-header">
                    ${iconHtml}
                    <div class="project-title-block">
                        <h3>${project.name}</h3>
                        <span class="project-version">v${project.version}</span>
                    </div>
                </div>
                <p>${description}</p>
                ${productLinkHtml}
                <div class="project-meta">
                    ${badgeHtml}
                </div>
            </div>
        `;
        
        // Only allow selection if project is enabled
        if (isEnabled) {
            card.addEventListener('click', () => selectProject(project));
        } else {
            // Show message when clicking disabled project
            card.addEventListener('click', (e) => {
                e.preventDefault();
                alert(translate('projectDisabled'));
            });
            
            // Add title attribute for tooltip
            card.title = translate('projectDisabled');
        }
        
        grid.appendChild(card);
    });
}

// Select project function
function selectProject(project) {
    // Check if project is enabled
    if (project.enabled === false) {
        alert(translate('projectDisabled'));
        return;
    }
    
    // Check browser compatibility FIRST - if not supported, don't allow selection
    if (!navigator.serial) {
        // Play error sound on first click
        if (!firstUserInteractionDone) {
            firstUserInteractionDone = true;
            console.log('%c⚠️ Browser not supported - Web Serial API not available', 'color: #ff5555; font-weight: bold;');
            playAudioFeedback('error_wrong_browser');
        }
        
        // Show warning in console but don't select project
        const consoleContainer = document.getElementById('consoleContainer');
        consoleContainer.innerHTML = '';
        addLog('⚠️ Browser not supported. Please use Chrome, Edge, or Opera.', 'error');
        addLog('Web Serial API is required for flashing ESP32 devices.', 'warning');
        
        // Hide flash section
        document.getElementById('flashSection').classList.remove('active');
        document.getElementById('flashInstruction').classList.remove('active');
        
        return; // Don't proceed with project selection
    }
    
    selectedProject = project;

    // Update UI - remove all selected classes first
    document.querySelectorAll('.project-card').forEach(card => {
        card.classList.remove('selected');
    });
    
    // Add selected class to clicked card
    event.currentTarget.classList.add('selected');
    
    // Show flash section
    document.getElementById('flashSection').classList.add('active');
    
    // Show flash instruction
    document.getElementById('flashInstruction').classList.add('active');
    
    // Update project info
    updateSelectedProjectInfo(project);
    
    // Update instruction text with actual project name
    const instructionText2 = translate('instructionText2').replace('[project name]', project.name);
    document.getElementById('instructionText2').innerHTML = instructionText2;
    
    // Clear and reset console
    const consoleContainer = document.getElementById('consoleContainer');
    consoleContainer.innerHTML = '';
    addLog(`Project selected: ${project.name}`, 'info');
    addLog('Ready to flash. Click "Connect & Flash" when ready.', 'warning');

    updateInstallStepper();
}

// ===== ESPLoader.js Flash Functions =====

// Main flash function - called when user clicks flash button
async function startFlash() {
    if (!selectedProject) {
        alert(translate('errorNoProjectSelected'));
        return;
    }
    
    // Prevent flashing while monitor is running
    if (monitorRunning) {
        addLog('⚠️ Stop the serial monitor before flashing', 'warning');
        return;
    }

    const flashBtn = document.getElementById('flashButton');
    const monitorBtn = document.getElementById('monitorButton');
    
    // Play start sound once
    playStartSound();
    
    let portBusyAttempts = 0;

    while (true) {
        resetInstallWizardProgress();
        syncInstallStepperLabels();
        installStepSelection = true;
        updateInstallStepper();

        flashBtn.style.display = 'none';
        if (monitorBtn) monitorBtn.style.display = 'none';
        
        try {
            await flashESP32();
            flashBtn.style.display = 'block';
            break;
        } catch (error) {
            if (error.bootConnectionCancelled) {
                addLog('❌ Flash cancelled by user', 'error');
                flashBtn.style.display = 'block';
                break;
            }

            const category = categorizeError(error.message);
            if (category === 'port_busy') {
                portBusyAttempts++;
                addLog(`🔌 Port busy (attempt ${portBusyAttempts})`, 'warning');
                
                // Show buttons temporarily while asking user
                flashBtn.style.display = 'block';
                if (monitorBtn) monitorBtn.style.display = 'block';
                
                const shouldRetry = await showPortBusyModal(portBusyAttempts);
                
                if (!shouldRetry) {
                    addLog('❌ Flash cancelled by user', 'error');
                    break;
                }
                
                // User wants to retry - prepare for next iteration
                addLog('🔄 Retrying with a different port...', 'info');
                flashBtn.style.display = 'none';
                if (monitorBtn) monitorBtn.style.display = 'none';
                
                // Log retry decision
                logFlashEvent(
                    selectedProject ? selectedProject.id : 'unknown',
                    selectedProject ? selectedProject.name : 'Unknown',
                    'flash_retry',
                    false,
                    `Port busy retry attempt ${portBusyAttempts}`,
                    'port_busy'
                );
                
                // Small delay before retry to let port settle
                await new Promise(r => setTimeout(r, 500));
                continue;
            } else {
                // Other error - show buttons and stop
                flashBtn.style.display = 'block';
                break;
            }
        }
    }
    
    if (monitorBtn) monitorBtn.style.display = 'block';
}

// MD5 (RFC 1321) of a binary string (one char per byte), lowercase hex.
// Passed to esptool-js writeFlash as calculateMD5Hash: esptool-js then reads
// the MD5 of each written region back from the chip and fails on a mismatch.
function md5BinaryString(str) {
    const n = str.length;
    const words = new Uint32Array((((n + 8) >>> 6) + 1) * 16);
    for (let i = 0; i < n; i++) words[i >>> 2] |= (str.charCodeAt(i) & 0xff) << ((i % 4) * 8);
    words[n >>> 2] |= 0x80 << ((n % 4) * 8);
    words[words.length - 2] = (n * 8) >>> 0;
    words[words.length - 1] = Math.floor(n / 0x20000000);
    const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    const K = new Uint32Array(64);
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000);
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (let off = 0; off < words.length; off += 16) {
        let a = a0, b = b0, c = c0, d = d0;
        for (let i = 0; i < 64; i++) {
            let f, g;
            if (i < 16) { f = (b & c) | (~b & d); g = i; }
            else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
            else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
            else { f = c ^ (b | ~d); g = (7 * i) % 16; }
            const s = S[(i >>> 4) * 4 + (i % 4)];
            const x = (a + f + K[i] + words[off + g]) | 0;
            a = d; d = c; c = b;
            b = (b + ((x << s) | (x >>> (32 - s)))) | 0;
        }
        a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
    }
    let hex = '';
    for (const v of [a0, b0, c0, d0]) {
        for (let j = 0; j < 4; j++) hex += ((v >>> (j * 8)) & 0xff).toString(16).padStart(2, '0');
    }
    return hex;
}

// ESPLoader.js flash implementation
async function flashESP32() {
    showProgress();
    updateProgress(0, 'Preparing...', 'Ready to start');

    installWizardFlashRunning = true;
    updateInstallStepper();

    try {
        const noResetCheckbox = document.getElementById('noResetCheckbox');
        const noResetMode = noResetCheckbox && noResetCheckbox.checked;

        addLog('🔌 Requesting serial port access...', 'info');
        addLog('⚠️ Browser will ask you to select a COM port', 'warning');
        playAudioFeedback('dialog_open');

        currentStage = 'connecting';
        port = await navigator.serial.requestPort();
        installStepPort = true;
        updateInstallStepper();
        addLog('✅ Port selected', 'success');
        updateProgress(5, 'Port selected', 'Connecting to ESP32...');
        playAudioFeedback('port_selected');

        if (noResetMode) {
            addLog('🔧 No Reset mode selected', 'info');
            await showNoResetModal();
            addLog('🔧 User confirmed device is in download mode', 'info');
        }

        const terminal = {
            clean() {
                // Optional: could clear console here
            },
            write(data) {
                if (data && data.trim()) {
                    addLog(data.trim(), 'info');
                }
            },
            writeLine(data) {
                if (data && data.trim()) {
                    addLog(data.trim(), 'info');
                }
            }
        };

        const flashBaudrate = getSelectedFlashBaudrate();
        addLog(`⚙️ Flash baudrate: ${flashBaudrate}`, 'info');

        const firmwareConfig = resolveFirmwareConfig(selectedProject);
        const firmwareMeta = firmwareConfig.meta || {};
        const connectMode = noResetMode ? "no_reset" : (firmwareMeta.before || "default_reset");

        const chip = await connectEsp32WithBootUserRetry(port, terminal, flashBaudrate, connectMode, noResetMode);
        closeBootModal();

        if (firmwareMeta.chip && !String(chip).toLowerCase().includes(String(firmwareMeta.chip).toLowerCase())) {
            addLog(`⚠️ Config chip "${firmwareMeta.chip}" does not match detected "${chip}"`, 'warning');
        }
        
        addLog(`✅ Connected to ${chip}!`, 'success');
        addLog('👍 You can release the BOOT button now', 'success');
        updateProgress(15, 'Connected!', 'ESP32 detected successfully');

        installStepConnect = true;
        updateInstallStepper();

        // Audio: Connected successfully
        playAudioFeedback('connected');
        
        // Step 6: Prepare firmware files
        currentStage = 'downloading';
        addLog('📥 Preparing firmware files...', 'info');
        updateProgress(15, 'Downloading...', 'Fetching firmware files');
        
        const fileArray = await prepareFirmwareFiles(selectedProject);
        installStepDownload = true;
        updateInstallStepper();
        
        // Diagnostic: log details for each file before flashing
        addLog(`📋 ${fileArray.length} file(s) ready to flash:`, 'info');
        for (let i = 0; i < fileArray.length; i++) {
            const f = fileArray[i];
            addLog(`  [${i}] ${f.path} | addr=0x${f.address.toString(16)} | size=${f.data.length} bytes`, 'info');
        }
        
        // Validate partition table file integrity (magic bytes 0xAA 0x50)
        const partFile = fileArray.find(f => f.path && f.path.toLowerCase().includes('partition'));
        if (partFile) {
            const magic1 = partFile.data.charCodeAt(0);
            const magic2 = partFile.data.charCodeAt(1);
            addLog(`🔍 Partition table check: size=${partFile.data.length}, magic=0x${magic1.toString(16).padStart(2,'0')} 0x${magic2.toString(16).padStart(2,'0')}`, 'info');
            if (magic1 !== 0xAA || magic2 !== 0x50) {
                addLog('⚠️ WARNING: Partition table magic bytes invalid! Expected 0xAA 0x50', 'error');
            } else {
                addLog('✅ Partition table magic bytes OK', 'success');
            }
        } else {
            addLog('⚠️ WARNING: No partition table file found in firmware list!', 'error');
        }
        
        updateProgress(20, 'Ready to flash', 'All files downloaded');
        
        // Step 7: Flash firmware
        currentStage = 'erasing';
        addLog('🔄 Starting flash process...', 'info');
        addLog('🗑️ Erasing flash memory...', 'info');
        updateProgress(20, 'Erasing flash...', 'This may take a few seconds');
        
        // Audio: Erasing flash
        playAudioFeedback('erasing');
        
        // Calculate total bytes for progress
        totalBytes = fileArray.reduce((sum, file) => sum + file.data.length, 0);
        writtenBytes = 0;
        currentStage = 'writing';
        
        // Get erase all option from checkbox
        const eraseAll = document.getElementById('eraseAllCheckbox').checked;
        
        if (eraseAll) {
            addLog('🗑️ Erasing entire flash memory (this will take longer)...', 'warning');
            updateProgress(20, 'Erasing all flash...', 'This may take 10-15 seconds');
        }
        
        let flashingStartAudioPlayed = false;  // Flag to play audio only once
        let eraseCompleteAudioPlayed = false;  // Flag for erase complete audio
        let lastProgressMilestone = -1;  // Track last milestone played (-1 = none, 0 = 25%, 1 = 50%, 2 = 75%)
        
        // Diagnostic: track erase timing and per-file write status
        const eraseStartTime = Date.now();
        let firstWriteTime = null;
        let lastFileIndex = -1;  // Track file transitions during write
        
        addLog(`⏱️ writeFlash() starting at ${new Date().toLocaleTimeString()} (eraseAll=${eraseAll})`, 'info');

        try {
            await esploader.writeFlash({
                fileArray: fileArray,
                flashSize: "keep",
                flashMode: firmwareMeta.flash_mode || "keep",
                flashFreq: firmwareMeta.flash_freq || "keep",
                eraseAll: eraseAll,  // Use checkbox value
                compress: true,
                calculateMD5Hash: md5BinaryString,  // C2: verify each region after writing
                reportProgress: (fileIndex, written, total) => {
                    const percent = Math.floor((written / total) * 100);

                    if (!installStepBinWriteLatched && written > 0) {
                        installStepBinWriteLatched = true;
                        installStepEraseWrite = true;
                        updateInstallStepper();
                    }

                    // Diagnostic: measure time between erase start and first actual write
                    if (!firstWriteTime && written > 0) {
                        firstWriteTime = Date.now();
                        const eraseDuration = ((firstWriteTime - eraseStartTime) / 1000).toFixed(1);
                        addLog(`⏱️ Erase→first write: ${eraseDuration}s (eraseAll=${eraseAll})`, 'info');
                    }
                    
                    // Diagnostic: log when a new file starts being written
                    if (fileIndex !== lastFileIndex) {
                        if (lastFileIndex >= 0) {
                            const prevFile = fileArray[lastFileIndex];
                            addLog(`✅ File [${lastFileIndex}] ${prevFile.path} write completed`, 'success');
                        }
                        const curFile = fileArray[fileIndex];
                        addLog(`📝 File [${fileIndex}] starting: ${curFile.path} (${curFile.data.length} bytes at 0x${curFile.address.toString(16)})`, 'info');
                        lastFileIndex = fileIndex;
                    }
                    
                    // Audio: Erase complete (only once, when writing actually starts)
                    if (!eraseCompleteAudioPlayed && fileIndex === 0 && written > 0) {
                        playAudioFeedback('erase_complete');
                        eraseCompleteAudioPlayed = true;
                    }
                    
                    // Audio: Flashing start (right after erase complete)
                    if (!flashingStartAudioPlayed && fileIndex === 0 && written > 0) {
                        playAudioFeedback('flashing_start');
                        flashingStartAudioPlayed = true;
                    }
                    
                    // Update global progress
                    writtenBytes = fileArray.slice(0, fileIndex).reduce((sum, f) => sum + f.data.length, 0) + written;
                    const globalPercent = calculateGlobalProgress();
                    updateProgress(globalPercent, 'Writing firmware...', `File ${fileIndex + 1}/${fileArray.length} - ${percent}%`);
                    
                    // Audio: Progress milestones based on GLOBAL progress (25%, 50%, 75%)
                    // Only play each milestone once
                    if (globalPercent >= 75 && lastProgressMilestone < 2) {
                        lastProgressMilestone = 2;
                        playAudioFeedback('flashing_progress');
                    } else if (globalPercent >= 50 && lastProgressMilestone < 1) {
                        lastProgressMilestone = 1;
                        playAudioFeedback('flashing_progress');
                    } else if (globalPercent >= 25 && lastProgressMilestone < 0) {
                        lastProgressMilestone = 0;
                        playAudioFeedback('flashing_progress');
                    }
                    
                    // Only log every 10%
                    if (percent % 10 === 0 && written > 0) {
                        const fileName = fileArray[fileIndex].path || `file ${fileIndex}`;
                        addLog(`📝 Writing ${fileName}... ${percent}%`, 'info');
                    }
                }
            });
        } catch (flashError) {
            // Diagnostic: detailed error with progress context
            const elapsed = ((Date.now() - eraseStartTime) / 1000).toFixed(1);
            addLog(`❌ writeFlash() FAILED after ${elapsed}s`, 'error');
            addLog(`📊 Progress at failure: ${writtenBytes}/${totalBytes} bytes (${lastFileIndex >= 0 ? fileArray[lastFileIndex].path : 'before first write'})`, 'error');
            if (!firstWriteTime) {
                addLog(`⚠️ Failure occurred DURING ERASE (no write started yet)`, 'error');
            }
            throw flashError;  // Re-throw to hit the outer catch
        }
        
        // Diagnostic: log last file completion and summary
        if (lastFileIndex >= 0) {
            const lastFile = fileArray[lastFileIndex];
            addLog(`✅ File [${lastFileIndex}] ${lastFile.path} write completed`, 'success');
        }
        const totalDuration = ((Date.now() - eraseStartTime) / 1000).toFixed(1);
        addLog(`📊 writeFlash() completed: ${fileArray.length} files, ${totalBytes} bytes in ${totalDuration}s`, 'success');
        
        currentStage = 'done';
        updateProgress(100, 'Flash complete!', 'Firmware written successfully');

        installStepFlashComplete = true;
        updateInstallStepper();

        // Audio: Writing complete
        playAudioFeedback('writing_complete');
        
        addLog('🎉 Flash completed successfully!', 'success');
        
        addLog('🔄 Rebooting ESP32...', 'success');
        
        // Audio: Rebooting (BEFORE success sound so order is correct in queue)
        playAudioFeedback('rebooting');
        
        // Step 8: Hard reset - force RTS toggle to reboot the chip
        // In no_reset mode, esploader.after() may not reset properly,
        // so we also do a manual RTS toggle via the transport
        try {
            await esploader.after(firmwareMeta.after || "hard_reset");
        } catch (e) {
            // Fallback: manual RTS toggle for hard reset
        }
        try {
            if (esploader?.transport) {
                await esploader.transport.setRTS(true);
                await new Promise(r => setTimeout(r, 100));
                await esploader.transport.setRTS(false);
            }
        } catch (e) {
            // RTS toggle failed - user will need to manually reset
        }
        
        addLog('✅ Your device is ready to use!', 'success');
        
        // Play congratulations sound (AFTER reboot is done)
        playCongratulationsSound();
        addLog('👉 You can disconnect the USB cable', 'info');
        
        // Step 9: Cleanup - disconnect transport first to release reader/writer locks
        try {
            if (esploader?.transport) {
                await esploader.transport.disconnect();
            }
        } catch (e) {
            // Transport may already be disconnected
        }
        try {
            await port.close();
        } catch (e) {
            // Port may already be closed by transport.disconnect()
        }
        port = null;
        addLog('✓ Serial port closed', 'info');
        
        // Log flash success ONLY at the very end (after everything complete)
        logFlashEvent(selectedProject.id, selectedProject.name, 'flash', true);

    } catch (error) {
        installStepErrorIndex = computeInstallStepErrorIndex();
        updateInstallStepper();

        closeBootModal();
        closeBootTimeoutRetryModal();
        confirmNoResetReady();

        const errorCategory = categorizeError(error.message);

        addLog(`❌ Error: ${error.message}`, 'error');
        console.error('Flash error:', error);
        
        // Play error sound with category
        playErrorSound(error.message);
        
        // Log flash failure to server
        logFlashEvent(
            selectedProject ? selectedProject.id : 'unknown',
            selectedProject ? selectedProject.name : 'Unknown',
            'flash',
            false,
            error.message
        );
        
        // Reset progress
        updateProgress(0, 'Error occurred', error.message);
        setTimeout(() => hideProgress(), 3000);
        
        // Provide helpful error messages
        if (error.message.includes('No port selected')) {
            addLog('💡 Tip: You need to select a COM port to continue', 'warning');
        } else if (error.message.includes('Failed to execute \'open\'')) {
            addLog('💡 Tip: Port may be in use by another application', 'warning');
            addLog('💡 Close Arduino IDE, PlatformIO, or other serial monitors', 'warning');
        } else if (error.message.includes('timeout') || error.message.includes('Timeout')) {
            addLog('💡 Tip: Make sure you held the BOOT button before clicking OK', 'warning');
            addLog('💡 Try again and hold BOOT earlier', 'warning');
        }
        
        try {
            if (esploader?.transport) {
                await esploader.transport.disconnect();
            }
        } catch (e) {
            // Transport may already be closed
        }

        try {
            if (port) {
                await port.close();
            }
        } catch (e) {
            // Port may already be closed
        }
        port = null;

        throw error;
    } finally {
        installWizardFlashRunning = false;
        updateInstallStepper();
    }
}

// Prepare firmware files for flashing
async function prepareFirmwareFiles(project) {
    const baseUrl = window.location.origin + 
                   window.location.pathname.substring(0, window.location.pathname.lastIndexOf('/') + 1);
    
    const fileArray = [];
    
    // Determine if single or multi-file (supports legacy + new format)
    const firmwareConfig = resolveFirmwareConfig(project);
    const firmwareList = firmwareConfig.files;
    
    addLog(`📦 Downloading ${firmwareList.length} file(s)...`, 'info');
    
    for (const fw of firmwareList) {
        const filePath = fw.path || fw;
        const offset = fw.offset || '0x0';
        const url = baseUrl + 'firmware/' + filePath;
        
        addLog(`📥 Downloading ${filePath}...`, 'info');
        
        try {
            const response = await fetch(url);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }
            
            // Read as arrayBuffer for binary data
            const arrayBuffer = await response.arrayBuffer();
            
            // Convert ArrayBuffer to string (ESPLoader expects string of bytes)
            const uint8Array = new Uint8Array(arrayBuffer);
            let binaryString = '';
            for (let i = 0; i < uint8Array.length; i++) {
                binaryString += String.fromCharCode(uint8Array[i]);
            }
            
            fileArray.push({
                data: binaryString,  // String of raw bytes
                address: parseInt(offset),
                path: filePath
            });
            
            const size = (arrayBuffer.byteLength / 1024).toFixed(1);
            addLog(`✅ Downloaded ${filePath} (${size} KB) at ${offset}`, 'success');
            
        } catch (error) {
            addLog(`❌ Failed to download ${filePath}: ${error.message}`, 'error');
            throw new Error(`Failed to download firmware file: ${filePath}`);
        }
    }
    
    return fileArray;
}

// Normalize firmware config across supported formats:
// - Legacy string: "firmware.bin"
// - Legacy array: [{ path, offset }]
// - New object: { meta, root, files: [{ file|path, offset }] }
function resolveFirmwareConfig(project) {
    const selectedVersion = getCurrentProjectVersion(project);
    const firmware = selectedVersion?.firmware || project?.firmware;

    // New format
    if (firmware && typeof firmware === 'object' && !Array.isArray(firmware) && Array.isArray(firmware.files)) {
        const rootRaw = typeof firmware.root === 'string' ? firmware.root.trim() : '';
        const root = rootRaw.replace(/\/+$/, '');
        const files = firmware.files.map(entry => {
            const fileName = (entry.file || entry.path || '').replace(/^\/+/, '');
            const path = root ? `${root}/${fileName}` : fileName;
            return {
                path: path,
                offset: entry.offset || '0x0'
            };
        });

        return {
            meta: firmware.meta || {},
            files: files
        };
    }

    // Legacy array
    if (Array.isArray(firmware)) {
        return { meta: {}, files: firmware };
    }

    // Legacy single file
    return { meta: {}, files: [{ path: firmware, offset: '0x0' }] };
}

// Change language
function changeLanguage() {
    const languageSelect = document.getElementById('languageSelect');
    if (languageSelect) {
        currentLang = languageSelect.value;
        // Save language preference
        localStorage.setItem('language', currentLang);
    }
    
    // Update translations from lang files
    // Note: selectProjectTitle removed, language selector in header now
    document.getElementById('flashTitle').textContent = translate('flashFirmware');
    
    // Update instruction text (if element exists)
    const instructionText1 = document.getElementById('instructionText1');
    if (instructionText1) instructionText1.innerHTML = translate('instructionText1');
    const instructionConnectNote = document.getElementById('instructionConnectNote');
    if (instructionConnectNote) instructionConnectNote.innerHTML = translate('instructionConnectNote');
    
    // Update console ready message
    const consoleReady = document.getElementById('consoleReady');
    if (consoleReady) consoleReady.textContent = translate('consoleReady');
    
    // Update flash button text
    const flashButton = document.getElementById('flashButton');
    if (flashButton && !flashButton.disabled) {
        flashButton.textContent = translate('flashButton');
    }
    
    // Update modal texts
    const bootModalTitle = document.getElementById('bootModalTitle');
    const bootModalText = document.getElementById('bootModalText');
    const bootModalButton = document.querySelector('.boot-modal-close');
    if (bootModalTitle) bootModalTitle.textContent = translate('bootModalTitle');
    if (bootModalText) bootModalText.innerHTML = translate('bootModalText');
    if (bootModalButton) bootModalButton.textContent = translate('bootModalButton');
    
    // Update no reset modal texts
    const noResetModalTitle = document.getElementById('noResetModalTitle');
    const noResetModalText = document.getElementById('noResetModalText');
    const noResetModalButton = document.getElementById('noResetModalButton');
    if (noResetModalTitle) noResetModalTitle.textContent = translate('noResetModalTitle');
    if (noResetModalText) noResetModalText.innerHTML = translate('noResetModalText');
    if (noResetModalButton) noResetModalButton.textContent = translate('noResetModalButton');
    
    // Update port busy modal texts
    const portBusyModalTitle = document.getElementById('portBusyModalTitle');
    const portBusyModalText = document.getElementById('portBusyModalText');
    const portBusyModalYes = document.getElementById('portBusyModalYes');
    const portBusyModalNo = document.getElementById('portBusyModalNo');
    if (portBusyModalTitle) portBusyModalTitle.textContent = translate('portBusyModalTitle');
    if (portBusyModalText) portBusyModalText.innerHTML = translate('portBusyModalText');
    if (portBusyModalYes) portBusyModalYes.textContent = translate('portBusyModalYes');
    if (portBusyModalNo) portBusyModalNo.textContent = translate('portBusyModalNo');

    const bootTimeoutModalTitle = document.getElementById('bootTimeoutModalTitle');
    const bootTimeoutModalText = document.getElementById('bootTimeoutModalText');
    const bootTimeoutModalYes = document.getElementById('bootTimeoutModalYes');
    const bootTimeoutModalNo = document.getElementById('bootTimeoutModalNo');
    if (bootTimeoutModalTitle) bootTimeoutModalTitle.textContent = translate('bootTimeoutModalTitle');
    if (bootTimeoutModalText) bootTimeoutModalText.innerHTML = translate('bootTimeoutModalText');
    if (bootTimeoutModalYes) bootTimeoutModalYes.textContent = translate('bootTimeoutModalYes');
    if (bootTimeoutModalNo) bootTimeoutModalNo.textContent = translate('bootTimeoutModalNo');
    
    // Update console toggle text
    const consoleToggleText = document.getElementById('consoleToggleText');
    if (consoleToggleText) {
        consoleToggleText.textContent = consoleCollapsed ? translate('showLogs') : translate('hideLogs');
    }
    
    // Update console title
    const consoleTitle = document.querySelector('.console-title');
    if (consoleTitle) consoleTitle.textContent = translate('consoleLogs');
    
    // Update erase all option texts
    const eraseAllLabel = document.getElementById('eraseAllLabel');
    const eraseAllHint = document.getElementById('eraseAllHint');
    if (eraseAllLabel) eraseAllLabel.textContent = translate('eraseAllLabel');
    if (eraseAllHint) eraseAllHint.textContent = translate('eraseAllHint');
    updateEraseAllNote();

    // Update flash baudrate option texts
    const flashBaudrateLabel = document.getElementById('flashBaudrateLabel');
    const flashBaudrateHint = document.getElementById('flashBaudrateHint');
    if (flashBaudrateLabel) flashBaudrateLabel.textContent = translate('flashBaudrateLabel');
    if (flashBaudrateHint) flashBaudrateHint.textContent = translate('flashBaudrateHint');
    const monitorBaudrateLabel = document.getElementById('monitorBaudrateLabel');
    const monitorBaudrateHint = document.getElementById('monitorBaudrateHint');
    if (monitorBaudrateLabel) monitorBaudrateLabel.textContent = translate('monitorBaudrateLabel');
    if (monitorBaudrateHint) monitorBaudrateHint.textContent = translate('monitorBaudrateHint');
    const themeModeLightBtn = document.getElementById('themeModeLightBtn');
    const themeModeAutoBtn = document.getElementById('themeModeAutoBtn');
    const themeModeDarkBtn = document.getElementById('themeModeDarkBtn');
    if (themeModeLightBtn) themeModeLightBtn.textContent = translate('themeModeLight');
    if (themeModeAutoBtn) themeModeAutoBtn.textContent = translate('themeModeAuto');
    if (themeModeDarkBtn) themeModeDarkBtn.textContent = translate('themeModeDark');

    // Update firmware version selector texts
    const firmwareVersionLabel = document.getElementById('firmwareVersionLabel');
    const firmwareVersionHint = document.getElementById('firmwareVersionHint');
    if (firmwareVersionLabel) firmwareVersionLabel.textContent = translate('firmwareVersionLabel');
    if (firmwareVersionHint) firmwareVersionHint.textContent = translate('firmwareVersionHint');
    
    // Update no reset option texts
    const noResetLabel = document.getElementById('noResetLabel');
    const noResetHint = document.getElementById('noResetHint');
    if (noResetLabel) noResetLabel.textContent = translate('noResetLabel');
    if (noResetHint) noResetHint.textContent = translate('noResetHint');
    
    // Update monitor button text (only if not actively monitoring)
    if (!monitorRunning) {
        const monitorButton = document.getElementById('monitorButton');
        if (monitorButton) monitorButton.textContent = translate('monitorButton');
    }
    
    // Update page config texts (title, subtitle from page-config.json)
    updatePageTexts();
    
    // Update footer
    if (pageConfig && pageConfig.footer && pageConfig.footer.enabled) {
        updateFooter();
    }
    
    // Re-apply page config to update button labels
    if (pageConfig) {
        applyPageConfig();
    }
    
    // Update carousel language
    updateCarouselLanguage();
    
    // Update selected project info if any
    if (selectedProject) {
        updateSelectedProjectInfo(selectedProject);
        updateFirmwareVersionSelector();
        
        // Update instruction with project name (if element exists)
        const instructionText2El = document.getElementById('instructionText2');
        if (instructionText2El) {
            const instructionText2 = translate('instructionText2').replace('[project name]', selectedProject.name);
            instructionText2El.innerHTML = instructionText2;
        }
    }

    syncInstallStepperLabels();
    updateInstallStepper();
    applyTheme(themeModePreference, { persist: false });
}

// Setup language selector based on config
function setupLanguageSelector(languages) {
    const languageSelect = document.getElementById('languageSelect');
    const languageSelectorDiv = document.querySelector('.language-selector');
    
    if (!languageSelect || !languageSelectorDiv) {
        return;
    }
    
    // If only one language, hide the selector completely
    if (languages.length <= 1) {
        languageSelectorDiv.style.display = 'none';
        return;
    }
    
    // Clear existing options
    languageSelect.innerHTML = '';
    
    // Add options from config
    languages.forEach(lang => {
        const option = document.createElement('option');
        option.value = lang.code;
        option.textContent = lang.name;
        languageSelect.appendChild(option);
    });
    
    // Set selected value
    languageSelect.value = currentLang;
    
    // Show the selector
    languageSelectorDiv.style.display = 'block';
}

// Initialize
async function initialize() {
    // Load page configuration first
    await loadPageConfig();
    
    // Load languages from config
    const languages = pageConfig?.languages || [
        { code: 'en', name: 'English', default: true }
    ];
    
    // Load all configured language files
    for (const lang of languages) {
        await loadTranslations(lang.code);
    }
    
    // Set initial language (from localStorage or default from config)
    const defaultLang = languages.find(l => l.default)?.code || languages[0].code;
    const savedLang = localStorage.getItem('language') || defaultLang;
    currentLang = savedLang;
    
    // Setup language selector
    setupLanguageSelector(languages);
    initFlashBaudrateSelector();
    initMonitorBaudrateSelector();
    initThemeToggle();

    // Load project config
    await loadConfig();
    
    // Apply translations and page config
    changeLanguage();
    applyConsoleCollapsedState();
    
    // Load flash counts and display badges
    loadFlashCounts();
    
    // Update footer with version info
    updateFooterVersion();
    
    // Log version info
    console.log(`%c🚀 Web Installer v${WEBINSTALLER_VERSION}`, 'font-weight: bold; font-size: 14px; color: #667eea;');
    console.log(`%c📅 Build: ${WEBINSTALLER_BUILD_DATE}`, 'color: #888;');
    console.log(`%c🌍 Language: ${currentLang}`, 'color: #888;');
    if (typeof WEBINSTALLER_CODENAME !== 'undefined' && WEBINSTALLER_CODENAME) {
        console.log(`%c✨ Codename: ${WEBINSTALLER_CODENAME}`, 'color: #888;');
    }
    
    addLog('Web Installer ready (ESPLoader.js)', 'success');
}

// Update footer with version information
function updateFooterVersion() {
    const versionElement = document.getElementById('version-info');
    if (versionElement) {
        let versionText = `v${WEBINSTALLER_VERSION}`;
        if (typeof WEBINSTALLER_BUILD_DATE !== 'undefined' && WEBINSTALLER_BUILD_DATE) {
            versionText += ` - ${WEBINSTALLER_BUILD_DATE}`;
        }
        versionElement.textContent = versionText;
        versionElement.title = `Web Installer ${WEBINSTALLER_VERSION}` + 
                                (typeof WEBINSTALLER_CODENAME !== 'undefined' && WEBINSTALLER_CODENAME ? ` "${WEBINSTALLER_CODENAME}"` : '');
    }
}

// Start when DOM is ready
document.addEventListener('DOMContentLoaded', initialize);

// Track first real user click (not programmatic)
document.addEventListener('click', () => {
    if (!firstUserInteractionDone) {
        firstUserInteractionDone = true;
        console.log('✅ First user interaction detected');
    }
}, { capture: true }); // Use capture to catch before other handlers

// ===== SERIAL MONITOR FUNCTIONS =====

// Start or stop serial monitor
async function toggleSerialMonitor() {
    if (monitorRunning) {
        await stopSerialMonitor();
    } else {
        await startSerialMonitor();
    }
}

// Start serial monitor - opens port and reads incoming data
async function startSerialMonitor() {
    const monitorBtn = document.getElementById('monitorButton');
    installStepperMode = 'monitor';
    resetMonitorWizardProgress();
    monitorStepSelection = !!selectedProject;
    syncInstallStepperLabels();
    updateInstallStepper();
    
    try {
        addLog('🔌 Opening serial monitor...', 'info');
        addLog('⚠️ Browser will ask you to select a COM port', 'warning');
        
        // Request port from user
        monitorPort = await navigator.serial.requestPort();
        monitorStepPort = true;
        updateInstallStepper();
        
        // Get monitor baudrate from dropdown/config
        const monitorBaudrate = getSelectedMonitorBaudrate();
        
        // Try to open port - it may already be open from a failed flash
        try {
            await monitorPort.open({ baudRate: monitorBaudrate });
        } catch (openError) {
            if (openError.message.includes('already open')) {
                // Port is still open from a previous operation - try to close and reopen
                addLog('⚠️ Port was still open, reconnecting...', 'warning');
                try {
                    await monitorPort.close();
                } catch (e) {
                    // Ignore close errors
                }
                await monitorPort.open({ baudRate: monitorBaudrate });
            } else {
                throw openError;
            }
        }
        
        addLog(`✅ Serial monitor connected at ${monitorBaudrate} baud`, 'success');
        addLog('📡 Listening... (click "Stop Monitor" to disconnect)', 'info');
        monitorStepConnect = true;
        updateInstallStepper();
        if (consoleCollapsed) {
            consoleCollapsed = false;
            applyConsoleCollapsedState();
        }
        
        // Update button to show "Stop" state
        monitorRunning = true;
        updateMonitorButton();
        
        // Start reading loop
        monitorReader = monitorPort.readable.getReader();
        const decoder = new TextDecoder();
        let lineBuffer = '';
        
        while (monitorRunning) {
            try {
                const { value, done } = await monitorReader.read();
                if (done) {
                    break;
                }
                if (value) {
                    // Decode bytes and handle line-by-line output
                    lineBuffer += decoder.decode(value, { stream: true });
                    
                    // Split on newlines and log complete lines
                    const lines = lineBuffer.split('\n');
                    // Keep last incomplete line in buffer
                    lineBuffer = lines.pop() || '';
                    
                    for (const line of lines) {
                        const trimmed = line.replace(/\r$/, '');
                        if (trimmed.length > 0) {
                            addLog(trimmed, 'info');
                        }
                    }
                }
            } catch (readError) {
                if (monitorRunning) {
                    // Unexpected read error
                    addLog(`❌ Monitor read error: ${readError.message}`, 'error');
                }
                break;
            }
        }
        
        // Flush remaining buffer
        if (lineBuffer.trim().length > 0) {
            addLog(lineBuffer.trim(), 'info');
        }
        
    } catch (error) {
        if (error.message.includes('No port selected')) {
            addLog('ℹ️ Monitor cancelled - no port selected', 'warning');
            installStepperMode = 'flash';
            syncInstallStepperLabels();
            updateInstallStepper();
        } else {
            addLog(`❌ Monitor error: ${error.message}`, 'error');
            monitorStepErrorIndex = computeMonitorStepErrorIndex();
            updateInstallStepper();
        }
    } finally {
        await cleanupMonitor();
    }
}

// Stop serial monitor gracefully
async function stopSerialMonitor() {
    addLog('🔌 Stopping serial monitor...', 'info');
    monitorRunning = false;
    
    // Cancel the reader to break the read loop
    if (monitorReader) {
        try {
            await monitorReader.cancel();
        } catch (e) {
            // Ignore cancel errors
        }
    }
}

// Cleanup monitor resources
async function cleanupMonitor() {
    monitorRunning = false;
    
    // Release reader
    if (monitorReader) {
        try {
            monitorReader.releaseLock();
        } catch (e) {
            // Ignore
        }
        monitorReader = null;
    }
    
    // Close port
    if (monitorPort) {
        try {
            await monitorPort.close();
            addLog('✅ Serial monitor disconnected', 'success');
        } catch (e) {
            // Port may already be closed
        }
        monitorPort = null;
    }
    
    updateMonitorButton();
}

// Update monitor button text and style based on state
function updateMonitorButton() {
    const monitorBtn = document.getElementById('monitorButton');
    const flashBtn = document.getElementById('flashButton');
    if (!monitorBtn) return;
    
    if (monitorRunning) {
        monitorBtn.textContent = translate('monitorButtonStop') || 'Stop Monitor';
        monitorBtn.classList.add('monitor-active');
        // Hide flash button while monitoring
        if (flashBtn) flashBtn.style.display = 'none';
    } else {
        monitorBtn.textContent = translate('monitorButton') || 'Serial Monitor';
        monitorBtn.classList.remove('monitor-active');
        // Restore flash button
        if (flashBtn) flashBtn.style.display = 'block';
    }
}

// ===== BOOT MODAL FUNCTIONS =====

const BOOT_CONNECTION_TIMEOUT_MS = 10000;
/** Max reset/sync cycles spread across BOOT_CONNECTION_TIMEOUT_MS */
const BOOT_CONNECT_ATTEMPTS = 12;
/** Short per-try timeout so attempts fit inside the 10s window when spread */
const BOOT_CONNECT_ATTEMPT_TIMEOUT_MS = 1000;
let bootCountdownTimer = null;
let bootConnectDeadline = null;
let bootConnectActive = false;
let bootTimeoutModalResolve = null;

function formatBootCountdownText(seconds) {
    return translate('bootModalCountdown').replace('{seconds}', String(seconds));
}

async function waitForBootConnectWindowEnd(noResetMode) {
    if (noResetMode || !bootConnectDeadline) {
        return;
    }
    const remaining = bootConnectDeadline - Date.now();
    if (remaining > 0) {
        await new Promise((resolve) => setTimeout(resolve, remaining));
    }
}

function getBootConnectPauseMs() {
    return Math.floor(BOOT_CONNECTION_TIMEOUT_MS / BOOT_CONNECT_ATTEMPTS);
}

/** One esptool connect() attempt at a time, spaced across the 10s BOOT countdown. */
async function connectEspSpreadAcrossBootWindow(esploader, connectMode) {
    const deadline = bootConnectDeadline || (Date.now() + BOOT_CONNECTION_TIMEOUT_MS);
    const originalConnect = esploader.connect.bind(esploader);
    const pauseMs = getBootConnectPauseMs();
    let lastError = null;

    while (Date.now() < deadline) {
        try {
            await originalConnect(connectMode, 1);
            return;
        } catch (error) {
            lastError = error;
            try {
                await esploader.transport.disconnect();
            } catch (_) {
                // Port may already be closed
            }

            const remaining = deadline - Date.now();
            if (remaining <= 0) {
                break;
            }
            await new Promise((resolve) => setTimeout(resolve, Math.min(pauseMs, remaining)));
        }
    }

    throw lastError || new Error('Failed to connect with the device');
}

function startBootConnectionCountdownToDeadline(deadline) {
    stopBootConnectionCountdown();

    const container = document.getElementById('bootModalCountdown');
    const textEl = document.getElementById('bootModalCountdownText');
    const fillEl = document.getElementById('bootModalProgressFill');
    if (!container || !textEl || !fillEl) {
        return;
    }

    container.hidden = false;
    const totalMs = BOOT_CONNECTION_TIMEOUT_MS;

    const tick = () => {
        const remaining = Math.max(0, deadline - Date.now());
        const seconds = Math.ceil(remaining / 1000);
        const percent = (remaining / totalMs) * 100;

        textEl.textContent = formatBootCountdownText(seconds);
        fillEl.style.width = `${percent}%`;

        if (remaining <= 0) {
            stopBootConnectionCountdown();
        }
    };

    tick();
    bootCountdownTimer = setInterval(tick, 100);
}

function stopBootConnectionCountdown() {
    if (bootCountdownTimer) {
        clearInterval(bootCountdownTimer);
        bootCountdownTimer = null;
    }

    const container = document.getElementById('bootModalCountdown');
    const fillEl = document.getElementById('bootModalProgressFill');
    if (container) {
        container.hidden = true;
    }
    if (fillEl) {
        fillEl.style.width = '100%';
    }
}

async function disconnectEspTransport(transport) {
    if (!transport) {
        return;
    }
    try {
        await transport.disconnect();
    } catch (_) {
        // Transport may already be closed
    }
}

async function preparePortForReconnect() {
    try {
        if (port && port.readable) {
            await port.close();
        }
    } catch (_) {
        // Port may already be closed
    }
}

async function completeEspLoaderAfterConnect(esploader) {
    esploader.info('Detecting chip type... ', false);
    esploader.info(esploader.chip ? esploader.chip.CHIP_NAME : 'unknown!');

    const chipDescription = await esploader.chip.getChipDescription(esploader);
    esploader.info('Chip is ' + chipDescription);
    esploader.info('Features: ' + (await esploader.chip.getChipFeatures(esploader)));
    esploader.info('Crystal is ' + (await esploader.chip.getCrystalFreq(esploader)) + 'MHz');
    esploader.info('MAC: ' + (await esploader.chip.readMac(esploader)));
    await esploader.chip.readMac(esploader);
    if (esploader.chip.postConnect !== undefined) {
        await esploader.chip.postConnect(esploader);
    }
    await esploader.runStub();
    if (esploader.romBaudrate !== esploader.baudrate) {
        await esploader.changeBaud();
    }
    return chipDescription;
}

async function attemptEsp32BootConnectionOnce(esploader, connectMode, noResetMode) {
    if (!noResetMode) {
        showBootModal();
        playAudioFeedback('boot_prompt');
    }

    addLog('🔌 Connecting to ESP32...', 'info');
    if (noResetMode) {
        addLog('🔧 No Reset: hold BOOT + press RESET before clicking flash, then release BOOT', 'warning');
    } else {
        addLog('⚠️ HOLD the BOOT button NOW until you see "Connected"!', 'warning');
    }
    updateProgress(10, 'Connecting...', noResetMode ? 'No Reset mode' : 'Hold BOOT button now!');
    playAudioFeedback('connecting');

    bootConnectActive = true;
    try {
        if (noResetMode) {
            return await esploader.main(connectMode);
        }

        await connectEspSpreadAcrossBootWindow(esploader, connectMode);
        return await completeEspLoaderAfterConnect(esploader);
    } finally {
        bootConnectActive = false;
    }
}

async function connectEsp32WithBootUserRetry(serialPort, terminal, flashBaudrate, connectMode, noResetMode) {
    let connectRetries = 0;

    for (;;) {
        const transport = new esptooljs.Transport(serialPort);
        const loader = new esptooljs.ESPLoader({
            transport: transport,
            baudrate: flashBaudrate,
            terminal: terminal,
            romBaudrate: 115200,
            debugLogging: false
        });
        loader.DEFAULT_TIMEOUT = noResetMode
            ? BOOT_CONNECTION_TIMEOUT_MS
            : BOOT_CONNECT_ATTEMPT_TIMEOUT_MS;
        esploader = loader;

        try {
            const chip = await attemptEsp32BootConnectionOnce(loader, connectMode, noResetMode);
            if (!chip) {
                throw new Error('Failed to connect with the device');
            }
            return chip;
        } catch (error) {
            await disconnectEspTransport(transport);

            await waitForBootConnectWindowEnd(noResetMode);

            connectRetries++;
            addLog(`⏱️ Connection failed (attempt ${connectRetries})`, 'warning');

            const shouldRetry = await showBootTimeoutRetryModal();
            if (!shouldRetry) {
                addLog('❌ Flash cancelled by user', 'error');
                const cancelled = error;
                cancelled.bootConnectionCancelled = true;
                throw cancelled;
            }

            addLog('🔄 Retrying connection with the same port...', 'info');
            logFlashEvent(
                selectedProject ? selectedProject.id : 'unknown',
                selectedProject ? selectedProject.name : 'Unknown',
                'flash_retry',
                false,
                error.message,
                'connection_timeout'
            );
            await preparePortForReconnect();
            await new Promise((resolve) => setTimeout(resolve, 300));
        }
    }
}

function showBootTimeoutRetryModal() {
    closeBootModal();

    return new Promise((resolve) => {
        bootTimeoutModalResolve = resolve;
        const modal = document.getElementById('bootTimeoutModal');
        const title = document.getElementById('bootTimeoutModalTitle');
        const text = document.getElementById('bootTimeoutModalText');
        if (title) {
            title.textContent = translate('bootTimeoutModalTitle');
        }
        if (text) {
            text.innerHTML = translate('bootTimeoutModalText');
        }
        if (modal) {
            modal.classList.add('show');
        } else {
            const plainText = translate('bootTimeoutModalText')
                .replace(/<br\s*\/?>/gi, '\n')
                .replace(/<[^>]+>/g, '');
            resolve(window.confirm(`${translate('bootTimeoutModalTitle')}\n\n${plainText}`));
        }
    });
}

function closeBootTimeoutRetryModal() {
    const modal = document.getElementById('bootTimeoutModal');
    if (modal) {
        modal.classList.remove('show');
    }
    if (bootTimeoutModalResolve) {
        bootTimeoutModalResolve(false);
        bootTimeoutModalResolve = null;
    }
}

function confirmBootTimeoutRetry(retry) {
    const modal = document.getElementById('bootTimeoutModal');
    if (modal) {
        modal.classList.remove('show');
    }
    if (bootTimeoutModalResolve) {
        bootTimeoutModalResolve(retry);
        bootTimeoutModalResolve = null;
    }
}

function showBootModal() {
    stopBootConnectionCountdown();
    bootConnectDeadline = Date.now() + BOOT_CONNECTION_TIMEOUT_MS;
    startBootConnectionCountdownToDeadline(bootConnectDeadline);

    const modal = document.getElementById('bootModal');
    const img = document.getElementById('bootModalImage');
    if (img) {
        const guideSrc = selectedProject?.bootGuideImage || selectedProject?.image;
        if (guideSrc) {
            img.src = guideSrc;
            img.style.display = '';
        } else {
            img.src = '';
            img.style.display = 'none';
        }
    }
    modal.classList.add('show');
}

function closeBootModal() {
    stopBootConnectionCountdown();
    bootConnectDeadline = null;
    const modal = document.getElementById('bootModal');
    if (modal) modal.classList.remove('show');
}

// Close modal when clicking outside (not while a connection attempt is running)
document.addEventListener('click', (e) => {
    const modal = document.getElementById('bootModal');
    if (e.target === modal && !bootConnectActive) {
        closeBootModal();
    }
});

// ===== NO RESET MODAL FUNCTIONS =====

// Promise resolve callback - set when modal is shown, called when user clicks OK
let noResetModalResolve = null;

// Show no-reset modal and return a promise that resolves when user clicks "Done"
function showNoResetModal() {
    return new Promise((resolve) => {
        noResetModalResolve = resolve;
        const modal = document.getElementById('noResetModal');
        const img = document.getElementById('noResetModalImage');
        if (img) {
            const guideSrc = selectedProject?.bootGuideImage || selectedProject?.image;
            if (guideSrc) {
                img.src = guideSrc;
                img.style.display = '';
            } else {
                img.src = '';
                img.style.display = 'none';
            }
        }
        modal.classList.add('show');
    });
}

// Called when user clicks "Done, Ready to Connect"
function confirmNoResetReady() {
    const modal = document.getElementById('noResetModal');
    modal.classList.remove('show');
    if (noResetModalResolve) {
        noResetModalResolve();
        noResetModalResolve = null;
    }
}

// ===== PORT BUSY MODAL FUNCTIONS =====

// Promise resolve callback - set when modal is shown, called when user clicks Yes/No
let portBusyModalResolve = null;

// Show port-busy modal and return a promise that resolves with true (retry) or false (cancel)
function showPortBusyModal(attemptCount) {
    return new Promise((resolve) => {
        portBusyModalResolve = resolve;
        const modal = document.getElementById('portBusyModal');
        const title = document.getElementById('portBusyModalTitle');
        const text = document.getElementById('portBusyModalText');
        if (title) title.textContent = translate('portBusyModalTitle');
        if (text) {
            let baseText = translate('portBusyModalText');
            if (baseText.includes('{attempt}')) {
                baseText = baseText.replace('{attempt}', String(attemptCount));
            }
            text.innerHTML = baseText;
        }
        modal.classList.add('show');
    });
}

// Called when user clicks "Yes, try again" (retry=true) or "No, cancel" (retry=false)
function confirmPortBusyRetry(retry) {
    const modal = document.getElementById('portBusyModal');
    modal.classList.remove('show');
    if (portBusyModalResolve) {
        portBusyModalResolve(retry);
        portBusyModalResolve = null;
    }
}

// ===== CONSOLE COLLAPSE FUNCTIONS =====

let consoleCollapsed = true;

function applyConsoleCollapsedState() {
    const body = document.getElementById('consoleBody');
    const icon = document.getElementById('consoleToggleIcon');
    const text = document.getElementById('consoleToggleText');
    if (!body || !icon || !text) return;

    if (consoleCollapsed) {
        body.classList.add('collapsed');
        icon.classList.add('collapsed');
        text.textContent = translate('showLogs') || 'Show';
    } else {
        body.classList.remove('collapsed');
        icon.classList.remove('collapsed');
        text.textContent = translate('hideLogs') || 'Hide';
    }
}

function toggleConsole() {
    consoleCollapsed = !consoleCollapsed;
    applyConsoleCollapsedState();
}

// ===== PROGRESS BAR FUNCTIONS =====

let totalBytes = 0;
let writtenBytes = 0;
let currentStage = 'idle'; // idle, downloading, erasing, writing, done

function showProgress() {
    const container = document.getElementById('progressContainer');
    container.classList.add('active');
}

function hideProgress() {
    const container = document.getElementById('progressContainer');
    container.classList.remove('active');
}

function updateProgress(percent, label, status) {
    const fill = document.getElementById('progressBarFill');
    const percentText = document.getElementById('progressPercent');
    const labelText = document.getElementById('progressLabel');
    const statusText = document.getElementById('progressStatus');
    
    fill.style.width = percent + '%';
    percentText.textContent = Math.round(percent) + '%';
    
    if (label) labelText.textContent = label;
    if (status) statusText.textContent = status;
}

function calculateGlobalProgress() {
    // Global progress stages:
    // 1. Downloading: 0-10%
    // 2. Connecting: 10-15%
    // 3. Erasing: 15-20%
    // 4. Writing: 20-100%
    
    let percent = 0;
    
    switch (currentStage) {
        case 'downloading':
            // 0-10%
            percent = 10 * (writtenBytes / totalBytes);
            break;
        case 'connecting':
            percent = 10;
            break;
        case 'erasing':
            percent = 15;
            break;
        case 'writing':
            // 20-100%
            percent = 20 + (80 * (writtenBytes / totalBytes));
            break;
        case 'done':
            percent = 100;
            break;
    }
    
    return Math.min(100, Math.max(0, percent));
}

// ===== 3D CAROUSEL FUNCTIONALITY =====

let currentCarouselIndex = 0;
let carouselProjects = [];
let isAnimating = false;
let carouselKeyboardSetupDone = false;
let carouselSwipeSetupDone = false;

// Initialize carousel
function initCarousel() {
    if (!allProjects || allProjects.length === 0) return;
    
    carouselProjects = allProjects.filter(project => projectSupportsVersion(project, preferredVersionId));
    if (carouselProjects.length === 0) {
        carouselProjects = allProjects;
    }
    currentCarouselIndex = 0;
    
    try {
        buildCarousel();
        updateCarouselPositions();
        selectProjectByIndex(0);
        if (!carouselKeyboardSetupDone) {
            setupCarouselKeyboard();
            carouselKeyboardSetupDone = true;
        }
        if (!carouselSwipeSetupDone) {
            setupCarouselSwipe();
            carouselSwipeSetupDone = true;
        }
    } catch (err) {
        console.error('Carousel init error:', err);
        const container = document.getElementById('projectCards');
        if (container) {
            container.innerHTML = '<p class="alert alert-error">Failed to load project cards. Check console (F12).</p>';
        }
    }
}

// Build carousel HTML structure
function buildCarousel() {
    const container = document.getElementById('projectCards');
    if (!container) return;
    
    // Create carousel wrapper
    const wrapper = document.createElement('div');
    wrapper.className = 'carousel-wrapper';
    
    // Create carousel container
    const carouselContainer = document.createElement('div');
    carouselContainer.className = 'carousel-container';
    
    // Create carousel track
    const track = document.createElement('div');
    track.className = 'carousel-track';
    track.id = 'carouselTrack';
    
    const totalProjects = carouselProjects.length;
    
    // Optimize number of copies based on project count
    // ≤3 projects: need 3 copies (all visible at once, need extras for wrap)
    // ≥4 projects: need 2 copies (hidden projects available as next/prev)
    const numCopies = totalProjects <= 3 ? 3 : 2;
    
    console.log(`Creating ${totalProjects} projects × ${numCopies} copies = ${totalProjects * numCopies} cards`);
    
    for (let copy = 0; copy < numCopies; copy++) {
        carouselProjects.forEach((project, index) => {
            const card = createProjectCard(project, index);
            card.setAttribute('data-project-index', index);
            card.setAttribute('data-copy', copy);
            track.appendChild(card);
        });
    }
    
    // Create navigation arrows
    const prevButton = document.createElement('button');
    prevButton.className = 'carousel-nav carousel-nav-prev';
    prevButton.innerHTML = '◀';
    prevButton.onclick = () => rotateCarousel(-1);
    prevButton.setAttribute('aria-label', 'Previous project');
    
    const nextButton = document.createElement('button');
    nextButton.className = 'carousel-nav carousel-nav-next';
    nextButton.innerHTML = '▶';
    nextButton.onclick = () => rotateCarousel(1);
    nextButton.setAttribute('aria-label', 'Next project');
    
    carouselContainer.appendChild(prevButton);
    carouselContainer.appendChild(track);
    carouselContainer.appendChild(nextButton);
    
    wrapper.appendChild(carouselContainer);
    
    // Create indicators
    if (carouselProjects.length > 1) {
        const indicators = createCarouselIndicators();
        wrapper.appendChild(indicators);
    }
    
    // Replace old container
    container.innerHTML = '';
    container.appendChild(wrapper);
}

// Create individual project card
function createProjectCard(project, index) {
    const card = document.createElement('div');
    card.className = 'project-card';
    card.dataset.index = index;
    
    // Check if project is disabled
    const isEnabled = project.enabled !== false;
    if (!isEnabled) {
        card.classList.add('disabled');
    }
    
    // Click card to make it active (only if enabled)
    card.onclick = () => {
        if (!isEnabled) {
            // Visual feedback (grayed out, cursor not-allowed) is enough
            // No console spam needed
            return;
        }
        if (index !== currentCarouselIndex && !isAnimating) {
            rotateCarouselToIndex(index);
        }
    };
    
    // Card image with optional badge overlay (bottom-right, 25% height)
    if (project.image || project.badgeImage) {
        const imageWrap = document.createElement('div');
        imageWrap.className = 'project-image-wrapper';
        if (project.image) {
            const img = document.createElement('img');
            img.className = 'project-image';
            img.src = project.image;
            img.alt = project.name || '';
            imageWrap.appendChild(img);
        }
        if (project.badgeImage) {
            const badgeImg = document.createElement('img');
            badgeImg.className = 'project-badge-image';
            badgeImg.src = project.badgeImage;
            badgeImg.alt = '';
            badgeImg.onerror = () => { badgeImg.style.display = 'none'; };
            imageWrap.appendChild(badgeImg);
        }
        card.appendChild(imageWrap);
    }
    
    // Card content - Title, Badge, Version at top
    const content = document.createElement('div');
    content.className = 'project-content';
    
    // Title
    const title = document.createElement('h3');
    title.className = 'project-title';
    title.textContent = project.name || '';
    content.appendChild(title);
    
    // Badges container (for badge, version, flash count on same line)
    const badgesContainer = document.createElement('div');
    badgesContainer.className = 'project-badges-row';
    
    // Badge
    if (project.badge && typeof project.badge === 'object') {
        const badgeEl = document.createElement('span');
        badgeEl.className = 'project-badge';
        badgeEl.textContent = project.badge[currentLang] || project.badge.en || '';
        badgesContainer.appendChild(badgeEl);
    }
    
    // Version (clickable with icon if releaseNotes exists)
    const versionEl = buildVersionBadgeElement(project);
    if (versionEl) {
        badgesContainer.appendChild(versionEl);
    }
    
    // Flash count badge will be added here by loadFlashCounts()
    
    content.appendChild(badgesContainer);
    
    card.appendChild(content);
    
    // Description below title/badge/version
    const description = document.createElement('p');
    description.className = 'project-description';
    const descObj = project.description && typeof project.description === 'object' ? project.description : {};
    const rawDesc = descObj[currentLang] || descObj.en || '';
    // Support \"\\n\" sequences in JSON as real line breaks
    description.textContent = rawDesc.replace(/\\n/g, '\n');
    card.appendChild(description);
    
    // Project icon_left/icon and icon_right/badgeRadio (same size, icon_right to the right of icon_left)
    const iconLeft = project.icon_left || project.icon;
    const iconRight = project.icon_right || project.badgeRadio;
    if (iconLeft || iconRight) {
        const iconContainer = document.createElement('div');
        iconContainer.className = 'project-icon-container';
        const iconRow = document.createElement('div');
        iconRow.className = 'project-icon-row';
        if (iconLeft) {
            const icon = document.createElement('img');
            icon.className = 'project-icon project-icon-left';
            icon.src = iconLeft;
            icon.alt = '';
            icon.onerror = () => { icon.style.display = 'none'; };
            iconRow.appendChild(icon);
        }
        if (iconRight) {
            const iconRightEl = document.createElement('img');
            iconRightEl.className = 'project-icon project-icon-right';
            iconRightEl.src = iconRight;
            iconRightEl.alt = '';
            iconRightEl.onerror = () => { iconRightEl.style.display = 'none'; };
            iconRow.appendChild(iconRightEl);
        }
        iconContainer.appendChild(iconRow);
        
        // Download line (below icon row): firmware download, and (U35) the
        // debug symbols (.elf) package when the selected version has one.
        if (project.downloadFirmware) {
            const downloadRow = document.createElement('div');
            downloadRow.className = 'firmware-download-row';

            const downloadLink = document.createElement('a');
            const downloadHref = getProjectDownloadFirmware(project);
            downloadLink.href = downloadHref;
            downloadLink.download = '';
            downloadLink.className = 'firmware-download-link';
            downloadLink.title = translate('downloadFirmware') || 'Download firmware for offline use';
            downloadLink.setAttribute('aria-label', downloadLink.title);
            downloadLink.innerHTML = `<svg class="firmware-download-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
            </svg><span class="firmware-download-label">${translate('downloadFirmwareShort')}</span>`;
            if (!downloadHref) {
                downloadLink.style.display = 'none';
            }
            downloadRow.appendChild(downloadLink);

            const symbolsLink = document.createElement('a');
            const symbolsHref = getProjectDownloadSymbols(project);
            symbolsLink.href = symbolsHref;
            symbolsLink.download = '';
            symbolsLink.className = 'firmware-symbols-link';
            symbolsLink.title = translate('downloadSymbols');
            symbolsLink.setAttribute('aria-label', symbolsLink.title);
            symbolsLink.innerHTML = `<span class="firmware-symbols-icon" aria-hidden="true">🧝</span><span class="firmware-download-label">${translate('downloadSymbolsShort')}</span>`;
            if (!symbolsHref) {
                symbolsLink.style.display = 'none';
            }
            downloadRow.appendChild(symbolsLink);

            iconContainer.appendChild(downloadRow);
        }
        
        card.appendChild(iconContainer);
    }
    
    // Links (documentation, url) - on same line at bottom
    if (project.documentation || project.url) {
        const linksContainer = document.createElement('div');
        linksContainer.className = 'project-links';
        
        if (project.documentation) {
            const docLink = document.createElement('a');
            docLink.href = project.documentation;
            docLink.target = '_blank';
            docLink.rel = 'noopener';
            docLink.className = 'project-link';
            docLink.innerHTML = '📄 ' + (translate('documentation') || 'Documentation');
            linksContainer.appendChild(docLink);
        }
        
        if (project.url) {
            const urlLink = document.createElement('a');
            urlLink.href = project.url;
            urlLink.target = '_blank';
            urlLink.rel = 'noopener';
            urlLink.className = 'project-link';
            urlLink.innerHTML = '🔗 ' + (translate('learnMore') || 'Learn More');
            linksContainer.appendChild(urlLink);
        }
        
        card.appendChild(linksContainer);  // Add to card, not content
    }
    
    return card;
}

// Create carousel indicators
function createCarouselIndicators() {
    const indicators = document.createElement('div');
    indicators.className = 'carousel-indicators';
    indicators.id = 'carouselIndicators';
    
    carouselProjects.forEach((project, index) => {
        const indicator = document.createElement('button');
        indicator.className = 'carousel-indicator';
        indicator.dataset.index = index;
        indicator.onclick = () => rotateCarouselToIndex(index);
        indicator.setAttribute('aria-label', `Go to ${project.name}`);
        
        if (index === 0) {
            indicator.classList.add('active');
        }
        
        indicators.appendChild(indicator);
    });
    
    return indicators;
}

// Update carousel positions
function updateCarouselPositions() {
    const cards = document.querySelectorAll('.project-card');
    const totalProjects = carouselProjects.length;
    const currentId = currentCarouselIndex;
    
    // Calculate which IDs should be visible at each position
    const leftId = currentId === 0 ? totalProjects - 1 : currentId - 1;
    const centerId = currentId;
    const rightId = currentId === totalProjects - 1 ? 0 : currentId + 1;
    
    console.log(`Current: ${currentId}, Left: ${leftId}, Center: ${centerId}, Right: ${rightId}`);
    
    // Group cards by project index
    const cardsByProject = {};
    cards.forEach(card => {
        const projectIndex = parseInt(card.getAttribute('data-project-index'));
        if (!cardsByProject[projectIndex]) {
            cardsByProject[projectIndex] = [];
        }
        cardsByProject[projectIndex].push(card);
    });
    
    // Function to get current position of a card
    const getCurrentPosition = (card) => {
        for (let pos of [-2, -1, 0, 1, 2]) {
            if (card.classList.contains(`position-${pos}`)) {
                return pos;
            }
        }
        return null; // card is hidden
    };
    
    // Assign positions, preferring cards already close to target
    const assignPosition = (projectIndex, targetPosition) => {
        const candidateCards = cardsByProject[projectIndex];
        if (!candidateCards || candidateCards.length === 0) return null;
        
        // Find card closest to target position (to minimize jump)
        let bestCard = candidateCards[0];
        let bestDistance = Infinity;
        
        candidateCards.forEach(card => {
            const currentPos = getCurrentPosition(card);
            if (currentPos === null) {
                // Hidden cards are far away
                bestCard = bestCard || card;
            } else {
                const distance = Math.abs(currentPos - targetPosition);
                if (distance < bestDistance) {
                    bestDistance = distance;
                    bestCard = card;
                }
            }
        });
        
        return bestCard;
    };
    
    // Assign cards to positions
    const leftCard = assignPosition(leftId, -1);
    const centerCard = assignPosition(centerId, 0);
    const rightCard = assignPosition(rightId, 1);
    
    const assignedCards = new Set([leftCard, centerCard, rightCard]);
    
    // Update all cards
    cards.forEach(card => {
        const isDisabled = card.classList.contains('disabled');
        card.className = 'project-card';
        if (isDisabled) {
            card.classList.add('disabled');
        }
        
        if (card === leftCard) {
            card.style.display = '';
            card.classList.add('position--1');
            card.style.setProperty('--position', -1);
        } else if (card === centerCard) {
            card.style.display = '';
            card.classList.add('position-0');
            card.style.setProperty('--position', 0);
        } else if (card === rightCard) {
            card.style.display = '';
            card.classList.add('position-1');
            card.style.setProperty('--position', 1);
        } else {
            card.style.display = 'none';
        }
    });
    
    // Update indicators
    updateCarouselIndicators();
}

// Update indicator states
function updateCarouselIndicators() {
    const indicators = document.querySelectorAll('.carousel-indicator');
    indicators.forEach((indicator, index) => {
        if (index === currentCarouselIndex) {
            indicator.classList.add('active');
        } else {
            indicator.classList.remove('active');
        }
    });
}

// Rotate carousel
// Rotate carousel with direction
// Rotate carousel with direction
function rotateCarousel(direction) {
    if (isAnimating) return;
    
    let newIndex = currentCarouselIndex + direction;
    const totalProjects = carouselProjects.length;
    
    // Wrap with modulo
    newIndex = ((newIndex % totalProjects) + totalProjects) % totalProjects;
    
    rotateCarouselToIndex(newIndex);
}

// Rotate to specific index
function rotateCarouselToIndex(targetIndex) {
    if (isAnimating || targetIndex === currentCarouselIndex) return;
    if (targetIndex < 0 || targetIndex >= carouselProjects.length) return;
    
    isAnimating = true;
    currentCarouselIndex = targetIndex;
    
    // Update positions with smooth transition
    updateCarouselPositions();
    
    // Select the project
    selectProjectByIndex(targetIndex);
    
    // Reset animation lock after transition
    setTimeout(() => {
        isAnimating = false;
    }, 700); // Match CSS transition duration
}

// Select project by index
function selectProjectByIndex(index) {
    if (index < 0 || index >= carouselProjects.length) return;
    
    const project = carouselProjects[index];
    
    // Check if project is enabled
    const isEnabled = project.enabled !== false;
    
    const flashSection = document.getElementById('flashSection');
    
    if (!isEnabled) {
        // Don't select disabled projects
        selectedProject = null;
        selectedProjectVersion = null;
        updateEraseAllNote();
        resetInstallWizardProgress();

        // Hide flash section for disabled projects
        if (flashSection) {
            flashSection.classList.remove('active');
        }

        updateInstallStepper();
        // No console spam - user sees disabled card, that's enough
        return;
    }
    
    // Check browser compatibility - if not supported, treat like disabled project
    if (!navigator.serial) {
        // Play error sound ONLY if:
        // 1. User has actually clicked something (not on automatic selection at page load)
        // 2. Sound has not been played yet
        if (firstUserInteractionDone && !browserErrorSoundPlayed) {
            playAudioFeedback('error_wrong_browser');
            browserErrorSoundPlayed = true; // Mark as played, won't play again
        } else if (!firstUserInteractionDone) {
            // Mark that we need to play sound on first real interaction
            console.log('%c⚠️ Browser not supported - Web Serial API not available', 'color: #ff5555; font-weight: bold;');
        }
        
        // Don't select project
        selectedProject = null;
        selectedProjectVersion = null;
        updateEraseAllNote();
        
        // Hide flash section
        if (flashSection) {
            flashSection.classList.remove('active');
        }
        
        // Show warning in console
        const consoleContainer = document.getElementById('consoleContainer');
        if (consoleContainer) {
            consoleContainer.innerHTML = '';
            addLog('⚠️ Browser not supported. Please use Chrome, Edge, or Opera.', 'error');
            addLog('Web Serial API is required for flashing ESP32 devices.', 'warning');
        }

        resetInstallWizardProgress();
        updateInstallStepper();
        return;
    }

    const previousProjectId = selectedProject?.id;
    selectedProject = project;
    selectedProjectVersion = getCurrentProjectVersion(project) || getActiveProjectVersion(project);
    updateEraseAllNote();
    if (previousProjectId !== project.id) {
        resetInstallWizardProgress();
    }
    refreshProjectVersionInCarousel(index);
    
    // Show flash section for enabled projects
    if (flashSection) {
        flashSection.classList.add('active');
    }
    
    // Update flash button state
    const flashButton = document.getElementById('flashButton');
    if (flashButton) {
        flashButton.disabled = false;
        flashButton.textContent = translate('flashButton');
    }
    
    // Update project info display
    updateSelectedProjectInfo(project);

    updateFirmwareVersionSelector();
    loadFlashCounts();
    
    // Add visual feedback
    const selectedVersionText = selectedProjectVersion?.version || project.version || 'n/a';
    addLog(`📦 ${translate('projectSelected') || 'Project selected'}: ${project.name} (${selectedVersionText})`, 'info');

    updateInstallStepper();
}

// Keyboard navigation
function setupCarouselKeyboard() {
    document.addEventListener('keydown', (e) => {
        // Only if not typing in input
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
            return;
        }
        
        switch(e.key) {
            case 'ArrowLeft':
                e.preventDefault();
                rotateCarousel(-1);
                break;
            case 'ArrowRight':
                e.preventDefault();
                rotateCarousel(1);
                break;
            case 'Home':
                e.preventDefault();
                rotateCarouselToIndex(0);
                break;
            case 'End':
                e.preventDefault();
                rotateCarouselToIndex(carouselProjects.length - 1);
                break;
        }
    });
}

// Touch/Swipe support
function setupCarouselSwipe() {
    const container = document.getElementById('carouselTrack');
    if (!container) return;
    
    let touchStartX = 0;
    let touchEndX = 0;
    
    container.addEventListener('touchstart', (e) => {
        touchStartX = e.changedTouches[0].screenX;
    }, { passive: true });
    
    container.addEventListener('touchend', (e) => {
        touchEndX = e.changedTouches[0].screenX;
        handleSwipe();
    }, { passive: true });
    
    function handleSwipe() {
        const swipeThreshold = 50;
        const diff = touchStartX - touchEndX;
        
        if (Math.abs(diff) > swipeThreshold) {
            if (diff > 0) {
                // Swiped left - go to next
                rotateCarousel(1);
            } else {
                // Swiped right - go to previous
                rotateCarousel(-1);
            }
        }
    }
}

// Update carousel on language change
function updateCarouselLanguage() {
    const cards = document.querySelectorAll('.project-card');
    
    cards.forEach((card, index) => {
        const project = carouselProjects[index];
        if (!project) return;
        
        // Update description
        const description = card.querySelector('.project-description');
        if (description && project.description) {
            const descObj = typeof project.description === 'object' ? project.description : {};
            const rawDesc = descObj[currentLang] || descObj.en || '';
            description.textContent = rawDesc.replace(/\\n/g, '\n');
        }
        
        // Update badge (singular, not badges)
        const badge = card.querySelector('.project-badge');
        if (badge && project.badge) {
            badge.textContent = project.badge[currentLang] || project.badge.en;
        }

        // Download line: labels and tooltips (firmware, U35 symbols)
        const downloadLink = card.querySelector('.firmware-download-link');
        if (downloadLink) {
            downloadLink.title = translate('downloadFirmware');
            downloadLink.setAttribute('aria-label', downloadLink.title);
            const label = downloadLink.querySelector('.firmware-download-label');
            if (label) label.textContent = translate('downloadFirmwareShort');
        }
        const symbolsLink = card.querySelector('.firmware-symbols-link');
        if (symbolsLink) {
            symbolsLink.title = translate('downloadSymbols');
            symbolsLink.setAttribute('aria-label', symbolsLink.title);
            const label = symbolsLink.querySelector('.firmware-download-label');
            if (label) label.textContent = translate('downloadSymbolsShort');
        }
    });
}
