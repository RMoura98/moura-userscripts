// ==UserScript==
// @name         MAL Seasonal Tab Opener – open every seasonal anime at once
// @icon         https://www.google.com/s2/favicons?sz=64&domain=myanimelist.net
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-20.1
// @description  Adds "Open All Tabs" and "Open First Seasons" links to the MyAnimeList home page seasonal widget that open its anime in background tabs, inside the current Chrome tab group.
// @match        https://myanimelist.net/
// @match        https://myanimelist.net/?*
// @run-at       document-idle
// @grant        GM_openInTab
// @grant        GM_getValue
// @grant        GM_setValue
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/mal-seasonal-tab-opener.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/mal-seasonal-tab-opener.user.js
// ==/UserScript==

(function () {
    'use strict';

    const WIDGET = '.widget.seasonal.left';
    const targetHeader = document.querySelector(`${WIDGET} .widget-header span`);
    if (!targetHeader) return;

    // Relations that mean an entry continues something else (not a first season)
    const NOT_FIRST = /^(Prequel|Parent Story)$/i;
    const CACHE_KEY = 'firstSeasonCache'; // { [animeId]: true | false }
    const FETCH_GAP_MS = 350;

    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const animeId = url => (url.match(/\/anime\/(\d+)/) || [])[1];

    const getLinks = () => {
        const links = document.querySelectorAll(`${WIDGET} .js-widget-slide .btn-anime a.link`);
        return [...new Set(Array.from(links, a => a.href))];
    };

    // ---- First-season detection (cached, a sequel stays a sequel) ----

    const cache = GM_getValue(CACHE_KEY, {});

    const isFirstSeason = async (url) => {
        const id = animeId(url);
        if (id && id in cache) return cache[id];

        const html = await (await fetch(url, { credentials: 'include' })).text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const labels = Array.from(
            doc.querySelectorAll('.related-entries .relation, .related-entries .entries-table td:first-child'),
            el => el.textContent.replace(/\(.*?\)|:/g, '').replace(/\s+/g, ' ').trim()
        );
        const first = !labels.some(l => NOT_FIRST.test(l));
        if (id) {
            cache[id] = first;
            GM_setValue(CACHE_KEY, cache);
        }
        return first;
    };

    let checking = null;
    const classifyAll = () => {
        if (checking) return checking;
        checking = (async () => {
            const result = [];
            for (const url of getLinks()) {
                const cached = animeId(url) in cache;
                try {
                    if (await isFirstSeason(url)) result.push(url);
                } catch (err) {
                    console.warn('[MAL Seasonal Tab Opener] could not check', url, err);
                }
                if (!cached) await sleep(FETCH_GAP_MS);
            }
            return result;
        })();
        checking.finally(() => { checking = null; });
        return checking;
    };

    // ---- Opening tabs inside the current tab group ----

    // Chrome only adds a tab to the opener's group when the page itself opens it,
    // and its pop-up blocker allows one such tab per click. So the last URL is
    // opened by the page (joins the group, stays in the background), and the rest
    // go through GM_openInTab right after the current tab, i.e. between two grouped
    // tabs, which makes Chrome put them in the group too. Opened in reverse so the
    // tabs end up in the widget's order.
    const openFromPage = (url) => {
        const mac = /Mac/i.test(navigator.platform);
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        try {
            // No `view`: Tampermonkey's window is a sandbox proxy that MouseEvent rejects
            a.dispatchEvent(new MouseEvent('click', {
                bubbles: true, cancelable: true,
                ctrlKey: !mac, metaKey: mac,
            }));
            return true;
        } catch (err) {
            console.warn('[MAL Seasonal Tab Opener] page-opened tab failed, using GM_openInTab', err);
            return false;
        } finally {
            a.remove();
        }
    };

    const openTabs = async (urls) => {
        if (urls.length === 0) return;
        const last = urls[urls.length - 1];
        const rest = openFromPage(last) ? urls.slice(0, -1) : urls;
        await sleep(400); // let Chrome create (and group) that tab first
        rest.reverse().forEach(url => {
            GM_openInTab(url, { active: false, insert: true, setParent: true });
        });
    };

    // ---- UI: plain links next to "View More", sized like it ----

    const viewMore = targetHeader.querySelector('a');
    const linkFontSize = viewMore ? getComputedStyle(viewMore).fontSize : '11px';

    const makeLink = (text) => {
        const a = document.createElement('a');
        a.href = '#';
        a.textContent = text;
        a.style.cssText = `font-weight: normal; font-size: ${linkFontSize}; margin-right: 15px; cursor: pointer;`;
        return a;
    };

    const openAllBtn = makeLink('Open All Tabs');
    openAllBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const urls = getLinks();
        if (urls.length === 0) {
            alert('No anime links found!');
            return;
        }
        openTabs(urls);
    });

    const FIRST_LABEL = 'Open First Seasons';
    const openFirstBtn = makeLink(FIRST_LABEL);
    openFirstBtn.title = 'Opens only the anime with no prequel or parent story';
    openFirstBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        if (openFirstBtn.dataset.busy) return;
        openFirstBtn.dataset.busy = '1';
        openFirstBtn.textContent = 'Checking…';
        try {
            const urls = await classifyAll();
            if (urls.length === 0) {
                alert('No first seasons found!');
                return;
            }
            openTabs(urls);
        } finally {
            openFirstBtn.textContent = FIRST_LABEL;
            delete openFirstBtn.dataset.busy;
        }
    });

    // Order in the header: Open All Tabs · Open First Seasons · View More
    targetHeader.prepend(openAllBtn, openFirstBtn);

    // Check the entries in the background so the click is instant
    // (and still counts as a click when the first tab is opened).
    classifyAll();
})();
