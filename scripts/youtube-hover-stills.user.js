// ==UserScript==
// @name         YouTube Hover Stills – still frames instead of autoplay on hover
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-19
// @description  Stops YouTube from playing videos when you hover their thumbnails and shows still frames from across the video instead, like YouTube used to.
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-hover-stills.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-hover-stills.user.js
// ==/UserScript==

// Runs at document-start so the hover player is hidden before the first hover.

(function () {
  'use strict';

  const PREFIX = 'moura-hs';
  const DELAY_MS = 350; // hover this long before the stills start, so passing over a card doesn't flash them
  const FRAME_MS = 900; // time on each still
  const FRAMES = 3; // YouTube stores three stills per video, from early, middle and late in it

  // ---------------------------------------------------------------------------
  // Turn off YouTube's hover playback
  // ---------------------------------------------------------------------------

  const style = document.createElement('style');
  style.textContent = `
    ytd-video-preview, #video-preview { display: none !important; }
    ytd-thumbnail { position: relative; }

    .${PREFIX}-stills {
      position: absolute; inset: 0; z-index: 1; pointer-events: none;
      border-radius: inherit; overflow: hidden;
      background: #000 center / cover no-repeat;
      opacity: 0; transition: opacity 0.15s;
    }
    .${PREFIX}-stills[data-on] { opacity: 1; }
    /* Three short segments at the bottom, like story progress: which still is showing. */
    .${PREFIX}-bars {
      position: absolute; left: 8px; right: 8px; bottom: 6px;
      display: flex; gap: 4px;
    }
    .${PREFIX}-bars span {
      flex: 1; height: 3px; border-radius: 2px; background: rgba(255, 255, 255, 0.35);
    }
    .${PREFIX}-bars span[data-on] { background: #fff; }
  `;
  (document.head || document.documentElement).appendChild(style);

  // The hover player is hidden, but would still play (and download) behind the scenes: pause it.
  document.addEventListener('playing', (e) => {
    const video = e.target;
    if (video instanceof HTMLVideoElement && video.closest('ytd-video-preview, #video-preview')) video.pause();
  }, true);

  // ---------------------------------------------------------------------------
  // Stills
  // ---------------------------------------------------------------------------

  // The 720p stills (maxres1-3) exist for HD videos; YouTube serves a 120px placeholder when one is
  // missing, so fall back to the 320px ones (mq1-3), which every video has.
  const cache = new Map(); // videoId -> Promise<string[]>
  function stillsFor(videoId) {
    if (!cache.has(videoId)) {
      const load = (name) => new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img.naturalWidth > 120 ? img.src : null);
        img.onerror = () => resolve(null);
        img.src = `https://i.ytimg.com/vi/${videoId}/${name}.jpg`;
      });
      cache.set(videoId, (async () => {
        const urls = [];
        for (let n = 1; n <= FRAMES; n++) urls.push((await load(`maxres${n}`)) || (await load(`mq${n}`)));
        return urls.filter(Boolean);
      })());
    }
    return cache.get(videoId);
  }

  function videoIdOf(thumb) {
    const link = thumb.closest('a[href]') || thumb.querySelector('a[href]') ||
      thumb.closest('yt-lockup-view-model, ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer')
        ?.querySelector('a[href*="/watch?v="]');
    const href = link?.getAttribute('href') || '';
    if (!href.startsWith('/watch')) return null; // Shorts, playlists, channels: leave alone
    return new URL(href, location.origin).searchParams.get('v');
  }

  let active = null; // { thumb, overlay, timer, startTimer }

  function stop() {
    if (!active) return;
    clearTimeout(active.startTimer);
    clearInterval(active.timer);
    active.overlay?.remove();
    active = null;
  }

  function start(thumb) {
    const videoId = videoIdOf(thumb);
    if (!videoId) return;
    const session = { thumb };
    active = session;
    session.startTimer = setTimeout(async () => {
      const urls = await stillsFor(videoId);
      if (active !== session || !urls.length) return;

      const overlay = document.createElement('div');
      overlay.className = `${PREFIX}-stills`;
      const bars = document.createElement('div');
      bars.className = `${PREFIX}-bars`;
      const segments = urls.map(() => bars.appendChild(document.createElement('span')));
      if (urls.length > 1) overlay.appendChild(bars);
      thumb.appendChild(overlay);
      session.overlay = overlay;

      let i = 0;
      const show = () => {
        overlay.style.backgroundImage = `url("${urls[i]}")`;
        segments.forEach((s, n) => s.toggleAttribute('data-on', n === i));
        i = (i + 1) % urls.length;
      };
      show();
      requestAnimationFrame(() => overlay.setAttribute('data-on', ''));
      if (urls.length > 1) session.timer = setInterval(show, FRAME_MS);
    }, DELAY_MS);
  }

  const THUMBS = 'yt-thumbnail-view-model, ytd-thumbnail';

  document.addEventListener('pointerover', (e) => {
    const thumb = e.target instanceof Element ? e.target.closest(THUMBS) : null;
    if (thumb === active?.thumb) return;
    stop();
    if (thumb) start(thumb);
  }, true);

  // Leaving the window, or the page changing under the pointer, ends the stills too.
  document.addEventListener('mouseout', (e) => { if (!e.relatedTarget) stop(); });
  window.addEventListener('yt-navigate-start', stop);
})();
