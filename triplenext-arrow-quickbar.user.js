// ==UserScript==
// @name        Отдельные панели для стрелок
// @namespace    https://tngadmin.triplenext.net/
// @version      1.9.29
// @description  Быстрые мини-панели у стрелок (появляются при наведении; горизонтальные — чуть выше середины квадратика, вертикальные — правее середины, без AR↓; панель управления перетаскивается и скрывается/показывается по кнопке F4; CS→S, SM красным; hover-подсветка и увеличение кнопок с пружинкой; W↓ — дубль горизонтальной стрелки ниже кольца на 5 мм: копия становится Width, оригинал — Size; AR↓ — дубль горизонтальной стрелки на 3 мм ниже: копия становится AR, оригинал — Size)
// @match        https://*.triplenext.net/*
// @run-at       document-idle
// @grant        none
// @license      MIT
// @updateURL    https://raw.githubusercontent.com/aleksandrrybak1969-a11y/-my-userscripts/main/triplenext-arrow-quickbar.user.js
// @downloadURL  https://raw.githubusercontent.com/aleksandrrybak1969-a11y/-my-userscripts/main/triplenext-arrow-quickbar.user.js
// ==/UserScript==

(function () {
    'use strict';

    const STORAGE_ENABLED = 'tm_qb_enabled_v1';
    const STORAGE_SUPPRESS = 'tm_qb_suppress_v1';
    const STORAGE_CONTROLS_POS = 'tm_qb_controls_pos_v1';
    const STORAGE_CONTROLS_HIDDEN = 'tm_qb_controls_hidden_v1';

    const PANEL_SELECTOR = '.measurementsPanel';
    const CANDIDATE_PRIMARY_WAIT_MS = 220;
    const CANDIDATE_FALLBACK_WAIT_MS = 110;
    const WATCHDOG_MS = 180;
    const PREHOVER_DEBOUNCE_MS = 45;
    const BAR_HIDE_DELAY_MS = 120;
    const AR_SHIFT_PX = 3 * 96 / 25.4; // 3 мм на экране
    // === W↓ ===
    const W_SHIFT_BELOW_IMAGE_PX = 5 * 96 / 25.4; // 5 мм ниже изображения кольца

    const RENAME_KEYS = new Set(['W', 'H', 'D', 'FS', 'CS', 'P', 'AR']);
    const BAR_ISOLATED_EVENTS = [
        'pointerdown', 'pointerup', 'pointermove',
        'mousedown', 'mouseup', 'mousemove',
        'click', 'dblclick', 'auxclick', 'contextmenu',
        'touchstart', 'touchend', 'touchmove',
    ];

    let enabled = localStorage.getItem(STORAGE_ENABLED) !== '0';
    let suppressNative = localStorage.getItem(STORAGE_SUPPRESS) !== '0';

    // Режим обработки закраски: 'auto' / 'force' / 'off'
    let brushModePref = 'auto';
    let paintModeActive = false;
    let autoPaintDetected = false;

    // Автообучаемое смещение .measurementsPanel относительно label стрелки (в экранных px)
    let hasLearnedOffset = false;
    let learnedScreenOffsetX = 0;
    let learnedScreenOffsetY = 0;
    let lastVerifiedRect = null;

    let layerEl = null;
    let layerHost = null;
    let controlsEl = null;
    let currentSvg = null;
    let currentSvgParent = null;
    let svgObserver = null;
    let parentObserver = null;
    let toolbarEl = null;
    let toolbarObserver = null;
    let measureRefs = { cm: null, inBtn: null, rm: null };
    let toolbarSawMeasureBtns = false;

    let rafPending = false;
    let isDragging = false;
    let busyAction = false;
    let paintTimers = [];
    let bodyScanTimer = null;
    let tempDisplayTimer = null;

    // Запоминаем рабочий элемент наведения и состояние pre-hover / реального hover
    let preferredHoverKind = null;
    let lastRealHoverKind = null;
    let preHoverDebounceTimer = null;
    let preHoverToken = 0;
    let preHoverPromise = null;
    let preHoverArrowKey = null;
    let preHoverAbort = false;
    let preHoverState = null; // { arrowKey, prevInfo, time }

    let lastHoveredArrowKey = null;
    let currentlyHoveredEl = null;
    let activeArrowByPanel = null;
    let lastPanelSig = '';
    let lastRawPathCount = -1;
    let lastSvgVisible = false;
    let lastSvgToHostOffset = { x: NaN, y: NaN };

    const barMap = new Map();          // arrowKey -> { el, buttons, anchor, relBox, occluded }
    const arrowStateCache = new Map(); // arrowKey -> { isScaling, slDisabled, csHidden }
    let latestArrows = [];

    // === Shield для синтетического drag ===
    let syntheticDragActive = false;
    let dragShieldInstalled = false;
    let lastSyntheticX = 0;
    let lastSyntheticY = 0;

    const BUTTON_DEFS = [
        { key: 'D',    label: 'D',    title: 'Depth',                                  cls: '' },
        { key: 'W',    label: 'W',    title: 'Width',                                  cls: '' },
        { key: 'H',    label: 'H',    title: 'Height',                                 cls: '' },
        // === AR↓ (было 0→AR) ===
        { key: 'D2AR', label: 'AR↓',  title: 'Дубль на 3 мм ниже в AR; оригинал становится Size (S)', cls: 'tm-qb-dup' },
        // === W↓ ===
        { key: 'D2W',  label: 'W↓',   title: 'Дубль ниже кольца (5 мм) в Width; оригинал становится Size (S)', cls: 'tm-qb-dup' },
        // === S и Dup поменяны местами (S перед Dup) ===
        { key: 'CS',   label: 'S',    title: 'Custom Size',                            cls: 'tm-qb-cs' },
        { key: 'DUP',  label: 'Dup',  title: 'Duplicate line',                         cls: 'tm-qb-dup' },
        { key: 'FS',   label: 'F',    title: 'Fixed Size',                             cls: 'tm-qb-fs' },
        { key: 'AR',   label: 'A',    title: 'AR Position',                            cls: '' },
        { key: 'SM',   label: 'M',    title: 'Is scaling measure (автоперенос галочки)', cls: 'tm-qb-sm' },
        { key: 'P',    label: 'P',    title: 'Position',                               cls: '' },
        { key: 'SL',   label: 'SL',   title: 'Scale line',                             cls: '' },
        { key: 'RM',   label: '✕',    title: 'Remove',                                 cls: 'tm-qb-danger' },
    ];

    const BRUSH_ACTIVE_RE = /(paint|brush|eraser|palette|pencil|bucket|flood[-_\s]?fill|feather|hardness|retouch|eyedropper|freehand|color[-_\s]?picker|draw[-_\s]?(mode|tool|btn|mask)|mask[-_\s]?(brush|paint|eraser|tool|btn|draw)|paint[-_\s]?mask|edit[-_\s]?mask|закрас|кист|ластик)/i;
    const BRUSH_EXCLUDE_RE = /(measurement|fixedsize|customsize|pagesize|crop|rotate|layer|save|submit|zoom|undo|redo|defect|approve|cancel|confirm|photoroom|remove\s+measur)/i;
    const BRUSH_PANEL_VISIBLE_RE = /(brush[-_\s]?size|stroke[-_\s]?size|eraser|paint[-_\s]?brush|hardness|feather|brush[-_\s]?panel|paint[-_\s]?panel|mask[-_\s]?panel|draw[-_\s]?panel|tool[-_\s]?brush|tool[-_\s]?eraser)/i;

    function injectStyles() {
        if (document.getElementById('tm-qb-style')) return;
        const style = document.createElement('style');
        style.id = 'tm-qb-style';
        style.textContent = `
            .measurementsPanel {
                transition: none !important;
                animation: none !important;
            }
            /* НЕ используем visibility: hidden — оно наследуется дочерними кнопками SM/CS! */
            .measurementsPanel.tm-qb-suppressed {
                opacity: 0 !important;
                clip-path: inset(50%) !important;
                pointer-events: none !important;
            }
            .measurementsPanel.tm-qb-suppressed * {
                pointer-events: none !important;
            }
            #tm-qb-layer {
                position: absolute;
                top: 0;
                left: 0;
                width: 0;
                height: 0;
                overflow: visible;
                pointer-events: none;
                z-index: 20;
            }
            #tm-qb-layer.tm-qb-dragging {
                opacity: 0.22;
            }
            #tm-qb-layer.tm-qb-dragging .tm-qb-bar {
                pointer-events: none !important;
            }
            #tm-qb-layer.tm-qb-paint-mode,
            #tm-qb-layer.tm-qb-paint-mode .tm-qb-bar,
            #tm-qb-layer.tm-qb-paint-mode .tm-qb-bar:hover,
            #tm-qb-layer.tm-qb-paint-mode .tm-qb-btn {
                pointer-events: none !important;
            }
            /* В режиме закраски: обычные (ненаведённые) бары полностью невидимы */
            #tm-qb-layer.tm-qb-paint-mode .tm-qb-bar {
                opacity: 0 !important;
                filter: grayscale(100%);
                background: rgba(18, 20, 26, 0.35) !important;
                border-color: rgba(255, 255, 255, 0.2) !important;
            }
            /* Показанные/наведённые бары остаются видимыми, но приглушёнными */
            #tm-qb-layer.tm-qb-paint-mode .tm-qb-bar.tm-qb-visible,
            #tm-qb-layer.tm-qb-paint-mode .tm-qb-bar:hover {
                opacity: 0.14 !important;
            }
            .tm-qb-bar {
                position: absolute;
                pointer-events: none;
                display: flex;
                gap: 2px;
                padding: 2px;
                border-radius: 5px;
                background: rgba(18, 20, 26, 0.56);
                border: 1px solid rgba(255, 255, 255, 0.28);
                opacity: 0;
                transition: opacity 0.12s ease;
                user-select: none;
                font-family: "Segoe UI", Arial, sans-serif;
                white-space: nowrap;
                z-index: 1;
                will-change: opacity;
            }
            .tm-qb-bar.tm-qb-visible,
            .tm-qb-bar:hover {
                opacity: 0.98;
                pointer-events: auto;
                background: rgba(18, 20, 26, 0.92);
                z-index: 5;
            }
            .tm-qb-bar.tm-qb-removing {
                opacity: 0 !important;
                visibility: hidden !important;
                pointer-events: none !important;
            }
            .tm-qb-bar.tm-qb-occluded {
                visibility: hidden !important;
                pointer-events: none !important;
            }
            .tm-qb-horiz {
                flex-direction: row;
                align-items: center;
                transform: translate(-50%, calc(-50% - 13px));
            }
            .tm-qb-vert {
                flex-direction: column;
                align-items: center;
                transform: translate(calc(-50% + 21px), -50%);
            }
            .tm-qb-btn {
                min-width: 19px;
                height: 17px;
                padding: 0 3px;
                border: 1px solid rgba(255, 255, 255, 0.22);
                border-radius: 3px;
                background: #000000;
                color: #f8fafc;
                font-size: 9.5px;
                font-weight: 700;
                line-height: 15px;
                text-align: center;
                cursor: pointer;
                margin: 0;
                outline: none;
                transition: transform 0.12s cubic-bezier(0.34, 1.56, 0.64, 1), border-color 0.08s ease, box-shadow 0.08s ease, background-color 0.08s ease;
                transform-origin: center;
            }
            .tm-qb-btn:hover {
                transform: scale(1.45);
                border-color: #ffffff;
                box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.65), 0 0 10px rgba(255, 255, 255, 0.45);
                z-index: 3;
                position: relative;
            }
            .tm-qb-btn:active {
                transform: scale(1.1);
                transition-duration: 0.04s;
            }
            /* S — зелёный фон (непрозрачный, чтобы яркость не зависела от фона панели) */
            .tm-qb-btn.tm-qb-cs {
                background: rgb(22, 163, 74);
                border-color: rgb(134, 239, 172);
                color: #ffffff;
            }
            /* F — оранжевый фон, белый шрифт */
            .tm-qb-btn.tm-qb-fs {
                background: rgb(234, 88, 12);
                border-color: rgb(253, 186, 116);
                color: #ffffff !important;
            }
            /* M (SM) — красный шрифт всегда, фон чёрный */
            .tm-qb-btn.tm-qb-sm {
                background: #000000;
                color: #ff4d4d !important;
            }
            /* Dup — белый тонкий ободок (только рамка, без внутренней тени) */
            .tm-qb-btn.tm-qb-dup {
                border-color: rgb(255, 255, 255);
                box-shadow: none;
            }
            /* ✕ (RM) — красный фон */
            .tm-qb-btn.tm-qb-danger {
                background: rgba(210, 38, 38, 0.82);
                border-color: rgba(252, 165, 165, 0.45);
            }
            .tm-qb-btn.tm-qb-has-badge {
                border-color: #fca5a5;
                box-shadow: inset 0 0 0 1px rgba(239, 68, 68, 0.8);
            }
            .tm-qb-btn.tm-qb-dim {
                opacity: 0.48;
            }
            .tm-qb-btn.tm-qb-pending {
                background: rgba(234, 179, 8, 0.92) !important;
                border-color: #fef08a !important;
                color: #111827 !important;
            }
            .tm-qb-btn.tm-qb-ok {
                border-color: #4ade80 !important;
                box-shadow: 0 0 0 1px #4ade80;
            }
            .tm-qb-btn.tm-qb-warn-flash {
                border-color: #fb923c !important;
                box-shadow: 0 0 0 2px #f97316;
            }
            .tm-qb-btn.tm-qb-err {
                background: rgba(239, 68, 68, 0.96) !important;
                border-color: #fecaca !important;
            }
            #tm-qb-controls {
                position: fixed;
                top: 60px;
                right: 10px;
                display: flex;
                gap: 4px;
                z-index: 500;
                opacity: 0.55;
                transition: opacity 0.1s ease;
                font-family: "Segoe UI", Arial, sans-serif;
                cursor: move;
                user-select: none;
                touch-action: none;
            }
            #tm-qb-controls:hover {
                opacity: 0.98;
            }
            #tm-qb-controls.tm-qb-dragging-controls {
                opacity: 0.95;
            }
            #tm-qb-controls.tm-qb-controls-hidden {
                display: none !important;
            }
            .tm-qb-toggle {
                padding: 3px 7px;
                font-size: 11px;
                font-weight: 700;
                border-radius: 4px;
                border: 1px solid rgba(255, 255, 255, 0.35);
                background: rgba(18, 20, 26, 0.85);
                color: #e2e8f0;
                cursor: pointer;
            }
            .tm-qb-toggle.tm-qb-on {
                background: rgba(22, 163, 74, 0.85);
                border-color: #86efac;
                color: #fff;
            }
            .tm-qb-toggle.tm-qb-sleep {
                background: rgba(14, 116, 144, 0.9);
                border-color: #67e8f9;
                color: #fff;
            }
            .tm-qb-toggle.tm-qb-warn {
                background: rgba(202, 138, 4, 0.88);
                border-color: #fde047;
                color: #fff;
            }
        `;
        document.head.appendChild(style);
    }

    function getPanel() {
        return document.querySelector(PANEL_SELECTOR);
    }

    function isPanelDisplayHidden(panel) {
        if (!panel) return true;
        return (
            panel.style.display === 'none' ||
            getComputedStyle(panel).display === 'none' ||
            panel.style.visibility === 'hidden'
        );
    }

    function findMeasurementSvg() {
        const svgs = document.querySelectorAll('svg');
        let fallback = null;
        for (const svg of svgs) {
            if (!svg.isConnected) continue;
            if (svg.querySelector('path[marker-start], path[marker-end]')) {
                if (isElementVisible(svg)) return svg;
                if (!fallback) fallback = svg;
            } else {
                const desc = svg.querySelector('desc');
                if (desc && /rapha/i.test(desc.textContent || '')) {
                    if (isElementVisible(svg)) return svg;
                    if (!fallback) fallback = svg;
                }
            }
        }
        return fallback;
    }

    function isScrollableOverflow(st) {
        return /(auto|scroll|overlay)/.test(st.overflowY) || /(auto|scroll|overlay)/.test(st.overflowX);
    }

    function isTablePart(el) {
        const t = el.tagName ? el.tagName.toLowerCase() : '';
        return t === 'table' || t === 'thead' || t === 'tbody' || t === 'tfoot' || t === 'tr' || t === 'td' || t === 'th';
    }

    function resolveLayerHost(svg) {
        if (!svg || !svg.isConnected) return document.body;

        let node = svg.parentElement;
        while (node && node !== document.body && node !== document.documentElement) {
            const st = getComputedStyle(node);
            if (!isTablePart(node)) {
                if ((st.overflowX === 'visible' && st.overflowY === 'visible') || isScrollableOverflow(st)) {
                    if (st.position === 'static') {
                        node.dataset.tmQbRel = '1';
                        node.style.position = 'relative';
                    }
                    return node;
                }
            }
            node = node.parentElement;
        }
        return document.body;
    }

    function getHostOrigin(host) {
        if (!host || host === document.body) {
            const bst = getComputedStyle(document.body);
            if (bst.position === 'static') {
                const dr = document.documentElement.getBoundingClientRect();
                return { x: dr.left, y: dr.top };
            }
        }
        const hr = host.getBoundingClientRect();
        return {
            x: hr.left + host.clientLeft - host.scrollLeft,
            y: hr.top + host.clientTop - host.scrollTop,
        };
    }

    function ensureUi(svg) {
        if (!layerEl) {
            layerEl = document.createElement('div');
            layerEl.id = 'tm-qb-layer';
        }
        const desiredHost = resolveLayerHost(svg);
        if (layerHost !== desiredHost || !layerEl.isConnected || layerEl.parentElement !== desiredHost) {
            layerHost = desiredHost;
            desiredHost.appendChild(layerEl);
        }

        if (!controlsEl) {
            controlsEl = document.createElement('div');
            controlsEl.id = 'tm-qb-controls';

            const btnToggleQb = document.createElement('button');
            btnToggleQb.type = 'button';
            btnToggleQb.className = 'tm-qb-toggle';
            btnToggleQb.title = 'Вкл/выкл мини-панели на стрелках';
            btnToggleQb.addEventListener('click', () => {
                enabled = !enabled;
                localStorage.setItem(STORAGE_ENABLED, enabled ? '1' : '0');
                updateControlsUi();
                scheduleSync();
            });

            const btnBrush = document.createElement('button');
            btnBrush.type = 'button';
            btnBrush.className = 'tm-qb-toggle';
            btnBrush.title = 'Поведение при закраске: АВТО / СОН (ручная пауза) / ИГН. Горячая клавиша: Alt+B';
            btnBrush.addEventListener('click', cycleBrushMode);

            const btnToggleWin = document.createElement('button');
            btnToggleWin.type = 'button';
            btnToggleWin.className = 'tm-qb-toggle';
            btnToggleWin.title = 'Показать/скрыть родное всплывающее окно (Alt+M)';
            btnToggleWin.addEventListener('click', toggleNativeWindow);

            controlsEl.appendChild(btnToggleQb);
            controlsEl.appendChild(btnBrush);
            controlsEl.appendChild(btnToggleWin);
            document.body.appendChild(controlsEl);

            restoreControlsPosition();
            attachControlsDrag();
            restoreControlsVisibility();
            updateControlsUi();
        }
    }

    // === Перетаскивание и скрытие панели управления ===

    function restoreControlsPosition() {
        if (!controlsEl) return;
        try {
            const raw = localStorage.getItem(STORAGE_CONTROLS_POS);
            if (!raw) return;
            const pos = JSON.parse(raw);
            if (typeof pos.left === 'number' && typeof pos.top === 'number') {
                const r = controlsEl.getBoundingClientRect();
                const w = r.width || 180;
                const h = r.height || 30;
                const maxLeft = Math.max(0, window.innerWidth - w);
                const maxTop = Math.max(0, window.innerHeight - h);
                const left = Math.max(0, Math.min(maxLeft, pos.left));
                const top = Math.max(0, Math.min(maxTop, pos.top));
                controlsEl.style.left = `${left}px`;
                controlsEl.style.top = `${top}px`;
                controlsEl.style.right = 'auto';
            }
        } catch (_) {}
    }

    function saveControlsPosition() {
        if (!controlsEl) return;
        const r = controlsEl.getBoundingClientRect();
        try {
            localStorage.setItem(STORAGE_CONTROLS_POS, JSON.stringify({
                left: Math.round(r.left),
                top: Math.round(r.top),
            }));
        } catch (_) {}
    }

    function attachControlsDrag() {
        if (!controlsEl || controlsEl.dataset.tmQbDragBound === '1') return;
        controlsEl.dataset.tmQbDragBound = '1';

        let dragging = false;
        let startX = 0;
        let startY = 0;
        let origLeft = 0;
        let origTop = 0;

        const onMove = (e) => {
            if (!dragging) return;
            const cx = e.touches ? e.touches[0].clientX : e.clientX;
            const cy = e.touches ? e.touches[0].clientY : e.clientY;
            const dx = cx - startX;
            const dy = cy - startY;
            let left = origLeft + dx;
            let top = origTop + dy;
            const r = controlsEl.getBoundingClientRect();
            const maxLeft = Math.max(0, window.innerWidth - r.width);
            const maxTop = Math.max(0, window.innerHeight - r.height);
            left = Math.max(0, Math.min(maxLeft, left));
            top = Math.max(0, Math.min(maxTop, top));
            controlsEl.style.left = `${left}px`;
            controlsEl.style.top = `${top}px`;
            controlsEl.style.right = 'auto';
        };

        const onUp = () => {
            if (!dragging) return;
            dragging = false;
            controlsEl.classList.remove('tm-qb-dragging-controls');
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            window.removeEventListener('touchmove', onMove);
            window.removeEventListener('touchend', onUp);
            saveControlsPosition();
        };

        const onDown = (e) => {
            if (e.target && e.target.closest && e.target.closest('button')) return;
            if (e.button !== undefined && e.button !== 0) return;

            dragging = true;
            controlsEl.classList.add('tm-qb-dragging-controls');
            const r = controlsEl.getBoundingClientRect();
            origLeft = r.left;
            origTop = r.top;
            startX = e.touches ? e.touches[0].clientX : e.clientX;
            startY = e.touches ? e.touches[0].clientY : e.clientY;

            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
            window.addEventListener('touchmove', onMove, { passive: true });
            window.addEventListener('touchend', onUp);
            e.preventDefault();
        };

        controlsEl.addEventListener('mousedown', onDown);
        controlsEl.addEventListener('touchstart', onDown, { passive: false });
    }

    function restoreControlsVisibility() {
        if (!controlsEl) return;
        const hidden = localStorage.getItem(STORAGE_CONTROLS_HIDDEN) === '1';
        controlsEl.classList.toggle('tm-qb-controls-hidden', hidden);
    }

    function toggleControlsVisibility() {
        if (!controlsEl) return;
        const isHidden = controlsEl.classList.contains('tm-qb-controls-hidden');
        const nextHidden = !isHidden;
        controlsEl.classList.toggle('tm-qb-controls-hidden', nextHidden);
        localStorage.setItem(STORAGE_CONTROLS_HIDDEN, nextHidden ? '1' : '0');
    }

    function cycleBrushMode() {
        if (brushModePref === 'auto') brushModePref = 'force';
        else if (brushModePref === 'force') brushModePref = 'off';
        else brushModePref = 'auto';
        updatePaintMode();
    }

    function toggleBrushShortcut() {
        brushModePref = brushModePref === 'force' ? 'auto' : 'force';
        updatePaintMode();
    }

    function toggleNativeWindow() {
        suppressNative = !suppressNative;
        localStorage.setItem(STORAGE_SUPPRESS, suppressNative ? '1' : '0');
        applyPanelSuppression();
        updateControlsUi();
        scheduleSync();
    }

    function updateControlsUi() {
        if (!controlsEl) return;
        const [btnQb, btnBrush, btnWin] = controlsEl.querySelectorAll('button');

        btnQb.classList.remove('tm-qb-on', 'tm-qb-sleep');
        if (!enabled) {
            btnQb.textContent = 'QB: ВЫКЛ';
        } else if (paintModeActive) {
            btnQb.textContent = 'QB: СОН';
            btnQb.classList.add('tm-qb-sleep');
        } else {
            btnQb.textContent = 'QB: ВКЛ';
            btnQb.classList.add('tm-qb-on');
        }

        btnBrush.classList.remove('tm-qb-sleep', 'tm-qb-warn');
        if (brushModePref === 'force') {
            btnBrush.textContent = 'Кисть: СОН';
            btnBrush.classList.add('tm-qb-sleep');
        } else if (brushModePref === 'off') {
            btnBrush.textContent = 'Кисть: ИГН';
            btnBrush.classList.add('tm-qb-warn');
        } else {
            btnBrush.textContent = autoPaintDetected ? 'Кисть: АВТО •' : 'Кисть: АВТО';
            if (autoPaintDetected) btnBrush.classList.add('tm-qb-sleep');
        }

        btnWin.textContent = suppressNative ? 'Окно: СКР' : 'Окно: ПОК';
        btnWin.classList.toggle('tm-qb-warn', !suppressNative);
    }

    function applyPanelSuppression() {
        const panel = getPanel();
        if (!panel) return;
        panel.classList.toggle('tm-qb-suppressed', enabled && suppressNative);
    }

    // === Проверки видимости и перекрытий ===

    function isElementVisible(el) {
        if (!el || !el.isConnected) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const st = getComputedStyle(el);
        return st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity) > 0.05;
    }

    function isPanelButtonHiddenBySite(el, panel) {
        if (!el || !el.isConnected) return true;
        let cur = el;
        while (cur && cur !== panel && cur !== document.body) {
            if (cur.hidden) return true;
            if (cur.style && cur.style.display === 'none') return true;
            if (cur.style && cur.style.visibility === 'hidden') return true;
            const st = getComputedStyle(cur);
            if (st.display === 'none') return true;
            cur = cur.parentElement;
        }
        return false;
    }

    function isSvgNodeVisible(el) {
        if (!el || !el.isConnected) return false;
        const attrDisp = el.getAttribute('display');
        if (attrDisp && attrDisp.trim().toLowerCase() === 'none') return false;
        if (el.style && el.style.display === 'none') return false;
        const attrVis = el.getAttribute('visibility');
        if (attrVis && attrVis.trim().toLowerCase() === 'hidden') return false;
        if (el.style && el.style.visibility === 'hidden') return false;
        const attrOp = el.getAttribute('opacity');
        if (attrOp !== null && parseFloat(attrOp) <= 0.01) return false;
        if (el.style && el.style.opacity !== '' && parseFloat(el.style.opacity) <= 0.01) return false;
        const stOp = el.getAttribute('stroke-opacity');
        if (stOp !== null && parseFloat(stOp) <= 0.01) return false;
        try {
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) return false;
        } catch (_) {}
        return true;
    }

    function isInsideOwnUi(el) {
        if (!el) return false;
        return !!(el.closest && (el.closest('#tm-qb-layer') || el.closest('#tm-qb-controls')));
    }

    function isArrowOccluded(screenX, screenY) {
        if (!currentSvg || !currentSvg.isConnected) return true;
        if (screenX < 0 || screenX > window.innerWidth || screenY < 0 || screenY > window.innerHeight) {
            return false;
        }
        const stack = document.elementsFromPoint(screenX, screenY);
        for (const el of stack) {
            if (isInsideOwnUi(el)) continue;
            if (el === document.documentElement || el === document.body) continue;
            if (el === currentSvg || currentSvg.contains(el)) return false;
            if (el.tagName && el.tagName.toLowerCase() === 'canvas') return false;
            return true;
        }
        return false;
    }

    // === Детектор режима закраски ===

    function getElementSignature(el) {
        if (!el) return '';
        const parts = [
            el.id || '',
            typeof el.className === 'string' ? el.className : (el.className?.baseVal || ''),
            el.getAttribute('title') || '',
            el.getAttribute('data-original-title') || '',
            el.getAttribute('aria-label') || '',
            el.getAttribute('data-tool') || '',
            el.getAttribute('data-action') || '',
            el.getAttribute('data-mode') || '',
            el.getAttribute('name') || '',
            el.tagName === 'INPUT' ? (el.value || '') : '',
        ];
        const img = el.querySelector && el.querySelector('img');
        if (img) parts.push(img.getAttribute('src') || '', img.getAttribute('alt') || '');
        const icon = el.querySelector && el.querySelector('i, span[class*="icon"], span[class*="glyphicon"]');
        if (icon && typeof icon.className === 'string') parts.push(icon.className);
        return parts.join(' ').toLowerCase();
    }

    function isActiveControl(el) {
        if (!el) return false;
        const cl = el.classList;
        if (
            cl.contains('active') || cl.contains('selected') || cl.contains('checked') ||
            cl.contains('pressed') || cl.contains('is-active') || cl.contains('tool-active') ||
            cl.contains('btn-primary') || cl.contains('btn-info') || cl.contains('btn-success')
        ) {
            return true;
        }
        if (el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-checked') === 'true') return true;
        if (el.tagName === 'INPUT' && el.checked) return true;
        return false;
    }

    function findMeasureButtonsAndToolbar() {
        if (
            toolbarEl && toolbarEl.isConnected &&
            ((measureRefs.cm && measureRefs.cm.isConnected) ||
             (measureRefs.inBtn && measureRefs.inBtn.isConnected) ||
             (measureRefs.rm && measureRefs.rm.isConnected))
        ) {
            return true;
        }

        const candidates = document.querySelectorAll('button, a, label, span, div[role="button"]');
        let cm = null;
        let inBtn = null;
        let rm = null;

        for (const el of candidates) {
            if (isInsideOwnUi(el) || el.closest(PANEL_SELECTOR) || el.closest('svg')) continue;
            if (el.children.length > 1) continue;
            const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
            if (!txt || txt.length > 28) continue;
            if (!cm && /^cm$/i.test(txt)) cm = el;
            else if (!inBtn && /^in$/i.test(txt)) inBtn = el;
            else if (!rm && /^remove\s+measur/i.test(txt)) rm = el;
            if (cm && inBtn && rm) break;
        }

        if (!cm && !inBtn && !rm) return false;

        measureRefs = { cm, inBtn, rm };

        let node = cm || inBtn || rm;
        let bestRoot = node.parentElement;
        while (node && node !== document.body && node !== document.documentElement) {
            const r = node.getBoundingClientRect();
            const hasPair = (!cm || node.contains(cm)) && (!inBtn || node.contains(inBtn));
            const heightOk = r.height === 0 || r.height <= 180;
            const ctrlCount = node.querySelectorAll('button, a, input, [role="button"]').length;
            if (hasPair && heightOk && ctrlCount >= 3) {
                bestRoot = node;
                if (r.width >= 260 || ctrlCount >= 6) break;
            }
            if (r.height > 200) break;
            node = node.parentElement;
        }

        if (bestRoot && bestRoot !== toolbarEl) {
            attachToolbarObserver(bestRoot);
        }
        return true;
    }

    function attachToolbarObserver(el) {
        if (toolbarObserver) {
            toolbarObserver.disconnect();
            toolbarObserver = null;
        }
        toolbarEl = el;
        if (!el) return;
        toolbarObserver = new MutationObserver(() => schedulePaintCheck(20));
        toolbarObserver.observe(el, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class', 'style', 'aria-pressed', 'aria-checked', 'disabled'],
        });
    }

    function isCanvasCoveringSvg(svg) {
        const sr = svg.getBoundingClientRect();
        if (sr.width < 40 || sr.height < 40) return false;
        const svgArea = sr.width * sr.height;

        const pts = [
            [sr.left + sr.width * 0.22, sr.top + sr.height * 0.22],
            [sr.left + sr.width * 0.78, sr.top + sr.height * 0.22],
            [sr.left + sr.width * 0.5,  sr.top + sr.height * 0.78],
        ];

        for (const [x, y] of pts) {
            if (x < 0 || x >= window.innerWidth || y < 0 || y >= window.innerHeight) continue;
            const stack = document.elementsFromPoint(x, y);
            for (const el of stack) {
                if (isInsideOwnUi(el) || (el.closest && el.closest(PANEL_SELECTOR))) continue;
                if (el === svg || svg.contains(el)) break;
                if (el.tagName && el.tagName.toLowerCase() === 'canvas') {
                    const st = getComputedStyle(el);
                    if (st.pointerEvents === 'none' || st.display === 'none' || st.visibility === 'hidden') continue;
                    const cr = el.getBoundingClientRect();
                    const ix = Math.max(0, Math.min(sr.right, cr.right) - Math.max(sr.left, cr.left));
                    const iy = Math.max(0, Math.min(sr.bottom, cr.bottom) - Math.max(sr.top, cr.top));
                    if (ix * iy >= svgArea * 0.6) return true;
                }
                break;
            }
        }
        return false;
    }

    function getToolScanRoot() {
        if (toolbarEl && toolbarEl.isConnected) return toolbarEl;
        if (!currentSvg) return null;
        let node = currentSvg.parentElement;
        let best = node;
        const sr = currentSvg.getBoundingClientRect();
        for (let i = 0; i < 4 && node && node !== document.body; i++) {
            const r = node.getBoundingClientRect();
            if (r.height > sr.height + 240) break;
            best = node;
            node = node.parentElement;
        }
        return best;
    }

    function hasActiveBrushControls() {
        const root = getToolScanRoot();
        if (!root) return false;

        const controls = root.querySelectorAll('button, a, label, input, [role="button"], div[title], span[title]');
        for (const el of controls) {
            if (isInsideOwnUi(el) || el.closest(PANEL_SELECTOR) || el.closest('svg')) continue;
            if (!isElementVisible(el)) continue;
            const sig = getElementSignature(el);
            if (!sig || BRUSH_EXCLUDE_RE.test(sig)) continue;
            if (BRUSH_PANEL_VISIBLE_RE.test(sig)) return true;
            if (BRUSH_ACTIVE_RE.test(sig) && isActiveControl(el)) return true;
        }
        return false;
    }

    function detectPaintMode() {
        if (!currentSvg || !currentSvg.isConnected) return false;
        if (getComputedStyle(currentSvg).pointerEvents === 'none') return true;
        if (isCanvasCoveringSvg(currentSvg)) return true;

        const foundMeasure = findMeasureButtonsAndToolbar();
        if (foundMeasure) {
            const anyVisible = isElementVisible(measureRefs.cm) || isElementVisible(measureRefs.inBtn) || isElementVisible(measureRefs.rm);
            if (anyVisible) toolbarSawMeasureBtns = true;
            else if (toolbarSawMeasureBtns && isElementVisible(currentSvg)) return true;
        } else if (toolbarSawMeasureBtns && isElementVisible(currentSvg)) {
            return true;
        }

        if (hasActiveBrushControls()) return true;
        return false;
    }

    function updatePaintMode() {
        const detected = detectPaintMode();
        autoPaintDetected = detected;

        let nextActive = false;
        if (brushModePref === 'force') nextActive = true;
        else if (brushModePref === 'off') nextActive = false;
        else nextActive = detected;

        const changed = nextActive !== paintModeActive;
        paintModeActive = nextActive;

        if (layerEl) {
            layerEl.classList.toggle('tm-qb-paint-mode', paintModeActive);
            if (paintModeActive) {
                layerEl.classList.remove('tm-qb-dragging');
                isDragging = false;
                cancelPreHover();
                for (const entry of barMap.values()) entry.el.classList.remove('tm-qb-visible');
            }
        }
        updateControlsUi();
        if (changed && !paintModeActive) scheduleSync();
    }

    function schedulePaintCheck(delayMs = 0) {
        const id = setTimeout(() => {
            paintTimers = paintTimers.filter((t) => t !== id);
            updatePaintMode();
        }, delayMs);
        paintTimers.push(id);
    }

    // === Работа с SVG и стрелками ===

    function svgToScreen(svg, x, y) {
        try {
            const ctm = svg.getScreenCTM();
            if (ctm) {
                const pt = svg.createSVGPoint();
                pt.x = x;
                pt.y = y;
                const res = pt.matrixTransform(ctm);
                return { x: res.x, y: res.y };
            }
        } catch (_) {}
        const r = svg.getBoundingClientRect();
        return { x: r.left + x, y: r.top + y };
    }

    // === W↓ ===
    // Нижняя граница самого крупного <image> внутри SVG — в экранных координатах.
    function getRingImageBottomScreen() {
        if (!currentSvg || !currentSvg.isConnected) return null;
        const images = currentSvg.querySelectorAll('image');
        if (!images.length) return null;

        let best = null;
        let bestArea = 0;
        for (const img of images) {
            const r = img.getBoundingClientRect();
            const area = r.width * r.height;
            if (area > bestArea) {
                bestArea = area;
                best = r;
            }
        }
        if (!best || best.width < 10 || best.height < 10) return null;
        return { bottom: best.bottom, top: best.top, left: best.left, right: best.right };
    }

    function getArrowScreenPoint(arrow) {
        if (!currentSvg) return { x: arrow.labelX, y: arrow.labelY };
        return svgToScreen(currentSvg, arrow.labelX, arrow.labelY);
    }

    function parseLineCoords(d) {
        if (!d || /Z\s*$/i.test(d.trim())) return null;
        const nums = d.match(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi);
        if (!nums || nums.length < 4) return null;
        const x1 = parseFloat(nums[0]);
        const y1 = parseFloat(nums[1]);
        const x2 = parseFloat(nums[nums.length - 2]);
        const y2 = parseFloat(nums[nums.length - 1]);
        if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
        if (Math.hypot(x2 - x1, y2 - y1) < 8) return null;
        return { x1, y1, x2, y2 };
    }

    function sameSegment(a, b, tol = 3.5) {
        const direct =
            Math.abs(a.x1 - b.x1) <= tol && Math.abs(a.y1 - b.y1) <= tol &&
            Math.abs(a.x2 - b.x2) <= tol && Math.abs(a.y2 - b.y2) <= tol;
        const rev =
            Math.abs(a.x1 - b.x2) <= tol && Math.abs(a.y1 - b.y2) <= tol &&
            Math.abs(a.x2 - b.x1) <= tol && Math.abs(a.y2 - b.y1) <= tol;
        return direct || rev;
    }

    function distPointToSegment(px, py, x1, y1, x2, y2) {
        const dx = x2 - x1;
        const dy = y2 - y1;
        const lenSq = dx * dx + dy * dy;
        if (lenSq === 0) return Math.hypot(px - x1, py - y1);
        let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
        t = Math.max(0, Math.min(1, t));
        return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    }

    function parseLabelText(raw) {
        const clean = (raw || '').replace(/\s+/g, ' ').trim();
        const m = clean.match(/^([^:]+):\s*(.*)$/);
        const head = (m ? m[1] : clean).toLowerCase().trim();
        const value = m ? m[2].trim() : '';
        let typeKey = null;
        if (head.includes('ar position') || head === 'ar') typeKey = 'AR';
        else if (head.includes('fixed size') || head === 'fixed') typeKey = 'FS';
        else if (head.includes('custom size') || head === 'size' || head === 'custom') typeKey = 'CS';
        else if (head.includes('position')) typeKey = 'P';
        else if (head.includes('width')) typeKey = 'W';
        else if (head.includes('height')) typeKey = 'H';
        else if (head.includes('depth')) typeKey = 'D';
        return { typeKey, value, raw: clean };
    }

    function makeBaseArrowKey(a) {
        let p1 = [a.x1, a.y1];
        let p2 = [a.x2, a.y2];
        if (p1[0] > p2[0] || (Math.abs(p1[0] - p2[0]) < 1 && p1[1] > p2[1])) {
            [p1, p2] = [p2, p1];
        }
        const q = (n) => Math.round(n / 2);
        return `${q(p1[0])}_${q(p1[1])}_${q(p2[0])}_${q(p2[1])}`;
    }

    function hasValidMarker(path) {
        const ms = (path.getAttribute('marker-start') || '').trim().toLowerCase();
        const me = (path.getAttribute('marker-end') || '').trim().toLowerCase();
        return (ms && ms !== 'none') || (me && me !== 'none');
    }

    function extractArrows(svg) {
        const rawPaths = Array.from(svg.querySelectorAll('path[marker-start], path[marker-end]'));
        lastRawPathCount = rawPaths.length;
        const arrows = [];

        for (const path of rawPaths) {
            if (path.closest('[data-guide="true"]')) continue;
            if (!hasValidMarker(path)) continue;
            if (!isSvgNodeVisible(path)) continue;
            const coords = parseLineCoords(path.getAttribute('d'));
            if (!coords) continue;

            const next = path.nextElementSibling;
            const isHitbox =
                next &&
                next.tagName.toLowerCase() === 'path' &&
                (next.getAttribute('opacity') === '0' || parseFloat(next.style.opacity) === 0);
            const hitbox = isHitbox ? next : null;

            const existing = arrows.find((a) => sameSegment(a, coords, 3.5));
            if (existing) {
                existing.paths.push(path);
                if (hitbox) existing.hitboxes.push(hitbox);
                existing.topPath = path;
                existing.topHitbox = hitbox || existing.topHitbox;
            } else {
                const isHorizontal = Math.abs(coords.x2 - coords.x1) >= Math.abs(coords.y2 - coords.y1);
                arrows.push({
                    ...coords,
                    midX: (coords.x1 + coords.x2) / 2,
                    midY: (coords.y1 + coords.y2) / 2,
                    isHorizontal,
                    paths: [path],
                    hitboxes: hitbox ? [hitbox] : [],
                    basePath: path,
                    baseHitbox: hitbox,
                    topPath: path,
                    topHitbox: hitbox,
                    labelRect: null,
                    labelText: null,
                    labelX: (coords.x1 + coords.x2) / 2,
                    labelY: (coords.y1 + coords.y2) / 2,
                    typeKey: null,
                    valueText: '',
                    hasSlBadge: false,
                    key: makeBaseArrowKey(coords),
                });
            }
        }

        const usedKeys = new Map();
        for (const a of arrows) {
            const count = usedKeys.get(a.key) || 0;
            usedKeys.set(a.key, count + 1);
            if (count > 0) a.key = `${a.key}_${count}`;
        }

        const rects = [];
        for (const rect of svg.querySelectorAll('rect')) {
            if (rect.hasAttribute('data-crop-box') || rect.closest('[data-guide="true"]')) continue;
            if (!isSvgNodeVisible(rect)) continue;
            const fill = (rect.getAttribute('fill') || '').trim().toLowerCase();
            if (fill === 'none' || fill === 'transparent') continue;
            const w = parseFloat(rect.getAttribute('width'));
            const h = parseFloat(rect.getAttribute('height'));
            const x = parseFloat(rect.getAttribute('x'));
            const y = parseFloat(rect.getAttribute('y'));
            if (![x, y, w, h].every(Number.isFinite)) continue;
            if (w < 18 || w > 180 || h < 12 || h > 60) continue;
            const cx = x + w / 2;
            const cy = y + h / 2;
            const dup = rects.find((r) => Math.abs(r.cx - cx) < 2 && Math.abs(r.cy - cy) < 2);
            if (dup) dup.el = rect;
            else rects.push({ el: rect, x, y, w, h, cx, cy });
        }

        const labels = [];
        const slBadges = [];
        for (const text of svg.querySelectorAll('text')) {
            if (text.closest('[data-guide="true"]')) continue;
            if (!isSvgNodeVisible(text)) continue;
            const raw = (text.textContent || '').replace(/\s+/g, ' ').trim();
            if (!raw) continue;
            const tx = parseFloat(text.getAttribute('x'));
            const ty = parseFloat(text.getAttribute('y'));
            if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue;

            if (/^SL$/i.test(raw)) {
                slBadges.push({ x: tx, y: ty });
                continue;
            }

            const dup = labels.find((l) => Math.abs(l.x - tx) < 2 && Math.abs(l.y - ty) < 2);
            if (dup) {
                dup.el = text;
                dup.info = parseLabelText(raw);
            } else {
                labels.push({ el: text, x: tx, y: ty, rect: null, info: parseLabelText(raw) });
            }
        }

        for (const lbl of labels) {
            let bestRect = null;
            let bestDist = Infinity;
            for (const r of rects) {
                const inside =
                    lbl.x >= r.x - 10 && lbl.x <= r.x + r.w + 10 &&
                    lbl.y >= r.y - 10 && lbl.y <= r.y + r.h + 10;
                const d = Math.hypot(lbl.x - r.cx, lbl.y - r.cy);
                if (inside && d < bestDist) {
                    bestDist = d;
                    bestRect = r;
                }
            }
            lbl.rect = bestRect;
        }

        const usedLabels = new Set();
        for (const arrow of arrows) {
            let bestLbl = null;
            let bestScore = Infinity;
            for (const lbl of labels) {
                if (usedLabels.has(lbl)) continue;
                const dSeg = distPointToSegment(lbl.x, lbl.y, arrow.x1, arrow.y1, arrow.x2, arrow.y2);
                const dMid = Math.hypot(lbl.x - arrow.midX, lbl.y - arrow.midY);
                if (dSeg > 28 && dMid > 45) continue;
                const score = dSeg * 3 + dMid;
                if (score < bestScore) {
                    bestScore = score;
                    bestLbl = lbl;
                }
            }
            if (bestLbl) {
                usedLabels.add(bestLbl);
                arrow.labelText = bestLbl.el;
                arrow.labelRect = bestLbl.rect ? bestLbl.rect.el : null;
                arrow.labelX = bestLbl.rect ? bestLbl.rect.cx : bestLbl.x;
                arrow.labelY = bestLbl.rect ? bestLbl.rect.cy : bestLbl.y;
                arrow.typeKey = bestLbl.info.typeKey;
                arrow.valueText = bestLbl.info.value;
            }

            for (const b of slBadges) {
                const dLbl = Math.hypot(b.x - arrow.labelX, b.y - arrow.labelY);
                const dSeg = distPointToSegment(b.x, b.y, arrow.x1, arrow.y1, arrow.x2, arrow.y2);
                if (dLbl < 42 || dSeg < 18) {
                    arrow.hasSlBadge = true;
                    break;
                }
            }
        }

        return arrows;
    }

    function snapshotSvgArrows(svg) {
        if (!svg || !svg.isConnected) {
            return { rawPaths: 0, labelCount: 0, labels: [], overlapDiffCount: 0 };
        }
        const rawPaths = Array.from(svg.querySelectorAll('path[marker-start], path[marker-end]'))
            .filter((p) => !p.closest('[data-guide="true"]') && hasValidMarker(p) && isSvgNodeVisible(p)).length;

        const texts = [];
        for (const t of svg.querySelectorAll('text')) {
            if (t.closest('[data-guide="true"]')) continue;
            if (!isSvgNodeVisible(t)) continue;
            const raw = (t.textContent || '').replace(/\s+/g, ' ').trim();
            if (!raw || /^SL$/i.test(raw)) continue;
            const x = parseFloat(t.getAttribute('x'));
            const y = parseFloat(t.getAttribute('y'));
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            texts.push({ raw, x, y });
        }

        let overlapDiffCount = 0;
        for (let i = 0; i < texts.length; i++) {
            for (let j = i + 1; j < texts.length; j++) {
                if (
                    Math.hypot(texts[i].x - texts[j].x, texts[i].y - texts[j].y) <= 8 &&
                    texts[i].raw !== texts[j].raw
                ) {
                    overlapDiffCount++;
                }
            }
        }

        return {
            rawPaths,
            labelCount: texts.length,
            labels: texts.map((t) => t.raw),
            overlapDiffCount,
        };
    }

    // === Работа с .measurementsPanel ===

    function findPanelButton(panel, key) {
        switch (key) {
            case 'W':   return panel.querySelector('a[data-val="0"]');
            case 'H':   return panel.querySelector('a[data-val="1"]');
            case 'D':   return panel.querySelector('a[data-val="2"]');
            case 'FS':  return panel.querySelector('#fixedSizeButton, a[data-val="4"]');
            case 'CS':  return panel.querySelector('#customSizeBtn') || matchButtonByText(panel, /custom\s*size/i);
            case 'P':   return panel.querySelector('#PositionBtn, a[data-val="5"]');
            case 'AR':  return panel.querySelector('#ArPositionBtn, a[data-val="6"]');
            case 'SM':  return panel.querySelector('#isScalingMeasure') || findScalingCheckbox(panel);
            case 'RM':  return matchButtonByText(panel, /^\s*remove\s*$/i);
            case 'DUP': return matchButtonByText(panel, /duplicate/i);
            case 'SL':  return matchButtonByText(panel, /scale\s*line/i);
            default:    return null;
        }
    }

    function findScalingCheckbox(panel) {
        const boxes = panel.querySelectorAll('input[type="checkbox"]');
        for (const box of boxes) {
            const lbl = box.closest('label') || (box.parentElement ? box.parentElement : null);
            if (lbl && /scaling/i.test(lbl.textContent || '')) return box;
        }
        return boxes[0] || null;
    }

    function matchButtonByText(panel, regex) {
        const items = panel.querySelectorAll('a, button, input[type="button"], input[type="submit"], [role="button"]');
        for (const el of items) {
            const txt = (el.tagName === 'INPUT' ? el.value : el.textContent || '').trim();
            if (regex.test(txt)) return el;
        }
        return null;
    }

    function readSmInfo(panel) {
        const sm = findPanelButton(panel, 'SM');
        if (!sm) return { el: null, checked: false, usable: false, reason: 'missing' };
        const disabled = !!sm.disabled || sm.getAttribute('disabled') !== null || sm.classList.contains('disabled');
        const visible = !isPanelButtonHiddenBySite(sm, panel);
        return {
            el: sm,
            checked: !!sm.checked,
            usable: !disabled && visible,
            reason: disabled ? 'disabled' : (!visible ? 'hidden' : 'ok'),
        };
    }

    function readPanelSnapshot(panel) {
        const smInfo = readSmInfo(panel);
        const slBtn = findPanelButton(panel, 'SL');
        const csBtn = findPanelButton(panel, 'CS');
        const slDisabled = slBtn
            ? (slBtn.disabled || slBtn.classList.contains('disabled') || slBtn.getAttribute('disabled') !== null)
            : false;
        const csHidden = !csBtn || isPanelButtonHiddenBySite(csBtn, panel);
        return {
            isScaling: smInfo.checked,
            slDisabled,
            csHidden,
        };
    }

    function readPanelTypeAndValue(panel) {
        let typeKey = null;
        const pairs = [
            ['W', 'a[data-val="0"]'],
            ['H', 'a[data-val="1"]'],
            ['D', 'a[data-val="2"]'],
            ['FS', '#fixedSizeButton, a[data-val="4"]'],
            ['CS', '#customSizeBtn'],
            ['P', '#PositionBtn, a[data-val="5"]'],
            ['AR', '#ArPositionBtn, a[data-val="6"]'],
        ];
        for (const [k, sel] of pairs) {
            const el = panel.querySelector(sel);
            if (el && el.classList.contains('active')) {
                typeKey = k;
                break;
            }
        }
        const inp = panel.querySelector('input[type="text"], input[type="number"], input:not([type="checkbox"]):not([type="hidden"]):not([type="button"]):not([type="submit"])');
        const val = inp ? parseFloat(String(inp.value || '').replace(',', '.')) : NaN;
        return { typeKey, val };
    }

    function cloneRect(r) {
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    }

    function getPanelInfo(panel) {
        if (!panel) return { hidden: true, rect: { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }, typeKey: null, val: NaN, smChecked: false, sig: 'missing' };
        const hidden = isPanelDisplayHidden(panel);
        const rect = cloneRect(panel.getBoundingClientRect());
        const pv = readPanelTypeAndValue(panel);
        const sm = readSmInfo(panel);
        return {
            hidden,
            rect,
            typeKey: pv.typeKey,
            val: pv.val,
            smChecked: sm.checked,
            sig: `${hidden ? 'H' : 'V'}|${rect.left.toFixed(1)},${rect.top.toFixed(1)}|${pv.typeKey || ''}|${Number.isFinite(pv.val) ? pv.val : ''}|${sm.checked ? 1 : 0}`,
        };
    }

    function rectMoved(a, b, tol = 1.5) {
        if (!a || !b) return false;
        if (a.width <= 0 && b.width > 0) return true;
        return Math.abs(a.left - b.left) > tol || Math.abs(a.top - b.top) > tol;
    }

    function isPanelNearArrowLoose(rect, arrowPt) {
        if (!rect || rect.width <= 0 || rect.height <= 0) return false;
        const cx = (rect.left + rect.right) / 2;
        const cy = (rect.top + rect.bottom) / 2;
        const maxDx = Math.max(rect.width, 320) + 120;
        const maxDy = Math.max(rect.height, 360) + 120;
        return Math.abs(cx - arrowPt.x) <= maxDx && Math.abs(cy - arrowPt.y) <= maxDy;
    }

    function findClosestArrowByLearnedOffset(rect) {
        if (!hasLearnedOffset || !rect || rect.width <= 0) return null;
        let best = null;
        let bestDist = Infinity;
        for (const a of latestArrows) {
            const pt = getArrowScreenPoint(a);
            const d = Math.hypot(rect.left - (pt.x + learnedScreenOffsetX), rect.top - (pt.y + learnedScreenOffsetY));
            if (d < bestDist) {
                bestDist = d;
                best = a;
            }
        }
        return bestDist <= 65 ? best : null;
    }

    function learnOffsetFromPanel(panel, arrow) {
        if (!panel || !arrow || !currentSvg) return;
        const info = getPanelInfo(panel);
        if (info.hidden || info.rect.width <= 0 || info.rect.height <= 0) return;
        const pt = getArrowScreenPoint(arrow);
        if (!isPanelNearArrowLoose(info.rect, pt)) return;
        learnedScreenOffsetX = info.rect.left - pt.x;
        learnedScreenOffsetY = info.rect.top - pt.y;
        hasLearnedOffset = true;
        lastVerifiedRect = info.rect;
    }

    function isPanelConfirmedOnArrow(panel, arrow) {
        if (!panel || !arrow) return false;
        const info = getPanelInfo(panel);
        if (info.hidden || info.rect.width <= 0) return false;

        if (activeArrowByPanel === arrow.key && lastVerifiedRect && !rectMoved(info.rect, lastVerifiedRect, 2.5)) {
            return true;
        }

        if (hasLearnedOffset) {
            const pt = getArrowScreenPoint(arrow);
            const dx = Math.abs(info.rect.left - (pt.x + learnedScreenOffsetX));
            const dy = Math.abs(info.rect.top - (pt.y + learnedScreenOffsetY));
            if (dx <= 26 && dy <= 26) {
                const closest = findClosestArrowByLearnedOffset(info.rect);
                if (!closest || closest.key === arrow.key) {
                    const arrowNum = parseFloat(String(arrow.valueText || '').replace(',', '.'));
                    if (arrow.typeKey && info.typeKey && info.typeKey !== arrow.typeKey) return false;
                    if (Number.isFinite(arrowNum) && Number.isFinite(info.val) && Math.abs(arrowNum - info.val) > 0.05) return false;
                    return true;
                }
            }
        }

        return false;
    }

    function didPanelRespondToArrow(prevInfo, curInfo, arrow) {
        if (!curInfo || curInfo.hidden || curInfo.rect.width <= 0) return null;
        const pt = getArrowScreenPoint(arrow);
        if (!isPanelNearArrowLoose(curInfo.rect, pt)) return null;

        const opened = prevInfo.hidden && !curInfo.hidden;
        const moved = rectMoved(prevInfo.rect, curInfo.rect, 1.5);
        const contentChanged =
            prevInfo.typeKey !== curInfo.typeKey ||
            (Number.isFinite(prevInfo.val) !== Number.isFinite(curInfo.val)) ||
            (Number.isFinite(prevInfo.val) && Number.isFinite(curInfo.val) && Math.abs(prevInfo.val - curInfo.val) > 0.001) ||
            prevInfo.smChecked !== curInfo.smChecked;

        if (opened) return 'opened';
        if (moved) return 'moved';
        if (contentChanged) return 'contentChanged';
        return null;
    }

    // === События мыши / указателя ===

    function fireMouseEvent(el, type, clientX, clientY, bubbles = true, relatedTarget = null) {
        if (!el || !el.isConnected) return;
        try {
            el.dispatchEvent(new MouseEvent(type, {
                bubbles,
                cancelable: true,
                view: window,
                clientX,
                clientY,
                button: 0,
                buttons: 0,
                relatedTarget,
            }));
        } catch (_) {}
    }

    function firePointerEvent(el, type, clientX, clientY, bubbles = true, relatedTarget = null) {
        if (!el || !el.isConnected || typeof PointerEvent !== 'function') return;
        try {
            el.dispatchEvent(new PointerEvent(type, {
                bubbles,
                cancelable: true,
                view: window,
                clientX,
                clientY,
                button: 0,
                buttons: 0,
                pointerId: 1,
                pointerType: 'mouse',
                isPrimary: true,
                relatedTarget,
            }));
        } catch (_) {}
    }

    function fireLeaveEl(el, nextTarget = null) {
        if (!el || !el.isConnected) return;
        try {
            const r = el.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            const rel = nextTarget && nextTarget.isConnected ? nextTarget : document.body;
            firePointerEvent(el, 'pointerout', cx, cy, true, rel);
            firePointerEvent(el, 'pointerleave', cx, cy, false, rel);
            fireMouseEvent(el, 'mouseout', cx, cy, true, rel);
            fireMouseEvent(el, 'mouseleave', cx, cy, false, rel);
        } catch (_) {}
    }

    function clearCurrentHover(nextTarget = null) {
        if (currentlyHoveredEl) {
            const prev = currentlyHoveredEl;
            currentlyHoveredEl = null;
            fireLeaveEl(prev, nextTarget);
        }
    }

    function fireHoverCandidate(cand, svg) {
        const el = cand.el;
        if (!el || !el.isConnected) return;
        const pt = svgToScreen(svg, cand.x, cand.y);
        if (cand.usePointer) {
            firePointerEvent(el, 'pointerover', pt.x, pt.y, true, document.body);
            firePointerEvent(el, 'pointerenter', pt.x, pt.y, false, document.body);
            if (cand.useMove) firePointerEvent(el, 'pointermove', pt.x, pt.y, true, null);
        }
        fireMouseEvent(el, 'mouseover', pt.x, pt.y, true, document.body);
        fireMouseEvent(el, 'mouseenter', pt.x, pt.y, false, document.body);
        if (cand.useMove) {
            fireMouseEvent(el, 'mousemove', pt.x, pt.y, true, null);
        }
        currentlyHoveredEl = el;
    }

    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function flashBtn(btn, cls, ms = 320) {
        if (!btn) return;
        btn.classList.remove('tm-qb-pending', 'tm-qb-ok', 'tm-qb-err', 'tm-qb-warn-flash');
        btn.classList.add(cls);
        setTimeout(() => btn.classList.remove(cls), ms);
    }

    function findArrowByElement(target) {
        if (!target) return null;
        for (const arrow of latestArrows) {
            if (
                arrow.hitboxes.includes(target) ||
                arrow.paths.includes(target) ||
                arrow.labelRect === target ||
                arrow.labelText === target ||
                (arrow.labelText && arrow.labelText.contains(target))
            ) {
                return arrow;
            }
        }
        return null;
    }

    function getHoverKindForElement(arrow, el) {
        if (!arrow || !el) return null;
        if (el === arrow.baseHitbox) return 'baseHitbox';
        if (el === arrow.topHitbox) return 'topHitbox';
        if (el === arrow.basePath) return 'basePath';
        if (el === arrow.topPath) return 'topPath';
        if (el === arrow.labelRect) return 'labelRect';
        if (el === arrow.labelText || (arrow.labelText && arrow.labelText.contains(el))) return 'labelText';
        return null;
    }

    function safeClickTarget(panel, target) {
        if (tempDisplayTimer) {
            clearTimeout(tempDisplayTimer);
            tempDisplayTimer = null;
        }
        const prevDisplay = panel.style.display;
        const needTempDisplay = suppressNative && prevDisplay === 'none';
        if (needTempDisplay) panel.style.display = 'block';
        try {
            target.click();
        } finally {
            if (needTempDisplay) {
                tempDisplayTimer = setTimeout(() => {
                    tempDisplayTimer = null;
                    if (panel.isConnected && panel.style.display === 'block') {
                        panel.style.display = prevDisplay;
                    }
                }, 25);
            }
        }
    }

    function buildHoverCandidates(arrow) {
        const list = [];
        const pushUnique = (el, x, y, name, useMove = false, usePointer = false) => {
            if (!el || !el.isConnected) return;
            if (list.some((c) => c.el === el && c.useMove === useMove && c.usePointer === usePointer)) return;
            list.push({ el, x, y, name, useMove, usePointer });
        };

        pushUnique(arrow.baseHitbox, arrow.midX, arrow.midY, 'baseHitbox', false, false);
        pushUnique(arrow.topHitbox,  arrow.midX, arrow.midY, 'topHitbox',  false, false);
        pushUnique(arrow.basePath,   arrow.midX, arrow.midY, 'basePath',   false, false);
        pushUnique(arrow.topPath,    arrow.midX, arrow.midY, 'topPath',    false, false);
        pushUnique(arrow.labelRect,  arrow.labelX, arrow.labelY, 'labelRect', false, false);
        pushUnique(arrow.labelText,  arrow.labelX, arrow.labelY, 'labelText', false, false);

        pushUnique(arrow.baseHitbox, arrow.midX, arrow.midY, 'baseHitbox+move', true, false);
        pushUnique(arrow.topHitbox,  arrow.midX, arrow.midY, 'topHitbox+move+ptr', true, true);
        pushUnique(arrow.basePath,   arrow.midX, arrow.midY, 'basePath+move+ptr', true, true);
        pushUnique(arrow.labelRect,  arrow.labelX, arrow.labelY, 'labelRect+move+ptr', true, true);

        const prio = preferredHoverKind || lastRealHoverKind;
        if (prio) {
            const idx = list.findIndex((c) => c.name === prio);
            if (idx > 0) {
                const [winner] = list.splice(idx, 1);
                list.unshift(winner);
            }
        }
        return list;
    }

    function waitForPanelResponse(panel, arrow, prevInfo, timeoutMs, isPreHover) {
        return new Promise((resolve) => {
            let finished = false;
            let obs = null;
            let pollId = null;
            let timeoutId = null;

            const finish = (val) => {
                if (finished) return;
                finished = true;
                if (obs) obs.disconnect();
                if (pollId) clearInterval(pollId);
                if (timeoutId) clearTimeout(timeoutId);
                resolve(val);
            };

            const check = () => {
                if (finished) return;
                if (paintModeActive || !currentSvg || !currentSvg.isConnected || (isPreHover && preHoverAbort)) {
                    finish({ status: 'abort' });
                    return;
                }
                const curInfo = getPanelInfo(panel);
                const reason = didPanelRespondToArrow(prevInfo, curInfo, arrow);
                if (reason) {
                    finish({ status: 'match', reason });
                }
            };

            obs = new MutationObserver(check);
            obs.observe(panel, {
                attributes: true,
                attributeFilter: ['style', 'class'],
                childList: true,
                subtree: true,
            });
            pollId = setInterval(check, 8);
            timeoutId = setTimeout(() => finish({ status: 'timeout' }), timeoutMs);
        });
    }

    function logSwitchFailure(arrow, panel, prevInfo, candidates, reasonLabel) {
        const curInfo = getPanelInfo(panel);
        const arrowPt = getArrowScreenPoint(arrow);
        console.warn(`[QuickBar] ${reasonLabel}`, {
            arrow: `${arrow.typeKey || '?'}: ${arrow.valueText} (${Math.round(arrow.x1)},${Math.round(arrow.y1)} -> ${Math.round(arrow.x2)},${Math.round(arrow.y2)})`,
            arrowScreenPt: { x: Math.round(arrowPt.x), y: Math.round(arrowPt.y) },
            panelDisplay: panel ? (panel.style.display || getComputedStyle(panel).display) : 'none',
            panelStylePos: panel ? { left: panel.style.left, top: panel.style.top } : null,
            prevRect: prevInfo ? { l: Math.round(prevInfo.rect.left), t: Math.round(prevInfo.rect.top), w: Math.round(prevInfo.rect.width), h: Math.round(prevInfo.rect.height) } : null,
            curRect: { l: Math.round(curInfo.rect.left), t: Math.round(curInfo.rect.top), w: Math.round(curInfo.rect.width), h: Math.round(curInfo.rect.height) },
            learnedOffset: hasLearnedOffset ? { x: Math.round(learnedScreenOffsetX), y: Math.round(learnedScreenOffsetY) } : 'none',
            panelTypeVal: { typeKey: curInfo.typeKey, val: curInfo.val, sm: curInfo.smChecked },
            preferredHoverKind,
            lastRealHoverKind,
            candidateCount: candidates.length,
            candidateNames: candidates.map((c) => c.name),
        });
    }

    async function switchPanelToArrow(arrow, isPreHover = false, logLabel = 'Панель .measurementsPanel не переключилась на стрелку:') {
        const panel = getPanel();
        if (!panel || !currentSvg || paintModeActive) return { ok: false, hoverSource: null };

        if (isPanelConfirmedOnArrow(panel, arrow)) {
            activeArrowByPanel = arrow.key;
            lastHoveredArrowKey = arrow.key;
            arrowStateCache.set(arrow.key, readPanelSnapshot(panel));
            return { ok: true, hoverSource: 'already-open' };
        }

        if (!isPreHover && preHoverState && preHoverState.arrowKey === arrow.key && Date.now() - preHoverState.time < 500) {
            const curAfterPre = getPanelInfo(panel);
            const preReason = didPanelRespondToArrow(preHoverState.prevInfo, curAfterPre, arrow);
            if (preReason) {
                await sleep(6);
                learnOffsetFromPanel(panel, arrow);
                activeArrowByPanel = arrow.key;
                lastHoveredArrowKey = arrow.key;
                arrowStateCache.set(arrow.key, readPanelSnapshot(panel));
                preHoverState = null;
                return { ok: true, hoverSource: `preHover:${preReason}` };
            }
        }

        const prevInfo = getPanelInfo(panel);
        if (isPreHover) {
            preHoverState = { arrowKey: arrow.key, prevInfo, time: Date.now() };
        }

        let candidates = buildHoverCandidates(arrow);
        if (isPreHover) candidates = candidates.slice(0, 3);

        for (let i = 0; i < candidates.length; i++) {
            const cand = candidates[i];
            if (paintModeActive || !currentSvg || !currentSvg.isConnected || (isPreHover && preHoverAbort)) {
                return { ok: false, hoverSource: null };
            }

            const keepLiveHover = i === 0 && lastHoveredArrowKey === arrow.key && currentlyHoveredEl === cand.el;
            if (!keepLiveHover && currentlyHoveredEl && currentlyHoveredEl !== cand.el) {
                clearCurrentHover(cand.el);
            }

            fireHoverCandidate(cand, currentSvg);
            const waitMs = i === 0 ? CANDIDATE_PRIMARY_WAIT_MS : CANDIDATE_FALLBACK_WAIT_MS;
            const res = await waitForPanelResponse(panel, arrow, prevInfo, waitMs, isPreHover);

            if (res.status === 'abort') return { ok: false, hoverSource: null };
            if (res.status === 'match') {
                await sleep(6);
                preferredHoverKind = cand.name;
                learnOffsetFromPanel(panel, arrow);
                activeArrowByPanel = arrow.key;
                lastHoveredArrowKey = arrow.key;
                lastPanelSig = getPanelInfo(panel).sig;
                arrowStateCache.set(arrow.key, readPanelSnapshot(panel));
                preHoverState = null;
                return { ok: true, hoverSource: `${cand.name}:${res.reason}` };
            }

            if (i === 0 && preferredHoverKind === cand.name && !isPreHover) {
                preferredHoverKind = null;
            }
        }

        if (!isPreHover) {
            logSwitchFailure(arrow, panel, prevInfo, candidates, logLabel);
        }
        return { ok: false, hoverSource: null };
    }

    function cancelPreHover() {
        preHoverToken++;
        preHoverAbort = true;
        if (preHoverDebounceTimer) {
            clearTimeout(preHoverDebounceTimer);
            preHoverDebounceTimer = null;
        }
    }

    function schedulePreHover(arrowKey) {
        if (!enabled || paintModeActive || isDragging || busyAction || !currentSvg) return;
        cancelPreHover();
        const myToken = preHoverToken;
        preHoverAbort = false;

        preHoverDebounceTimer = setTimeout(() => {
            preHoverDebounceTimer = null;
            if (myToken !== preHoverToken || !enabled || paintModeActive || isDragging || busyAction) return;
            const panel = getPanel();
            const arrow = latestArrows.find((a) => a.key === arrowKey);
            if (!panel || !arrow) return;
            if (isPanelConfirmedOnArrow(panel, arrow)) {
                arrowStateCache.set(arrow.key, readPanelSnapshot(panel));
                return;
            }
            preHoverArrowKey = arrowKey;
            const p = switchPanelToArrow(arrow, true).finally(() => {
                if (preHoverPromise === p) {
                    preHoverPromise = null;
                    preHoverArrowKey = null;
                }
            });
            preHoverPromise = p;
        }, PREHOVER_DEBOUNCE_MS);
    }

    function setCacheScalingOnly(targetKey) {
        for (const [k, v] of arrowStateCache.entries()) {
            arrowStateCache.set(k, { ...v, isScaling: k === targetKey });
        }
    }

    async function handleScalingMeasureAction(arrow, btnEl) {
        const panel = getPanel();
        if (!panel) {
            flashBtn(btnEl, 'tm-qb-err', 600);
            return;
        }

        const sw = await switchPanelToArrow(arrow, false, 'Не удалось переключить панель на стрелку для SM:');
        if (!sw.ok) {
            flashBtn(btnEl, 'tm-qb-err', 650);
            return;
        }

        let info = readSmInfo(panel);

        if (info.el && info.checked) {
            safeClickTarget(panel, info.el);
            await sleep(30);
            const after = readSmInfo(panel);
            arrowStateCache.set(arrow.key, readPanelSnapshot(panel));
            flashBtn(btnEl, !after.checked ? 'tm-qb-ok' : 'tm-qb-err', 300);
            scheduleSync();
            return;
        }

        if (info.el && info.usable && !info.checked) {
            safeClickTarget(panel, info.el);
            await sleep(35);
            const after = readSmInfo(panel);
            if (after.checked) {
                setCacheScalingOnly(arrow.key);
                arrowStateCache.set(arrow.key, readPanelSnapshot(panel));
                flashBtn(btnEl, 'tm-qb-ok', 280);
                scheduleSync();
                return;
            }
        }

        const others = latestArrows.filter((a) => a.key !== arrow.key);
        const prioritized = [
            ...others.filter((a) => arrowStateCache.get(a.key)?.isScaling),
            ...others.filter((a) => !arrowStateCache.get(a.key)?.isScaling && a.hasSlBadge),
            ...others.filter((a) => !arrowStateCache.get(a.key)?.isScaling && !a.hasSlBadge),
        ];

        let uncheckedHolder = false;
        for (const cand of prioritized) {
            if (paintModeActive) return;
            const swCand = await switchPanelToArrow(cand, false, 'SM transfer (проверка стрелки):');
            if (!swCand.ok) continue;
            const candSm = readSmInfo(panel);
            if (candSm.el && candSm.checked) {
                safeClickTarget(panel, candSm.el);
                await sleep(45);
                const afterCand = readSmInfo(panel);
                arrowStateCache.set(cand.key, readPanelSnapshot(panel));
                if (!afterCand.checked) {
                    uncheckedHolder = true;
                    break;
                }
            }
        }

        const backSw = await switchPanelToArrow(arrow, false, 'SM transfer (возврат на стрелку):');
        if (!backSw.ok) {
            flashBtn(btnEl, 'tm-qb-err', 650);
            scheduleSync();
            return;
        }
        await sleep(25);

        info = readSmInfo(panel);
        if (info.el && info.usable && !info.checked) {
            safeClickTarget(panel, info.el);
            await sleep(35);
            const finalSm = readSmInfo(panel);
            if (finalSm.checked) {
                setCacheScalingOnly(arrow.key);
                arrowStateCache.set(arrow.key, readPanelSnapshot(panel));
                flashBtn(btnEl, 'tm-qb-ok', 300);
                scheduleSync();
                return;
            }
        }

        console.warn('[QuickBar] Is scaling measure недоступен для выбранной стрелки.', {
            reason: info.reason,
            uncheckedHolder,
            smHtml: info.el ? info.el.outerHTML : null,
            arrow,
        });
        flashBtn(btnEl, 'tm-qb-err', 700);
        scheduleSync();
    }

    function clickActionInPanel(panel, arrow, key, btnEl, hoverSource) {
        const target = findPanelButton(panel, key);
        if (!target) {
            console.warn(`[QuickBar] Не найдена кнопка "${key}" внутри .measurementsPanel`);
            flashBtn(btnEl, 'tm-qb-err', 600);
            return;
        }

        if (key === 'CS' && isPanelButtonHiddenBySite(target, panel)) {
            console.warn('[QuickBar] Кнопка "Custom Size" скрыта сайтом (display: none) для этой стрелки.');
            flashBtn(btnEl, 'tm-qb-err', 600);
            return;
        }

        if (RENAME_KEYS.has(key) && arrow.typeKey === key && target.classList.contains('active')) {
            flashBtn(btnEl, 'tm-qb-ok', 200);
            return;
        }

        const beforeSnap = (RENAME_KEYS.has(key) || key === 'RM') ? snapshotSvgArrows(currentSvg) : null;
        const targetHtml = target.outerHTML;
        const wasPanelHidden = isPanelDisplayHidden(panel);

        if (key === 'RM') {
            clearCurrentHover(null);
            activeArrowByPanel = null;
            lastVerifiedRect = null;
            const entry = barMap.get(arrow.key);
            if (entry) {
                entry.el.classList.add('tm-qb-removing');
                setTimeout(() => {
                    const current = barMap.get(arrow.key);
                    if (current) current.el.classList.remove('tm-qb-removing');
                }, 600);
            }
            safeClickTarget(panel, target);
            scheduleSync();
            setTimeout(() => {
                if (beforeSnap && currentSvg) {
                    const afterSnap = snapshotSvgArrows(currentSvg);
                    if (afterSnap.rawPaths > beforeSnap.rawPaths || afterSnap.labelCount > beforeSnap.labelCount) {
                        console.warn('[QuickBar DIAG] После Remove появилась новая стрелка!', {
                            hoverSource,
                            wasPanelHidden,
                            targetHtml,
                            before: beforeSnap,
                            after: afterSnap,
                        });
                    }
                }
                scheduleSync();
            }, 140);
            setTimeout(scheduleSync, 30);
            setTimeout(scheduleSync, 320);
            return;
        }

        safeClickTarget(panel, target);
        flashBtn(btnEl, 'tm-qb-ok', 240);
        scheduleSync();

        if (RENAME_KEYS.has(key) && beforeSnap) {
            setTimeout(() => {
                if (!currentSvg || !currentSvg.isConnected) return;
                const afterSnap = snapshotSvgArrows(currentSvg);
                const duplicated =
                    afterSnap.rawPaths > beforeSnap.rawPaths ||
                    afterSnap.labelCount > beforeSnap.labelCount ||
                    afterSnap.overlapDiffCount > beforeSnap.overlapDiffCount;
                if (duplicated) {
                    flashBtn(btnEl, 'tm-qb-warn-flash', 900);
                    console.warn('[QuickBar DIAG] Дубль после переименования!', {
                        action: key,
                        arrowBefore: `${arrow.typeKey || '?'}: ${arrow.valueText}`,
                        hoverSource,
                        wasPanelHidden,
                        targetHtml,
                        before: beforeSnap,
                        after: afterSnap,
                    });
                }
            }, 140);
        }

        setTimeout(() => {
            if (activeArrowByPanel === arrow.key) {
                const p = getPanel();
                if (p) {
                    arrowStateCache.set(arrow.key, readPanelSnapshot(p));
                    lastVerifiedRect = getPanelInfo(p).rect;
                }
            }
            scheduleSync();
        }, 45);
        setTimeout(scheduleSync, 180);
    }

    // === 0→AR (теперь AR↓) ===

    function getSegments() {
        const list = [];
        for (const path of currentSvg.querySelectorAll('path[marker-start], path[marker-end]')) {
            if (path.closest('[data-guide="true"]') || !hasValidMarker(path) || !isSvgNodeVisible(path)) continue;
            const c = parseLineCoords(path.getAttribute('d'));
            if (c) list.push({ ...c, path });
        }
        return list;
    }

    // копия поверх оригинала тоже считается новой
    function findNewSegments(before) {
        const rest = before.slice();
        return getSegments().filter((seg) => {
            const i = rest.findIndex((old) => sameSegment(old, seg, 1));
            if (i < 0) return true;
            rest.splice(i, 1);
            return false;
        });
    }

    // === Shield для синтетического drag ===

    function installDragShield() {
        if (dragShieldInstalled) return;
        dragShieldInstalled = true;

        const shield = (e) => {
            if (!syntheticDragActive) return;
            if (e.__tmQbSynthetic) return; // пропускаем наши синтетические события

            // Подменяем координаты, чтобы даже если сайт обработает событие,
            // он увидел позицию нашего синтетического drag, а не курсора.
            try {
                Object.defineProperty(e, 'clientX', { configurable: true, get: () => lastSyntheticX });
                Object.defineProperty(e, 'clientY', { configurable: true, get: () => lastSyntheticY });
                Object.defineProperty(e, 'pageX', { configurable: true, get: () => lastSyntheticX + window.scrollX });
                Object.defineProperty(e, 'pageY', { configurable: true, get: () => lastSyntheticY + window.scrollY });
                Object.defineProperty(e, 'movementX', { configurable: true, get: () => 0 });
                Object.defineProperty(e, 'movementY', { configurable: true, get: () => 0 });
            } catch (_) {}

            e.stopImmediatePropagation();
            e.preventDefault();
        };

        for (const t of [
            'mousemove', 'pointermove', 'pointerrawupdate',
            'mouseup', 'pointerup',
            'mousedown', 'pointerdown',
            'touchmove', 'touchstart', 'touchend',
        ]) {
            window.addEventListener(t, shield, true);
        }
    }

    function setSyntheticDragActive(active) {
        syntheticDragActive = active;
    }

    async function dragElement(el, from, dx, dy) {
        // ВАЖНО: предполагается, что syntheticDragActive уже true (управляет вызывающий).
        // Здесь только шлём события и ждём завершения.
        const fireMouse = (node, type, k, buttons) => {
            const x = from.x + dx * k;
            const y = from.y + dy * k;
            lastSyntheticX = x;
            lastSyntheticY = y;
            const ev = new MouseEvent(type, {
                bubbles: true,
                cancelable: true,
                view: window,
                button: 0,
                buttons,
                clientX: x,
                clientY: y,
            });
            ev.__tmQbSynthetic = true;
            node.dispatchEvent(ev);
        };

        const firePointer = (node, type, k, buttons) => {
            if (typeof PointerEvent !== 'function') return;
            const x = from.x + dx * k;
            const y = from.y + dy * k;
            lastSyntheticX = x;
            lastSyntheticY = y;
            const ev = new PointerEvent(type, {
                bubbles: true,
                cancelable: true,
                view: window,
                button: 0,
                buttons,
                clientX: x,
                clientY: y,
                pointerId: 1,
                pointerType: 'mouse',
                isPrimary: true,
            });
            ev.__tmQbSynthetic = true;
            node.dispatchEvent(ev);
        };

        firePointer(el, 'pointerdown', 0, 1);
        fireMouse(el, 'mousedown', 0, 1);
        for (let i = 1; i <= 4; i++) {
            firePointer(document, 'pointermove', i / 4, 1);
            fireMouse(document, 'mousemove', i / 4, 1);
        }
        firePointer(document, 'pointerup', 1, 0);
        fireMouse(document, 'mouseup', 1, 0);
        await sleep(60);
    }

    // === AR↓ ===
    // Дублирует горизонтальную стрелку: копия уезжает на 3 мм ниже и становится AR,
    // оригинал на месте становится S. Один клик — две стрелки.
    async function handleDuplicateToAr(arrow, btnEl) {
        const fail = (msg) => {
            console.warn(`[QuickBar AR↓] ${msg}`);
            flashBtn(btnEl, 'tm-qb-err', 900);
            scheduleSync();
        };

        if (!arrow.isHorizontal) return fail('стрелка не горизонтальная');

        installDragShield();
        setSyntheticDragActive(true);

        const origPt = getArrowScreenPoint(arrow);
        lastSyntheticX = origPt.x;
        lastSyntheticY = origPt.y;

        try {
            const panel = getPanel();
            if (!(await switchPanelToArrow(arrow)).ok) return fail('нет переключения на оригинал');
            const dupBtn = findPanelButton(panel, 'DUP');
            if (!dupBtn) return fail('нет кнопки Duplicate');

            const before = getSegments();
            clearCurrentHover(null);
            safeClickTarget(panel, dupBtn);

            // Ждём появления копии (до ~750 мс, шаг 15 мс)
            for (let i = 0; i < 50 && !findNewSegments(before).length; i++) await sleep(15);
            await sleep(40);

            if (!findNewSegments(before).length) return fail('копия не появилась');

            const mid = (s) => svgToScreen(currentSvg, (s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2);
            const orig = mid(arrow);
            const target = { x: orig.x, y: orig.y + AR_SHIFT_PX };
            const atTarget = (s) => Math.hypot(mid(s).x - target.x, mid(s).y - target.y) <= 3;

            lastSyntheticX = target.x;
            lastSyntheticY = target.y;

            for (const useHitbox of [true, false]) {
                const copy = findNewSegments(before).pop();
                if (!copy) return fail('копия не найдена');
                if (atTarget(copy)) break;
                const next = copy.path.nextElementSibling;
                const isHit = next && next.tagName.toLowerCase() === 'path' && next.getAttribute('opacity') === '0';
                if (useHitbox && !isHit) continue;
                const from = mid(copy);
                await dragElement(useHitbox ? next : copy.path, from, target.x - from.x, target.y - from.y);

                // Ждём, пока копия окажется на месте (до ~300 мс, шаг 15 мс)
                for (let i = 0; i < 20; i++) {
                    const c = findNewSegments(before).pop();
                    if (c && atTarget(c)) break;
                    await sleep(15);
                }
            }

            // Финальная проверка (до ~150 мс, шаг 15 мс)
            let moved = findNewSegments(before).find(atTarget);
            for (let i = 0; i < 10 && !moved; i++) {
                await sleep(15);
                moved = findNewSegments(before).find(atTarget);
            }
            if (!moved) return fail('копия не сдвинулась, AR не назначен');

            // Короткое «успокоение»
            await sleep(40);

            const refresh = () => {
                latestArrows = extractArrows(currentSvg);
                activeArrowByPanel = null;
                lastVerifiedRect = null;
                hasLearnedOffset = false;
                preHoverState = null;
            };
            refresh();
            const newArrow = latestArrows.find((a) => sameSegment(a, moved, 1));
            const origArrow = latestArrows.find((a) => sameSegment(a, arrow, 1));
            if (!newArrow) return fail('копия не распознана');
            if (!origArrow) return fail('оригинал не распознан');

            // 1) Копия → AR
            let sw = await switchPanelToArrow(newArrow);
            if (!sw.ok) return fail('нет переключения на копию, AR не назначен');
            clickActionInPanel(panel, newArrow, 'AR', btnEl, sw.hoverSource);
            await sleep(60); // дать сайту перестроить панель после переименования

            // 2) Оригинал → S (если ещё не S)
            refresh();
            const origAfter = latestArrows.find((a) => sameSegment(a, arrow, 1));
            if (origAfter && origAfter.typeKey !== 'CS') {
                sw = await switchPanelToArrow(origAfter);
                if (sw.ok) {
                    clickActionInPanel(panel, origAfter, 'CS', btnEl, sw.hoverSource);
                } else {
                    console.warn('[QuickBar AR↓] не удалось переключиться на оригинал для S');
                }
            }
        } finally {
            setSyntheticDragActive(false);
        }
    }

    // === W↓ ===
    // Дублирует горизонтальную стрелку: копия становится W и уезжает под кольцо (5 мм),
    // оригинал на месте становится S. Один клик — две стрелки.
    async function handleDuplicateToW(arrow, btnEl) {
        const fail = (msg) => {
            console.warn(`[QuickBar W↓] ${msg}`);
            flashBtn(btnEl, 'tm-qb-err', 900);
            scheduleSync();
        };

        if (!arrow.isHorizontal) return fail('стрелка не горизонтальная');

        installDragShield();
        setSyntheticDragActive(true);

        const origPt = getArrowScreenPoint(arrow);
        lastSyntheticX = origPt.x;
        lastSyntheticY = origPt.y;

        try {
            const panel = getPanel();
            if (!(await switchPanelToArrow(arrow)).ok) return fail('нет переключения на оригинал');
            const dupBtn = findPanelButton(panel, 'DUP');
            if (!dupBtn) return fail('нет кнопки Duplicate');

            const before = getSegments();
            clearCurrentHover(null);
            safeClickTarget(panel, dupBtn);

            // ждём появления копии
            for (let i = 0; i < 50 && !findNewSegments(before).length; i++) await sleep(15);
            await sleep(40);
            if (!findNewSegments(before).length) return fail('копия не появилась');

            const mid = (s) => svgToScreen(currentSvg, (s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2);
            const orig = mid(arrow);

            // Целевая Y: нижняя граница изображения кольца + 5 мм.
            const imgBottom = getRingImageBottomScreen();
            const targetY = imgBottom
                ? imgBottom.bottom + W_SHIFT_BELOW_IMAGE_PX
                : orig.y + W_SHIFT_BELOW_IMAGE_PX;

            const target = { x: orig.x, y: targetY };
            const atTarget = (s) => Math.hypot(mid(s).x - target.x, mid(s).y - target.y) <= 3;

            lastSyntheticX = target.x;
            lastSyntheticY = target.y;

            for (const useHitbox of [true, false]) {
                const copy = findNewSegments(before).pop();
                if (!copy) return fail('копия не найдена');
                if (atTarget(copy)) break;
                const next = copy.path.nextElementSibling;
                const isHit = next && next.tagName.toLowerCase() === 'path' && next.getAttribute('opacity') === '0';
                if (useHitbox && !isHit) continue;
                const from = mid(copy);
                await dragElement(useHitbox ? next : copy.path, from, target.x - from.x, target.y - from.y);

                for (let i = 0; i < 20; i++) {
                    const c = findNewSegments(before).pop();
                    if (c && atTarget(c)) break;
                    await sleep(15);
                }
            }

            let moved = findNewSegments(before).find(atTarget);
            for (let i = 0; i < 10 && !moved; i++) {
                await sleep(15);
                moved = findNewSegments(before).find(atTarget);
            }
            if (!moved) return fail('копия не сдвинулась, W не назначен');

            await sleep(40);

            const refresh = () => {
                latestArrows = extractArrows(currentSvg);
                activeArrowByPanel = null;
                lastVerifiedRect = null;
                hasLearnedOffset = false;
                preHoverState = null;
            };
            refresh();
            const newArrow = latestArrows.find((a) => sameSegment(a, moved, 1));
            const origArrow = latestArrows.find((a) => sameSegment(a, arrow, 1));
            if (!newArrow) return fail('копия не распознана');
            if (!origArrow) return fail('оригинал не распознан');

            // 1) Копия → W
            let sw = await switchPanelToArrow(newArrow);
            if (!sw.ok) return fail('нет переключения на копию, W не назначен');
            clickActionInPanel(panel, newArrow, 'W', btnEl, sw.hoverSource);
            await sleep(60); // дать сайту перестроить панель после переименования

            // 2) Оригинал → S (если ещё не S)
            refresh();
            const origAfter = latestArrows.find((a) => sameSegment(a, arrow, 1));
            if (origAfter && origAfter.typeKey !== 'CS') {
                sw = await switchPanelToArrow(origAfter);
                if (sw.ok) {
                    clickActionInPanel(panel, origAfter, 'CS', btnEl, sw.hoverSource);
                } else {
                    console.warn('[QuickBar W↓] не удалось переключиться на оригинал для S');
                }
            }
        } finally {
            setSyntheticDragActive(false);
        }
    }

    async function executeQuickAction(arrowKey, actionKey, btnEl) {
        if (!enabled || paintModeActive || busyAction || !currentSvg) return;
        const panel = getPanel();
        if (!panel) {
            flashBtn(btnEl, 'tm-qb-err', 500);
            return;
        }
        const arrow = latestArrows.find((a) => a.key === arrowKey);
        if (!arrow) return;

        if (preHoverDebounceTimer) {
            clearTimeout(preHoverDebounceTimer);
            preHoverDebounceTimer = null;
        }
        preHoverToken++;

        busyAction = true;
        btnEl.classList.add('tm-qb-pending');
        try {
            if (preHoverPromise) {
                if (preHoverArrowKey === arrowKey) {
                    preHoverAbort = false;
                    await preHoverPromise;
                } else {
                    preHoverAbort = true;
                    await Promise.race([preHoverPromise, sleep(25)]);
                }
            }

            if (actionKey === 'SM') {
                await handleScalingMeasureAction(arrow, btnEl);
                return;
            }

            if (actionKey === 'D2AR') {
                await handleDuplicateToAr(arrow, btnEl);
                return;
            }

            // === W↓ ===
            if (actionKey === 'D2W') {
                await handleDuplicateToW(arrow, btnEl);
                return;
            }

            const sw = await switchPanelToArrow(arrow);
            if (!sw.ok) {
                flashBtn(btnEl, 'tm-qb-err', 650);
                return;
            }
            clickActionInPanel(panel, arrow, actionKey, btnEl, sw.hoverSource);
        } finally {
            btnEl.classList.remove('tm-qb-pending');
            busyAction = false;
        }
    }

    function isolateBarEvent(e) {
        if (paintModeActive || isDragging) return;
        e.stopPropagation();
    }

    function createBar(arrow) {
        const el = document.createElement('div');
        el.className = 'tm-qb-bar';

        for (const evName of BAR_ISOLATED_EVENTS) {
            el.addEventListener(evName, isolateBarEvent, false);
        }

        el.addEventListener('mouseenter', () => {
            el.classList.add('tm-qb-visible');
            if (paintModeActive || isDragging || busyAction) return;
            schedulePreHover(el.dataset.arrowKey);
        });
        el.addEventListener('mouseleave', () => {
            if (preHoverDebounceTimer) {
                clearTimeout(preHoverDebounceTimer);
                preHoverDebounceTimer = null;
                preHoverToken++;
            }
            setTimeout(() => {
                if (!el.matches(':hover')) {
                    el.classList.remove('tm-qb-visible');
                }
            }, BAR_HIDE_DELAY_MS);
        });

        const buttons = {};
        for (const def of BUTTON_DEFS) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `tm-qb-btn ${def.cls}`.trim();
            btn.textContent = def.label;
            btn.title = def.title;
            btn.addEventListener('click', (e) => {
                if (paintModeActive || isDragging) return;
                e.preventDefault();
                e.stopPropagation();
                executeQuickAction(el.dataset.arrowKey, def.key, btn);
            });
            el.appendChild(btn);
            buttons[def.key] = btn;
        }

        el.dataset.arrowKey = arrow.key;
        layerEl.appendChild(el);
        return { el, buttons, anchor: { x: 0, y: 0 }, relBox: null, occluded: false };
    }

    function clearAllBars() {
        cancelPreHover();
        preHoverState = null;
        for (const entry of barMap.values()) entry.el.remove();
        barMap.clear();
        latestArrows = [];
    }

    function syncBars() {
        rafPending = false;
        const svg = findMeasurementSvg();
        ensureUi(svg);
        applyPanelSuppression();

        if (svg !== currentSvg) {
            attachSvg(svg);
        }

        updatePaintMode();

        if (!currentSvg || !currentSvg.isConnected || !enabled || !isElementVisible(currentSvg)) {
            lastSvgVisible = false;
            clearAllBars();
            return;
        }
        lastSvgVisible = true;

        const svgRect = currentSvg.getBoundingClientRect();
        const hostOrigin = getHostOrigin(layerHost);
        const hostRect = layerHost.getBoundingClientRect();
        lastSvgToHostOffset = {
            x: svgRect.left - hostRect.left,
            y: svgRect.top - hostRect.top,
        };

        const arrows = extractArrows(currentSvg);
        latestArrows = arrows;

        const panel = getPanel();
        if (panel && !paintModeActive && !busyAction) {
            const pInfo = getPanelInfo(panel);
            if (!pInfo.hidden && pInfo.sig !== lastPanelSig) {
                lastPanelSig = pInfo.sig;
                if (lastHoveredArrowKey) {
                    const hoveredArrow = arrows.find((a) => a.key === lastHoveredArrowKey);
                    if (hoveredArrow) {
                        learnOffsetFromPanel(panel, hoveredArrow);
                        activeArrowByPanel = lastHoveredArrowKey;
                        arrowStateCache.set(lastHoveredArrowKey, readPanelSnapshot(panel));
                    }
                }
            }
        }

        const aliveKeys = new Set();

        for (const arrow of arrows) {
            aliveKeys.add(arrow.key);
            let entry = barMap.get(arrow.key);
            if (!entry) {
                entry = createBar(arrow);
                barMap.set(arrow.key, entry);
            }
            const { el, buttons } = entry;
            el.dataset.arrowKey = arrow.key;

            el.classList.toggle('tm-qb-horiz', arrow.isHorizontal);
            el.classList.toggle('tm-qb-vert', !arrow.isHorizontal);

            const cached = arrowStateCache.get(arrow.key);
            buttons.SL.classList.toggle('tm-qb-has-badge', !!arrow.hasSlBadge);
            buttons.SL.classList.toggle('tm-qb-dim', !!(cached && cached.slDisabled));

            const csHidden = !!(cached && cached.csHidden);
            buttons.CS.classList.remove('tm-qb-dim');
            buttons.CS.title = csHidden ? 'Custom Size (скрыта для этой стрелки)' : 'Custom Size';

            // Для вертикальных стрелок скрываем кнопку AR↓ (D2AR)
            if (buttons.D2AR) {
                buttons.D2AR.style.display = arrow.isHorizontal ? '' : 'none';
            }
            // === W↓ ===
            // W↓ — только для горизонтальных (дубль ниже кольца)
            if (buttons.D2W) {
                buttons.D2W.style.display = arrow.isHorizontal ? '' : 'none';
            }

            let box;
            if (arrow.labelRect) {
                box = arrow.labelRect.getBoundingClientRect();
            } else {
                const pt = svgToScreen(currentSvg, arrow.labelX, arrow.labelY);
                box = { left: pt.x - 20, right: pt.x + 20, top: pt.y - 15, bottom: pt.y + 15, width: 40, height: 30 };
            }
            const centerPt = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };

            entry.anchor = centerPt;
            entry.relBox = {
                left: box.left - svgRect.left,
                top: box.top - svgRect.top,
            };

            el.style.display = 'flex';

            const barRect = el.getBoundingClientRect();

            // Бар центрирован на квадратике: горизонтальный — чуть выше центра,
            // вертикальный — чуть правее центра.
            let left = centerPt.x;
            let top = centerPt.y;

            const halfW = barRect.width / 2;
            const halfH = barRect.height / 2;
            if (svgRect.width >= barRect.width) {
                left = Math.max(svgRect.left + halfW, Math.min(svgRect.right - halfW, left));
            }
            if (svgRect.height >= barRect.height) {
                top = Math.max(svgRect.top + halfH, Math.min(svgRect.bottom - halfH, top));
            }

            const occluded = isArrowOccluded(centerPt.x, centerPt.y);
            entry.occluded = occluded;
            el.classList.toggle('tm-qb-occluded', occluded);

            el.style.left = `${(left - hostOrigin.x).toFixed(1)}px`;
            el.style.top = `${(top - hostOrigin.y).toFixed(1)}px`;
        }

        for (const [key, entry] of barMap.entries()) {
            if (!aliveKeys.has(key)) {
                entry.el.remove();
                barMap.delete(key);
                arrowStateCache.delete(key);
                if (activeArrowByPanel === key) {
                    activeArrowByPanel = null;
                    lastVerifiedRect = null;
                }
            }
        }
    }

    function scheduleSync() {
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(syncBars);
    }

    function observeRealHoverLearning(arrow, prevInfo) {
        for (const delay of [45, 130]) {
            setTimeout(() => {
                if (busyAction || paintModeActive || !currentSvg || !arrow) return;
                const p = getPanel();
                if (!p) return;
                const curInfo = getPanelInfo(p);
                if (didPanelRespondToArrow(prevInfo, curInfo, arrow)) {
                    learnOffsetFromPanel(p, arrow);
                    activeArrowByPanel = arrow.key;
                    lastPanelSig = curInfo.sig;
                    arrowStateCache.set(arrow.key, readPanelSnapshot(p));
                }
            }, delay);
        }
    }

    function hideAllBarsExcept(keepKey = null) {
        for (const [k, entry] of barMap.entries()) {
            if (k === keepKey) continue;
            if (!entry.el.matches(':hover')) {
                entry.el.classList.remove('tm-qb-visible');
            }
        }
    }

    function hideAllBarsDeferred() {
        setTimeout(() => {
            for (const entry of barMap.values()) {
                if (!entry.el.matches(':hover')) {
                    entry.el.classList.remove('tm-qb-visible');
                }
            }
        }, BAR_HIDE_DELAY_MS);
    }

    function clearLastHovered() {
        lastHoveredArrowKey = null;
        currentlyHoveredEl = null;
    }

    function onSvgMouseOver(e) {
        if (!enabled || paintModeActive || busyAction) return;
        if (e.target && e.target.closest && e.target.closest('#tm-qb-layer, [data-guide="true"]')) return;
        const arrow = findArrowByElement(e.target);
        if (arrow) {
            if (lastHoveredArrowKey && lastHoveredArrowKey !== arrow.key) {
                activeArrowByPanel = null;
                lastVerifiedRect = null;
            }
            const panel = getPanel();
            const prevInfo = getPanelInfo(panel);
            lastHoveredArrowKey = arrow.key;
            currentlyHoveredEl = e.target;
            const kind = getHoverKindForElement(arrow, e.target);
            if (kind) lastRealHoverKind = kind;
            if (panel) observeRealHoverLearning(arrow, prevInfo);

            hideAllBarsExcept(arrow.key);
            const curEntry = barMap.get(arrow.key);
            if (curEntry) curEntry.el.classList.add('tm-qb-visible');
        } else {
            clearLastHovered();
            hideAllBarsDeferred();
        }
    }

    function onSvgMouseDown(e) {
        if (!enabled || paintModeActive) return;
        if (e.target && e.target.closest && e.target.closest('#tm-qb-layer, [data-guide="true"]')) return;
        cancelPreHover();
        isDragging = true;
        if (layerEl) layerEl.classList.add('tm-qb-dragging');
    }

    function onWindowMouseUp() {
        if (!isDragging) return;
        isDragging = false;
        activeArrowByPanel = null;
        lastVerifiedRect = null;
        if (layerEl) layerEl.classList.remove('tm-qb-dragging');
        if (!paintModeActive) scheduleSync();
    }

    function attachSvg(svg) {
        if (svgObserver) {
            svgObserver.disconnect();
            svgObserver = null;
        }
        if (parentObserver) {
            parentObserver.disconnect();
            parentObserver = null;
        }
        if (currentSvg) {
            currentSvg.removeEventListener('mouseover', onSvgMouseOver, true);
            currentSvg.removeEventListener('mousedown', onSvgMouseDown, true);
        }
        currentSvg = svg;
        currentSvgParent = svg ? svg.parentElement : null;
        activeArrowByPanel = null;
        lastVerifiedRect = null;
        hasLearnedOffset = false;
        preHoverState = null;
        lastHoveredArrowKey = null;
        currentlyHoveredEl = null;
        lastRawPathCount = -1;

        if (!svg) return;

        svg.addEventListener('mouseover', onSvgMouseOver, true);
        svg.addEventListener('mousedown', onSvgMouseDown, true);
        svg.addEventListener('mouseleave', () => {
            clearLastHovered();
            hideAllBarsDeferred();
        }, false);

        svgObserver = new MutationObserver(scheduleSync);
        svgObserver.observe(svg, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: [
                'd', 'x', 'y', 'width', 'height', 'transform',
                'stroke', 'fill', 'style', 'class', 'opacity',
                'visibility', 'display', 'marker-start', 'marker-end',
                'stroke-opacity',
            ],
        });

        if (currentSvgParent) {
            parentObserver = new MutationObserver(scheduleSync);
            parentObserver.observe(currentSvgParent, {
                childList: true,
                attributes: true,
                attributeFilter: ['style', 'class', 'hidden'],
            });
        }
    }

    function watchdogTick() {
        if (!enabled) return;

        if (!currentSvg || !currentSvg.isConnected) {
            if (barMap.size > 0 || findMeasurementSvg()) scheduleSync();
            return;
        }

        const visibleNow = isElementVisible(currentSvg);
        if (visibleNow !== lastSvgVisible) {
            scheduleSync();
            return;
        }
        if (!visibleNow) {
            if (barMap.size > 0) clearAllBars();
            return;
        }

        if (layerEl && !layerEl.isConnected) {
            scheduleSync();
            return;
        }

        const rawCount = currentSvg.querySelectorAll('path[marker-start], path[marker-end]').length;
        if (rawCount !== lastRawPathCount) {
            scheduleSync();
            return;
        }

        if (layerHost) {
            const sr = currentSvg.getBoundingClientRect();
            const hr = layerHost.getBoundingClientRect();
            if (
                Math.abs((sr.left - hr.left) - lastSvgToHostOffset.x) > 1 ||
                Math.abs((sr.top - hr.top) - lastSvgToHostOffset.y) > 1
            ) {
                scheduleSync();
                return;
            }
        }

        const svgRect = currentSvg.getBoundingClientRect();
        for (const arrow of latestArrows) {
            const entry = barMap.get(arrow.key);
            if (!entry) continue;

            if (arrow.labelRect && (!arrow.labelRect.isConnected || !isSvgNodeVisible(arrow.labelRect))) {
                scheduleSync();
                return;
            }

            let box;
            if (arrow.labelRect) {
                box = arrow.labelRect.getBoundingClientRect();
            } else {
                const pt = svgToScreen(currentSvg, arrow.labelX, arrow.labelY);
                box = { left: pt.x - 20, top: pt.y - 15, right: pt.x + 20, bottom: pt.y + 15 };
            }

            if (
                entry.relBox &&
                (Math.abs((box.left - svgRect.left) - entry.relBox.left) > 1 ||
                 Math.abs((box.top - svgRect.top) - entry.relBox.top) > 1)
            ) {
                scheduleSync();
                return;
            }

            const cx = (box.left + box.right) / 2;
            const cy = (box.top + box.bottom) / 2;
            const occ = isArrowOccluded(cx, cy);
            if (occ !== entry.occluded) {
                entry.occluded = occ;
                entry.el.classList.toggle('tm-qb-occluded', occ);
            }
        }
    }

    function scheduleBodyScan() {
        if (bodyScanTimer) return;
        bodyScanTimer = setTimeout(() => {
            bodyScanTimer = null;
            if (!currentSvg || !currentSvg.isConnected || !isElementVisible(currentSvg)) {
                if (findMeasurementSvg() || barMap.size > 0) scheduleSync();
            }
        }, 120);
    }

    function init() {
        injectStyles();
        scheduleSync();

        const bodyObs = new MutationObserver(scheduleBodyScan);
        bodyObs.observe(document.body, { childList: true, subtree: true });

        setInterval(watchdogTick, WATCHDOG_MS);

        document.addEventListener('click', (e) => {
            if (controlsEl && controlsEl.contains(e.target)) return;
            schedulePaintCheck(0);
            schedulePaintCheck(60);
            schedulePaintCheck(220);
            setTimeout(scheduleSync, 40);
            setTimeout(scheduleSync, 180);
        }, true);

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') scheduleSync();
        });

        window.addEventListener('resize', () => {
            hasLearnedOffset = false;
            lastVerifiedRect = null;
            if (controlsEl) {
                const r = controlsEl.getBoundingClientRect();
                if (r.right > window.innerWidth || r.bottom > window.innerHeight) {
                    restoreControlsPosition();
                }
            }
            scheduleSync();
        }, { passive: true });
        window.addEventListener('mouseup', onWindowMouseUp, true);
        window.addEventListener('keyup', (e) => {
            schedulePaintCheck(20);
            if (e.key === 'Delete' || e.key === 'Backspace' || e.key === 'Escape') {
                setTimeout(scheduleSync, 40);
                setTimeout(scheduleSync, 160);
            }
        }, { passive: true });
        window.addEventListener('keydown', (e) => {
            if (e.key === 'F4' || e.code === 'F4') {
                e.preventDefault();
                e.stopPropagation();
                toggleControlsVisibility();
                return;
            }
            if (e.altKey && (e.code === 'KeyM' || e.key.toLowerCase() === 'm')) {
                e.preventDefault();
                toggleNativeWindow();
            } else if (e.altKey && (e.code === 'KeyB' || e.key.toLowerCase() === 'b')) {
                e.preventDefault();
                toggleBrushShortcut();
            }
        }, true);
    }

    init();
})();
