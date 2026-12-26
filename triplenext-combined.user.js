// ==UserScript==
// @name         Авто-блокировка Additional Properties + дубль Source Url  + панель виджета
// @namespace    http://tampermonkey.net/
// @version      6.3
// @description  Перетаскиваемые диалоги + блокировка Additional Properties + кнопка Source Url рядом с блокировкой
// @match        *://tngadmin.triplenext.net/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/aleksandrrybak1969-a11y/-my-userscripts/main/triplenext-combined.user.js
// @downloadURL  https://raw.githubusercontent.com/aleksandrrybak1969-a11y/-my-userscripts/main/triplenext-combined.user.js
// ==/UserScript==

(function() {
    'use strict';

    const LOG = (...a) => console.log('[TM]', ...a);

    /* ============================================================
     *  СТИЛИ
     * ============================================================ */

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

        #tm-source-url-btn {
            display: inline-block;
            margin-left: 7mm;      /* отступ от 🔒 вправо */
            margin-right: 0;
            margin-top: 0;
            padding: 1px 6px;      /* компактнее, как 🔒 */
            font: 11px/1.1 sans-serif;
            border-radius: 3px;
            cursor: pointer;
            user-select: none;
            vertical-align: middle;
            white-space: nowrap;
            background: #2ecc71;
            color: #fff;
            text-decoration: none;
            border: 1px solid #27ae60;
            box-shadow: 0 1px 2px rgba(0,0,0,0.2);
        }
        #tm-source-url-btn:hover {
            background: #27ae60;
        }
    `);

    /* ============================================================
     *  ЧАСТЬ 1. Перетаскиваемый виджет (диалоги jQuery UI)
     * ============================================================ */

    const DRAG_STORAGE_KEY = 'dragWidget_compareBag_uidialog_v20';

    function savePos(x, y) {
        try { GM_setValue(DRAG_STORAGE_KEY, JSON.stringify({ x, y })); } catch (e) {}
    }
    function loadPos() {
        try {
            const raw = GM_getValue(DRAG_STORAGE_KEY, null);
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

    function scanDialogs() {
        document.querySelectorAll('.ui-dialog').forEach(el => {
            makeDraggable(el);
        });
    }

    /* ============================================================
     *  ЧАСТЬ 2. Блокировка Additional Properties
     * ============================================================ */

    const BTN_SEL = '#additionalPropertiesBtn';
    const EVENTS = ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend'];
    const BLOCK_STORAGE_KEY = 'tm_block_additional_props';

    let blocked = localStorage.getItem(BLOCK_STORAGE_KEY) !== 'false';

    function stop(e) {
        e.stopImmediatePropagation();
        e.preventDefault();
        e.stopPropagation();
    }

    function isInsideBtn(target) {
        return target && target.closest && target.closest(BTN_SEL);
    }

    EVENTS.forEach(evt => {
        document.addEventListener(evt, function(e) {
            if (blocked && isInsideBtn(e.target)) stop(e);
        }, true);
    });

    function attachBlock(el) {
        if (!el || el.dataset.__blocked) return;
        el.dataset.__blocked = '1';
        EVENTS.forEach(evt => el.addEventListener(evt, function(e) {
            if (blocked) stop(e);
        }, true));
    }

    function scanBlock() {
        document.querySelectorAll(BTN_SEL).forEach(attachBlock);
    }

    function createBlockButton() {
        if (document.getElementById('tm-block-toggle')) return;

        const anchor = document.querySelector(BTN_SEL);
        if (!anchor || !anchor.parentElement) return;

        const btn = document.createElement('span');
        btn.id = 'tm-block-toggle';
        btn.style.cssText = `
            display: inline-block;
            margin-right: 7mm;
            padding: 1px 4px;
            font: 11px/1.1 sans-serif;
            border-radius: 3px;
            cursor: pointer;
            user-select: none;
            vertical-align: middle;
            box-shadow: 0 1px 2px rgba(0,0,0,0.2);
            white-space: nowrap;
        `;

        function updateLook() {
            btn.textContent = blocked ? '🔒' : '🔓';
            btn.style.background = blocked ? '#d9534f' : '#5cb85c';
            btn.style.color = '#fff';
            btn.title = blocked
                ? 'Блокировка ВКЛ (клик — выключить)'
                : 'Блокировка ВЫКЛ (клик — включить)';
        }

        updateLook();

        EVENTS.forEach(evt => {
            btn.addEventListener(evt, function(e) {
                e.stopImmediatePropagation();
                e.stopPropagation();
                if (evt === 'click') {
                    blocked = !blocked;
                    localStorage.setItem(BLOCK_STORAGE_KEY, blocked ? 'true' : 'false');
                    updateLook();
                    LOG('Блокировка:', blocked ? 'ВКЛ' : 'ВЫКЛ');
                }
            }, true);
        });

        anchor.parentElement.insertBefore(btn, anchor);
    }

    /* ============================================================
     *  ЧАСТЬ 3. Source Url — кнопка рядом с блокировкой
     * ============================================================ */

    function findSourceLink() {
        const all = document.querySelectorAll('a, span, button');
        for (const el of all) {
            const t = (el.textContent || '').trim().toLowerCase();
            if (t === 'source url') return el;
        }
        return null;
    }

    function createSourceUrlButton() {
        if (document.getElementById('tm-source-url-btn')) return;

        const srcEl = findSourceLink();
        if (!srcEl) return;

        const href = srcEl.tagName === 'A' ? srcEl.href : null;

        const link = document.createElement('a');
        link.id = 'tm-source-url-btn';
        link.textContent = 'Source Url';
        link.target = '_blank';
        link.title = 'Source Url';

        if (href) {
            link.href = href;
        } else {
            link.href = '#';
            link.addEventListener('click', (e) => {
                e.preventDefault();
                srcEl.click();
            });
        }

        // Вставляем справа от 🔒 в той же строке.
        // Если 🔒 ещё нет — перед #additionalPropertiesBtn (🔒 потом встанет левее).
        const blockBtn = document.getElementById('tm-block-toggle');
        const anchor = blockBtn || document.querySelector(BTN_SEL);

        if (!anchor || !anchor.parentElement) return;

        if (blockBtn && blockBtn.parentElement === anchor.parentElement) {
            anchor.parentElement.insertBefore(link, blockBtn.nextSibling);
        } else {
            anchor.parentElement.insertBefore(link, anchor);
        }

        // Скрываем оригинальное поле ввода
        const row = srcEl.closest('tr') || srcEl.parentElement?.parentElement;
        if (row) {
            const input = row.querySelector('input');
            if (input) input.style.display = 'none';
        }

        LOG('Source Url кнопка вставлена справа от кнопки блокировки');
    }

    /* ============================================================
     *  ОБЩИЙ ЗАПУСК / НАБЛЮДАТЕЛЬ
     * ============================================================ */

    function scanAll() {
        scanDialogs();
        scanBlock();
        createBlockButton();
        createSourceUrlButton();
    }

    const observer = new MutationObserver(() => {
        scanAll();
    });
    observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class']
    });

    scanAll();
    setTimeout(scanAll, 2000);
    setTimeout(scanAll, 5000);

    // Сброс позиции виджета
    window.__resetPos = () => {
        try { GM_setValue(DRAG_STORAGE_KEY, ''); LOG('Позиция сброшена'); } catch (e) {}
    };

    LOG('Объединённый скрипт v6.2 запущен (drag widget + block additional props + Source Url рядом с блокировкой)');
})();
