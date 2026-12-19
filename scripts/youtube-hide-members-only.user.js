// ==UserScript==
// @name         YouTube Hide Members-Only – hide "Members only" and "Members first" videos
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-19
// @description  Hides "Members only" and "Members first" videos from YouTube's home, subscriptions, channel pages, playlists and watch-page suggestions, with a menu toggle per place.
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-hide-members-only.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-hide-members-only.user.js
// ==/UserScript==

// Runs at document-start so the hiding CSS is in place before the first cards render (no flash of members-only videos).

(() => {
  'use strict';

  const ATTR = 'data-moura-hmo'; // on <html>: the places where hiding is on, space-separated
  const STYLE_ID = 'moura-hmo-style';

  // YouTube marks these videos with a "commerce" badge. Matching the badge's style class instead of its text
  // works in every language. Older and newer class names are both listed, plus the legacy renderer's class.
  const BADGE = [
    'badge-shape.ytBadgeShapeCommerce',
    'badge-shape.badge-shape-wiz--commerce',
    'badge-shape.yt-badge-shape--commerce',
    '.badge-style-type-members-only',
  ].join(', ');

  // A video card, whichever renderer YouTube uses on that page.
  const CARDS = [
    'ytd-rich-item-renderer',
    'ytd-video-renderer',
    'ytd-grid-video-renderer',
    'ytd-compact-video-renderer',
    'ytd-playlist-video-renderer',
    'yt-lockup-view-model',
  ];

  // Each place has its own toggle; all on by default.
  const PLACES = [
    { key: 'feeds', label: 'Home & Subscriptions', scope: 'ytd-browse:is([page-subtype="home"], [page-subtype="subscriptions"])' },
    { key: 'channels', label: 'Channel pages', scope: 'ytd-browse[page-subtype="channels"]' },
    { key: 'playlists', label: 'Playlists', scope: 'html:not([data-moura-hmo-uumo]) ytd-browse[page-subtype="playlist"]' },
    { key: 'watch', label: 'Watch page suggestions', scope: 'ytd-watch-flexy #secondary, ytd-watch-flexy #related' },
    { key: 'search', label: 'Search results', scope: 'ytd-search' },
  ];

  const enabled = (key) => GM_getValue(key, true);

  function buildCss() {
    return PLACES.map(({ key, scope }) => {
      const rules = CARDS.map((card) => `html[${ATTR}~="${key}"] :is(${scope}) ${card}:has(${BADGE})`);
      return `${rules.join(',\n')} { display: none !important; }`;
    }).join('\n');
  }

  function applyAttr() {
    const on = PLACES.filter((p) => enabled(p.key)).map((p) => p.key);
    document.documentElement.setAttribute(ATTR, on.join(' '));
  }

  // A channel's own "Members-only videos" playlist (list=UUMO…) is opened on purpose: never hide anything there.
  function markMembersPlaylist() {
    const list = new URLSearchParams(location.search).get('list') || '';
    document.documentElement.toggleAttribute('data-moura-hmo-uumo', list.startsWith('UUMO'));
  }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = buildCss();
    (document.head || document.documentElement).appendChild(style);
  }

  // ---------------- Tampermonkey menu: one toggle per place ----------------
  const menuIds = [];
  function registerMenu() {
    if (typeof GM_unregisterMenuCommand === 'function') menuIds.splice(0).forEach((id) => GM_unregisterMenuCommand(id));
    for (const { key, label } of PLACES) {
      menuIds.push(
        GM_registerMenuCommand(`${enabled(key) ? '✓' : '✗'} Hide on ${label}`, () => {
          GM_setValue(key, !enabled(key));
          applyAttr();
          registerMenu();
        })
      );
    }
  }

  applyAttr();
  markMembersPlaylist();
  injectStyle();
  registerMenu();

  // YouTube is a single-page app: re-check the playlist id after each in-page navigation.
  window.addEventListener('yt-navigate-finish', markMembersPlaylist);
  window.addEventListener('popstate', markMembersPlaylist);
  // <head> may not exist yet at document-start; make sure the style survives.
  document.addEventListener('DOMContentLoaded', injectStyle);
})();
