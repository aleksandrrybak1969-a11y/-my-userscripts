// ==UserScript==
// @name         Виджит перетаскиваемый
// @namespace    http://tampermonkey.net/
// @version      20.0
// @match        *://tngadmin.triplenext.net/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/aleksandrrybak1969-a11y/-my-userscripts/main/triplenext-autofill-sizes.user.js
// @downloadURL  https://raw.githubusercontent.com/aleksandrrybak1969-a11y/-my-userscripts/main/triplenext-autofill-sizes.user.js
// ==/UserScript==

(function() {
    'use strict';

    const LOG = (...a) => console.log('[DragWidget]', ...a);
    const STORAGE_KEY = 'dragWidget_compareBag_uidialog_v20';

    GM_addStyle(`
        .drag-widget-handle {
            cursor: grab !important;
            background-color: rgba(76, 175, 80, 0.12) !important;
        }
        .drag-widget-handle * {
            cursor: grab !important;
        }
        .drag-widget-handle button,
        .drag-widget-handle a,
        .drag-widget-handle input,
        .drag-widget-handle textarea,
        .drag-widget-handle select {
            cursor: pointer !important;
        }
        .drag-widget-handle.drag-widget-dragging {
            background-color: rgba(76, 175, 80, 0.28) !important;
        }
        .drag-widget-handle.drag-widget-dragging * {
            cursor: grabbing !important;
        }
    `);

    function savePos(x, y) {
        try { GM_setValue(STORAGE_KEY, JSON.stringify({ x, y })); } catch (e) {}
    }
    function loadPos() {
        try {
            const raw = GM_getValue(STORAGE_KEY, null);
            if (!raw) return null;
            const p = JSON.parse(raw);
            if (typeof p.x === 'number' && typeof p.y === 'number') return p;
        } catch (e) {}
        return null;
    }

    function applySavedPos(el, force) {
        const saved = loadPos();
        if (!saved) return;

        const r = el.getBoundingClientRect();
        let x = saved.x, y = saved.y;

        const w = el.offsetWidth || r.width;
        const h = el.offsetHeight || r.height;

        if (x + w > window.innerWidth)  x = Math.max(0, window.innerWidth  - w);
        if (y + h > window.innerHeight) y = Math.max(0, window.innerHeight - h);
        if (x < 0) x = 0;
        if (y < 0) y = 0;

        const curLeft = parseFloat(el.style.left);
        const curTop  = parseFloat(el.style.top);
        if (!force && curLeft === x && curTop === y) return;

        el.style.position = 'fixed';
        el.style.left = x + 'px';
        el.style.top  = y + 'px';
        el.style.right = 'auto';
        el.style.bottom = 'auto';
        el.style.margin = '0';
        LOG('Позиция применена:', x, y, force ? '(force)' : '');
    }

    function findHandleArea(dialog) {
        return dialog.querySelector('.ui-dialog-buttonpane');
    }

    function makeDraggable(el) {
        if (el.dataset.dragWidgetDone) return;
        el.dataset.dragWidgetDone = '1';

        applySavedPos(el, true);
        [50, 150, 300, 600, 1000, 1500].forEach(d => setTimeout(() => applySavedPos(el, true), d));

        let dragging = false, offsetX = 0, offsetY = 0;
        let saveTimer = null;

        // ★ Только классы, никаких inline-стилей у handle
        function setHandleClass(handle, on, dragging) {
            if (!handle) return;
            if (on) {
                handle.classList.add('drag-widget-handle');
                if (dragging) handle.classList.add('drag-widget-dragging');
            } else {
                handle.classList.remove('drag-widget-handle');
                handle.classList.remove('drag-widget-dragging');
            }
        }

        function updateHover(e) {
            if (dragging) return;
            const handle = findHandleArea(el);
            if (!handle) return;

            const inHandle = handle.contains(e.target);
            const inButton = e.target.closest('button, a, input, textarea, select');

            if (inHandle && !inButton) {
                setHandleClass(handle, true, false);
            } else {
                setHandleClass(handle, false, false);
            }
        }

        function onDown(e) {
            const handle = findHandleArea(el);
            if (!handle) return;
            if (!handle.contains(e.target)) return;
            if (e.target.closest('button, a, input, textarea, select')) return;

            dragging = true;
            setHandleClass(handle, true, true);

            const r = el.getBoundingClientRect();
            offsetX = e.clientX - r.left;
            offsetY = e.clientY - r.top;

            el.style.zIndex = '999999';

            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
            e.preventDefault();
        }

        function onMove(e) {
            if (!dragging) return;

            let x = e.clientX - offsetX;
            let y = e.clientY - offsetY;

            const w = el.offsetWidth;
            x = Math.max(0, Math.min(x, window.innerWidth - w));
            y = Math.max(0, y);

            el.style.left = x + 'px';
            el.style.top  = y + 'px';

            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => savePos(Math.round(x), Math.round(y)), 150);
        }

        function onUp() {
            if (!dragging) return;
            dragging = false;

            const handle = findHandleArea(el);
            if (handle) setHandleClass(handle, false, false);

            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);

            let x = parseFloat(el.style.left);
            let y = parseFloat(el.style.top);
            if (Number.isNaN(x)) x = 0;
            if (Number.isNaN(y)) y = 0;

            if (handle) {
                const hr = handle.getBoundingClientRect();
                const over = hr.bottom - window.innerHeight;
                if (over > 0) y -= over;
            }

            if (x + el.offsetWidth > window.innerWidth) x = window.innerWidth - el.offsetWidth;
            if (x < 0) x = 0;
            if (y < 0) y = 0;

            el.style.left = x + 'px';
            el.style.top  = y + 'px';

            savePos(Math.round(x), Math.round(y));
            LOG('Позиция сохранена:', Math.round(x), Math.round(y));
        }

        el.addEventListener('mousedown', onDown);
        el.addEventListener('mousemove', updateHover);

        const styleObserver = new MutationObserver(() => {
            if (!dragging) applySavedPos(el, false);
        });
        styleObserver.observe(el, { attributes: true, attributeFilter: ['style'] });

        LOG('Готово к перетаскиванию (за нижнюю строку):', el.className);
    }

    function scan() {
        document.querySelectorAll('.ui-dialog').forEach(el => {
            makeDraggable(el);
        });
    }

    const observer = new MutationObserver(scan);
    observer.observe(document.body, { childList: true, subtree: true });

    scan();
    setTimeout(scan, 2000);
    setTimeout(scan, 5000);

    window.__resetPos = () => {
        try { GM_setValue(STORAGE_KEY, ''); LOG('Позиция сброшена'); } catch (e) {}
    };

    LOG('Скрипт v20 запущен');
})();
