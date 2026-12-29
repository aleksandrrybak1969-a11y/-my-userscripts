// ==UserScript==
// @name         Поворот 180
// @namespace    https://tngadmin.triplenext.net/
// @version      7.1.1
// @description  Макрос + кнопка справа от блока кнопок поворота
// @match        https://tngadmin.triplenext.net/Admin/CompareBag/EditBag/*
// @match        https://yruleradmin.triplenext.net/Admin/CompareBag/EditBag/*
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
            if (btn) { btn.disabled = false; btn.textContent = 'Поворот 180'; }
            hideImgAreaSelect();
            setTimeout(hideImgAreaSelect, 300);
            setTimeout(hideImgAreaSelect, 1000);
            setTimeout(hideImgAreaSelect, 2500);
        }
    }

    // --- Кнопка справа от блока кнопок поворота ---
    function addMacroButton() {
        if (document.getElementById('tng-macro-btn')) return true;

        const anchor = document.getElementById('tm-rotation-ring-group');
        if (!anchor) return false;

        const btn = document.createElement('button');
        btn.id = 'tng-macro-btn';
        btn.type = 'button';
        btn.textContent = 'Поворот 180';
        btn.style.cssText = `
            position: absolute;
            z-index: 11;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            height: 22px;
            padding: 0 8px;
            margin: 0;
            font-size: 10px;
            font-weight: bold;
            font-family: Arial, sans-serif;
            line-height: 1;
            background: #2563eb;
            color: #fff;
            border: 2px solid #00B83F;
            border-radius: 10px;
            cursor: pointer;
            box-shadow: none;
            user-select: none;
            pointer-events: auto;
            white-space: nowrap;
            box-sizing: border-box;
            appearance: none;
            -webkit-appearance: none;
            vertical-align: middle;
            transition: filter 0.2s ease, transform 0.08s ease;
        `;

        btn.addEventListener('mouseenter', () => {
            btn.style.filter = 'brightness(1.15)';
            btn.style.transform = 'translateY(-1px)';
        });
        btn.addEventListener('mouseleave', () => {
            btn.style.filter = '';
            btn.style.transform = '';
        });
        btn.addEventListener('mousedown', () => {
            btn.style.filter = 'brightness(0.95)';
            btn.style.transform = 'translateY(0)';
        });
        btn.addEventListener('mouseup', () => {
            btn.style.filter = 'brightness(1.15)';
            btn.style.transform = 'translateY(-1px)';
        });

        btn.addEventListener('click', run);
        document.body.appendChild(btn);

        function positionButton() {
            const g = document.getElementById('tm-rotation-ring-group');
            if (!g) return;

            const gr = g.getBoundingClientRect();
            const br = btn.getBoundingClientRect();

            const left = gr.right + window.scrollX + 6;
            const top = gr.top + window.scrollY + (gr.height - br.height) / 2;

            btn.style.left = left + 'px';
            btn.style.top = top + 'px';
        }

        function schedule() {
            positionButton();
            setTimeout(positionButton, 50);
            setTimeout(positionButton, 200);
            setTimeout(positionButton, 400);
        }

        const mo = new MutationObserver(() => {
            schedule();
        });
        mo.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['style', 'class']
        });

        window.addEventListener('resize', schedule);
        window.addEventListener('scroll', schedule, true);

        schedule();
        console.log('[macro] кнопка поставлена справа от блока кнопок поворота');
        return true;
    }

    function tryAdd() {
        if (document.getElementById('tng-macro-btn')) return true;
        return addMacroButton();
    }

    if (!tryAdd()) {
        let tries = 0;
        const timer = setInterval(() => {
            tries++;
            if (tryAdd() || tries > 60) clearInterval(timer);
        }, 500);

        const mo = new MutationObserver(() => {
            if (tryAdd()) mo.disconnect();
        });
        mo.observe(document.body, { childList: true, subtree: true });
    }
})();
