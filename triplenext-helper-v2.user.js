// ==UserScript==
// @name         Поворот на 180 
// @namespace    https://tngadmin.triplenext.net/
// @version      6.4.2
// @description  Макрос + кнопка в правом верхнем углу модального окна
// @match        https://tngadmin.triplenext.net/Admin/CompareBag/EditBag/*
// @grant        none
// @run-at       document-start
// @updateURL    https://raw.githubusercontent.com/aleksandrrybak1969-a11y/-my-userscripts/main/triplenext-helper-v2.user.js
// @downloadURL  https://raw.githubusercontent.com/aleksandrrybak1969-a11y/-my-userscripts/main/triplenext-helper-v2.user.js
// ==/UserScript==

(function() {
    'use strict';

    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    // --- 1. Безусловный перехват системных окон ---
    window.alert = function(msg) {
        console.log('[alert перехвачен]', msg);
    };
    window.confirm = function(msg) {
        console.log('[confirm перехвачен]', msg);
        return true;
    };
    window.prompt = function(msg) {
        console.log('[prompt перехвачен]', msg);
        return '';
    };

    // --- 2. Точечная чистка серого квадрата imgAreaSelect ---
    function hideImgAreaSelect() {
        document.querySelectorAll(
            '.imgareaselect-outer, .imgareaselect-border1, .imgareaselect-border2, .imgareaselect-border3, .imgareaselect-border4'
        ).forEach(el => {
            el.style.display = 'none';
            el.style.visibility = 'hidden';
            el.style.pointerEvents = 'none';
        });
    }

    const DELAY_ROTATE = 450;
    const DELAY_BTN = 250;
    const WAIT_MS = 8000;
    const POLL_MS = 50;

    async function waitFor(selector, timeout = WAIT_MS) {
        const start = Date.now();
        while (Date.now() - start < timeout) {
            const el = document.querySelector(selector);
            if (el && el.offsetParent !== null) return el;
            await sleep(POLL_MS);
        }
        return null;
    }

    function clickEl(el) {
        const target = el.closest('button, a, [role="button"]') || el;
        target.click();
        return target;
    }

    async function run() {
        console.log('[macro] === СТАРТ ===');
        const btn = document.getElementById('tng-macro-btn');
        if (btn) { btn.disabled = true; btn.textContent = '⏳...'; }

        try {
            console.log('[macro] 1/8 Rotate...');
            let el = await waitFor('i.tng-rotate-image-icon');
            if (!el) { console.warn('[macro] 1/8 не найдена'); return; }
            clickEl(el);
            await sleep(DELAY_ROTATE);

            console.log('[macro] 2/8 Rotate 180...');
            el = await waitFor('a.tng-rotate-image-icon-180');
            if (!el) { console.warn('[macro] 2/8 не найдена'); return; }
            clickEl(el);
            await sleep(DELAY_ROTATE);

            console.log('[macro] 3/8 Save image...');
            el = await waitFor('a.save-img-btn.tng-save-img-icon');
            if (!el) { console.warn('[macro] 3/8 не найдена'); return; }
            clickEl(el);
            await sleep(DELAY_ROTATE);

            console.log('[macro] 4/8 Simple Editor...');
            el = await waitFor('#btn-use-simple-editor');
            if (!el) { console.warn('[macro] 4/8 не найдена'); return; }
            el.click();
            await sleep(DELAY_BTN);

            console.log('[macro] 5/8 Auto Crop...');
            el = await waitFor('#btn-trim-product-image');
            if (!el) { console.warn('[macro] 5/8 не найдена'); return; }
            el.click();
            await sleep(DELAY_BTN);

            console.log('[macro] 6/8 Custom Editor...');
            el = await waitFor('#btn-use-custom-editor');
            if (!el) { console.warn('[macro] 6/8 не найдена'); return; }
            el.click();
            await sleep(DELAY_BTN);

            console.log('[macro] 7/8 Ruler...');
            el = await waitFor('i.tng-ruler-icon');
            if (!el) { console.warn('[macro] 7/8 не найдена'); return; }
            clickEl(el);
            await sleep(DELAY_BTN);

            console.log('[macro] 8/8 Remove measures...');
            el = await waitFor('#clearAll');
            if (!el) { console.warn('[macro] 8/8 не найдена'); return; }
            el.click();

            console.log('[macro] === ГОТОВО ===');
        } catch (err) {
            console.error('[macro] ОШИБКА:', err);
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = 'Поворот на 180'; }
            hideImgAreaSelect();
            setTimeout(hideImgAreaSelect, 300);
            setTimeout(hideImgAreaSelect, 1000);
            setTimeout(hideImgAreaSelect, 2500);
        }
    }

    // --- Поиск модального окна (контейнера редактора) ---
    function findModalHost() {
        const canvas = document.getElementById('canvas');
        if (!canvas) return null;

        // 1) Ищем ближайший предок с fixed/absolute позиционированием — обычно это модалка
        let p = canvas.parentElement;
        while (p && p !== document.body) {
            const cs = getComputedStyle(p);
            if (cs.position === 'fixed' || cs.position === 'absolute') {
                return p;
            }
            p = p.parentElement;
        }

        // 2) Ищем по типовым селекторам модалок
        const modalSelectors = [
            '.modal.show', '.modal.in', '.modal-dialog', '.modal-content',
            '.ui-dialog', '.dialog', '.ant-modal', '.MuiDialog-root',
            '[role="dialog"]', '.fancybox-container'
        ];
        for (const sel of modalSelectors) {
            const m = document.querySelector(sel);
            if (m && m.offsetParent !== null) return m;
        }

        // 3) Fallback — родитель #canvas
        return canvas.parentElement || document.body;
    }

    // --- Кнопка в правом верхнем углу модального окна ---
    function addButton() {
        if (document.getElementById('tng-macro-btn')) return;

        const host = findModalHost();
        if (!host) return;

        if (getComputedStyle(host).position === 'static') {
            host.style.position = 'relative';
        }

        let wrap = document.getElementById('tng-macro-wrap');
        if (!wrap) {
            wrap = document.createElement('div');
            wrap.id = 'tng-macro-wrap';
            wrap.style.cssText = `
                position: absolute;
                right: 8px;
                top: 8px;
                z-index: 1002;
                pointer-events: none;
            `;
            host.appendChild(wrap);
        }

        const btn = document.createElement('button');
        btn.id = 'tng-macro-btn';
        btn.type = 'button';
        btn.textContent = 'Поворот на 180';
        btn.style.cssText = `
            padding: 3px 10px;
            font-size: 12px;
            line-height: 1.4;
            background: #2563eb;
            color: #fff;
            border: none;
            border-radius: 4px;
            cursor: pointer;
            font-weight: 600;
            box-shadow: 0 2px 6px rgba(0,0,0,0.25);
            user-select: none;
            pointer-events: auto;
        `;

        btn.addEventListener('click', run);
        wrap.appendChild(btn);
        console.log('[macro] кнопка вставлена в правый верхний угол модального окна');
    }

    const tryAdd = () => {
        if (!document.getElementById('tng-macro-btn')) addButton();
    };

    tryAdd();
    document.addEventListener('DOMContentLoaded', tryAdd);
    setTimeout(tryAdd, 500);
    setTimeout(tryAdd, 1500);
    setTimeout(tryAdd, 3000);

    setInterval(tryAdd, 2000);
})();
