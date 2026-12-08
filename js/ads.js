// Web Installer - Google AdSense slots
//
// Production: loads the AdSense script and fills each <ins class="adsbygoogle">
// once it is visible (non-zero width), so the side slots hidden on narrower
// screens are only requested when the window is wide enough to show them.
//
// Dev preview (same idea as esp3d.io in dev mode): on localhost / local network,
// or with ?adpreview=1, no Google script is loaded and every slot is replaced by
// a dashed placeholder showing its name, slot id and size.
// Force real ads locally with ?adpreview=0.
(function () {
    const AD_CLIENT = 'ca-pub-7000738315770053';

    function isPreviewMode() {
        const param = new URLSearchParams(window.location.search).get('adpreview');
        if (param === '1') return true;
        if (param === '0') return false;
        const host = window.location.hostname;
        return window.location.protocol === 'file:'
            || host === 'localhost'
            || host === '127.0.0.1'
            || host === '[::1]'
            || host.endsWith('.local')
            || /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(host);
    }

    function showPreviews() {
        document.querySelectorAll('ins.adsbygoogle').forEach((ins) => {
            const wrapper = ins.closest('.ad-slot');
            const preview = document.createElement('div');
            preview.className = 'ad-preview';
            const title = document.createElement('div');
            title.className = 'ad-preview-title';
            title.textContent = 'AdSense Preview';
            preview.appendChild(title);
            [
                wrapper?.dataset.adName || '',
                `slot: ${ins.dataset.adSlot}`,
                `format: ${ins.dataset.adFormat}`,
            ].filter(Boolean).forEach((line) => {
                const meta = document.createElement('div');
                meta.className = 'ad-preview-meta';
                meta.textContent = line;
                preview.appendChild(meta);
            });
            ins.replaceWith(preview);
        });
    }

    function loadAdSenseScript() {
        const script = document.createElement('script');
        script.async = true;
        script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${AD_CLIENT}`;
        script.crossOrigin = 'anonymous';
        document.head.appendChild(script);
    }

    function fillVisibleSlots() {
        document.querySelectorAll('ins.adsbygoogle').forEach((ins) => {
            if (ins.dataset.adsInit === '1') return;
            if (ins.offsetWidth === 0) return;
            ins.dataset.adsInit = '1';
            try {
                (window.adsbygoogle = window.adsbygoogle || []).push({});
            } catch (e) {
                console.warn('[Ads] slot init failed', e);
            }
        });
    }

    function init() {
        if (isPreviewMode()) {
            showPreviews();
            return;
        }
        loadAdSenseScript();
        fillVisibleSlots();
        let resizeTimer = null;
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(fillVisibleSlots, 300);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
