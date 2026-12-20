// ==UserScript==
// @name         YouTube Fit to Screen – fill the player, no black bars
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-20.1
// @description  Adds a "Fill screen" button to the YouTube player that zooms the video to fill the player (cropping the edges), so there are no black bars in full screen. Only in full screen; also toggles with the Z key.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-fit-to-screen.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-fit-to-screen.user.js
// ==/UserScript==

(function () {
  'use strict';

  const ON_CLASS = 'moura-fill'; // on #movie_player while filling
  const BTN_CLASS = 'moura-fill-button';
  const STYLE_ID = 'moura-fill-style';
  const KEY = 'z';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // 24px icons drawn to match the player's own: corners with the picture inside, small when fitting, full when filling.
  const CORNERS = 'M17 4h3a2 2 0 0 1 2 2v2h-2V6h-3V4ZM4 8V6h3V4H4a2 2 0 0 0-2 2v2h2Zm16 8v2h-3v2h3a2 2 0 0 0 2-2v-2h-2ZM7 18H4v-2H2v2a2 2 0 0 0 2 2h3v-2Z';
  const ICONS = {
    fit: CORNERS + 'M8 8h8v8H8V8Z',
    fill: CORNERS + 'M5 7h14v10H5V7Z',
  };

  let filling = GM_getValue('fill', false);

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    // The video sits in a zero-height container and gets its size and offset as inline styles from the player;
    // while filling, stretch it over the whole player and let object-fit crop the edges instead.
    // Only in full screen: outside it the button is hidden and the video fits as usual.
    style.textContent = `
      #movie_player:not(.ytp-fullscreen) .${BTN_CLASS} { display: none !important; }
      #movie_player.ytp-fullscreen.${ON_CLASS}:not(.ended-mode) .html5-video-container { position: absolute; inset: 0; }
      #movie_player.ytp-fullscreen.${ON_CLASS}:not(.ended-mode) video.html5-main-video {
        left: 0 !important; top: 0 !important;
        width: 100% !important; height: 100% !important;
        object-fit: cover !important;
      }
    `;
    document.head.appendChild(style);
  }

  const player = () => document.getElementById('movie_player');

  function apply() {
    player()?.classList.toggle(ON_CLASS, filling);
    const btn = document.querySelector(`.${BTN_CLASS}`);
    if (!btn) return;
    const label = filling ? `Fit to player (${KEY})` : `Fill screen (${KEY})`;
    btn.setAttribute('aria-pressed', String(filling));
    btn.setAttribute('aria-label', label);
    btn.setAttribute('data-tooltip-title', label);
    btn.setAttribute('data-title-no-tooltip', filling ? 'Fit to player' : 'Fill screen');
    btn.querySelector('path').setAttribute('d', filling ? ICONS.fill : ICONS.fit);
  }

  function toggle() {
    filling = !filling;
    GM_setValue('fill', filling);
    apply();
  }

  // Built node by node: YouTube's Trusted Types policy blocks innerHTML. The player's own buttons
  // show their tooltip from data-tooltip-title, so ours gets the same native tooltip.
  function buildButton() {
    const btn = document.createElement('button');
    btn.className = `ytp-button ${BTN_CLASS}`;
    btn.setAttribute('aria-keyshortcuts', KEY);
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '24');
    svg.setAttribute('height', '24');
    svg.setAttribute('fill', 'none');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('fill', 'white');
    svg.appendChild(path);
    btn.appendChild(svg);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggle();
    });
    return btn;
  }

  // Goes right before the theater-mode button, like the player's other view controls.
  function ensureButton() {
    const p = player();
    const size = p?.querySelector('.ytp-right-controls .ytp-size-button');
    if (!size) return;
    if (!p.querySelector(`.${BTN_CLASS}`)) size.before(buildButton());
    apply();
  }

  // Z toggles, unless you're typing somewhere.
  document.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== KEY || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const t = e.target;
    if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (!player()?.classList.contains('ytp-fullscreen') || location.pathname !== '/watch') return;
    toggle();
  }, true);

  ensureStyle();
  // The player is built once and kept across in-page navigation; re-check after each navigation and as it renders.
  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; ensureButton(); });
  };
  window.addEventListener('yt-navigate-finish', schedule);
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  schedule();
})();
