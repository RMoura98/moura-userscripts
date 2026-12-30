// ==UserScript==
// @name         Claude Browser Tag – see which Chrome you're in
// @icon         https://www.google.com/s2/favicons?sz=64&domain=claude.ai
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-30
// @description  Highlights the current browser when Claude asks which connected Chrome to use.
// @match        https://claude.ai/*
// @match        https://example.com/*
// @run-at       document-idle
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/claude-browser-tag.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/claude-browser-tag.user.js
// ==/UserScript==

(function () {
    'use strict';

    // The code is the four characters in "Browser 1333", saved per browser in Tampermonkey storage.
    const CODE_KEY = 'code';
    const HIGHLIGHT = 'browser-tag';
    const VALID_CODE = /^[0-9a-f]{4}$/;

    const getCode = () => GM_getValue(CODE_KEY, '');

    if (location.hostname === 'example.com') {
        tagFromLink();
        return;
    }

    GM_addStyle(`::highlight(${HIGHLIGHT}) { background-color: #c2410c; color: #fff; }`);

    GM_registerMenuCommand("Set this browser's code", () => {
        const value = window.prompt('The four characters after "Browser" when Claude asks (leave empty to disable):', getCode());
        if (value === null) return; // cancelled
        const code = value.trim().toLowerCase();
        if (code && !VALID_CODE.test(code)) {
            window.alert('The code should be four characters, 0-9 or a-f, such as 1333.');
            return;
        }
        GM_setValue(CODE_KEY, code);
        highlight();
    });

    // At most a few scans a second, since the page changes constantly while Claude replies.
    let timer = 0;
    new MutationObserver(() => {
        if (!timer) timer = setTimeout(highlight, 400);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
    highlight();

    // Uses the CSS Custom Highlight API, so the page's own elements are never changed.
    function highlight() {
        clearTimeout(timer);
        timer = 0;
        CSS.highlights.delete(HIGHLIGHT);
        const code = getCode();
        if (!code) return;

        const pattern = new RegExp(`\\bBrowser ${code}\\b`, 'gi');
        const ranges = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const node = walker.currentNode;
            for (const match of node.data.matchAll(pattern)) {
                const range = new Range();
                range.setStart(node, match.index);
                range.setEnd(node, match.index + match[0].length);
                ranges.push(range);
            }
        }
        if (ranges.length) CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges));
    }

    // https://example.com/#browser-tag=1333 sets the code, so Claude can do it for you.
    // It never replaces a different code, because any site could link there.
    function tagFromLink() {
        const wanted = new URLSearchParams(location.hash.slice(1)).get('browser-tag')?.toLowerCase();
        if (!wanted || !VALID_CODE.test(wanted)) return;

        const saved = getCode();
        if (!saved) GM_setValue(CODE_KEY, wanted);

        const box = document.createElement('div');
        box.id = 'browser-tag-result';
        box.style.cssText = 'position:fixed;inset:0;display:grid;place-items:center;padding:24px;' +
            'text-align:center;background:#fff;color:#1c1917;font:600 32px/1.3 system-ui;z-index:2147483647';
        box.textContent = saved && saved !== wanted
            ? `Not changed: this is already Browser ${saved}. Change it from the Tampermonkey menu on claude.ai.`
            : `This is Browser ${wanted}`;
        document.body.append(box);
    }
})();
