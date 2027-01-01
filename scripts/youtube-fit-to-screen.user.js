// ==UserScript==
// @name         YouTube Fit to Screen – fill the player, no black bars
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2027-01-01
// @description  Adds a "Fill screen" button to the YouTube player that zooms the video to fill the player (cropping the edges), so there are no black bars in full screen. Only in full screen; also toggles with the Z key.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/dom.js#sha256=CbkWQmvNSp3Dg/5//xp0xRbqwYgx1Qj7xrcoi05dO5s=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/page.js#sha256=NkVkfmdttBMY2s4XZP7n9bZCu69NCoq4VJlw5x7m7Fw=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/f00cd9768a860bd228d8487a488ee841b4321234/lib/youtube-player-button.js#sha256=w+n+9NJMN2kNUyhn4bX6xbKlt7SKKtd+n5VBjVB6rv0=
// @grant        GM_getValue
// @grant        GM_setValue
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-fit-to-screen.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-fit-to-screen.user.js
// ==/UserScript==

(function () {
  'use strict';

  const { svgIcon } = MouraDom;
  const { watchPage } = MouraPage;
  const { buildPlayerButton } = MouraYouTubePlayerButton;

  const ON_CLASS = 'moura-fill'; // on #movie_player while filling
  const BTN_CLASS = 'moura-fill-button';
  const STYLE_ID = 'moura-fill-style';
  const KEY = 'z';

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

  const labelText = () => (filling ? 'Fit to player' : 'Fill screen');

  function apply() {
    player()?.classList.toggle(ON_CLASS, filling);
    const btn = fill.button;
    btn.setAttribute('aria-pressed', String(filling));
    btn.setAttribute('aria-label', `${labelText()} (${KEY})`);
    btn.querySelector('path').setAttribute('d', filling ? ICONS.fill : ICONS.fit);
  }

  function toggle() {
    filling = !filling;
    GM_setValue('fill', filling);
    apply();
    fill.refresh();
  }

  const fill = buildPlayerButton({
    className: BTN_CLASS, icon: svgIcon(ICONS.fit, { width: '24', height: '24', fill: 'white' }), label: labelText, shortcut: KEY.toUpperCase(), onclick: toggle,
  });
  fill.button.setAttribute('aria-keyshortcuts', KEY);

  // Goes right before the theater-mode button, like the player's other view controls.
  function ensureButton() {
    const p = player();
    const size = p?.querySelector('.ytp-right-controls .ytp-size-button');
    if (!size) return;
    if (size.previousElementSibling !== fill.button) size.before(fill.button);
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
  const schedule = watchPage(ensureButton);
  window.addEventListener('yt-navigate-finish', schedule);
})();
