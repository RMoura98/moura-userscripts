// ==UserScript==
// @name         YouTube Hide Shorts Remix – no Remix button on Shorts
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-24
// @description  Hides the Remix button from the action bar next to YouTube Shorts.
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-hide-shorts-remix.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-hide-shorts-remix.user.js
// ==/UserScript==

// Runs at document-start so the hiding CSS is in place before the first Short renders (no flash of the button).

(() => {
  'use strict';

  const STYLE_ID = 'moura-hsr-style';

  // The button has no class or id of its own. Its icon is the same in every language, so match the start of the
  // icon's path; the English label is a fallback in case YouTube redraws the icon.
  const REMIX = ['path[d^="M10.564 1.095a11 11 0 00-9.189 8.058"]', 'button[aria-label="Remix"]'].join(', ');

  const CSS = `reel-action-bar-view-model > :has(${REMIX}) { display: none !important; }`;

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  injectStyle();
  // <head> may not exist yet at document-start; make sure the style survives.
  document.addEventListener('DOMContentLoaded', injectStyle);
})();
