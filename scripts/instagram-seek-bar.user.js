// ==UserScript==
// @name         Instagram Seek Bar – scrub through reels and videos
// @icon         https://www.google.com/s2/favicons?sz=64&domain=instagram.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-25
// @description  Adds a progress bar to Instagram reels and videos that you can click or drag to jump to any moment.
// @match        https://www.instagram.com/*
// @run-at       document-idle
// @grant        GM_addStyle
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/instagram-seek-bar.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/instagram-seek-bar.user.js
// ==/UserScript==

(function () {
  'use strict';

  const MIN_WIDTH = 200; // skip thumbnails and tiny previews
  const KEY_STEP = 5; // seconds per arrow key press while the bar is focused
  const bars = new WeakMap(); // video -> bar

  GM_addStyle(`
    .msb-bar {
      position: absolute; left: 0; right: 0; bottom: 0; height: 14px; z-index: 2;
      cursor: pointer; touch-action: none; user-select: none; outline: none;
      --msb-played: 0; --msb-hover: 0;
    }
    .msb-track {
      position: absolute; left: 0; right: 0; bottom: 0; height: 3px; overflow: hidden;
      background: rgba(255, 255, 255, .3); transition: height .1s ease;
    }
    .msb-fill {
      position: absolute; inset: 0; background: #fff;
      transform: scaleX(var(--msb-played)); transform-origin: 0 50%;
    }
    .msb-knob {
      position: absolute; bottom: -3px; left: clamp(6px, calc(var(--msb-played) * 100%), calc(100% - 6px));
      width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; background: #fff;
      box-shadow: 0 0 4px rgba(0, 0, 0, .35); transform: scale(0); transition: transform .1s ease;
    }
    .msb-time {
      position: absolute; bottom: 20px; left: clamp(44px, calc(var(--msb-hover) * 100%), calc(100% - 44px));
      transform: translateX(-50%); padding: 6px 10px; border-radius: 8px;
      background: rgba(38, 38, 38, .9); color: #fff; white-space: nowrap; pointer-events: none;
      font: 600 12px/16px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-variant-numeric: tabular-nums; opacity: 0; transition: opacity .1s ease;
    }
    .msb-bar:hover .msb-track, .msb-bar:focus-visible .msb-track, .msb-bar.msb-drag .msb-track { height: 6px; }
    .msb-bar:hover .msb-knob, .msb-bar:focus-visible .msb-knob, .msb-bar.msb-drag .msb-knob { transform: none; }
    .msb-bar:hover .msb-time, .msb-bar.msb-drag .msb-time { opacity: 1; }
  `);

  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

  function formatTime(seconds) {
    const s = Math.floor(seconds);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  }

  // Stories already have their own progress segments. Links are grid previews,
  // except in the feed, where a whole post's video can sit inside a link.
  function wantsBar(video) {
    return (
      video.isConnected &&
      !video.controls &&
      Number.isFinite(video.duration) &&
      video.duration > 0 &&
      video.offsetWidth >= MIN_WIDTH &&
      !location.pathname.startsWith('/stories/') &&
      (!video.closest('a') || !!video.closest('article'))
    );
  }

  // The outermost positioned wrapper that is exactly as big as the video. It
  // holds Instagram's click-to-pause layer too, so the bar can sit above it.
  function findHost(video) {
    const box = video.getBoundingClientRect();
    let host = null;
    for (let el = video.parentElement; el && el !== document.body; el = el.parentElement) {
      const r = el.getBoundingClientRect();
      const sameBox =
        Math.abs(r.left - box.left) < 2 &&
        Math.abs(r.top - box.top) < 2 &&
        Math.abs(r.width - box.width) < 2 &&
        Math.abs(r.height - box.height) < 2;
      if (!sameBox) break;
      if (getComputedStyle(el).position !== 'static') host = el;
    }
    return host;
  }

  function createBar(video) {
    const make = (name, parent) => {
      const el = document.createElement('div');
      el.className = `msb-${name}`;
      if (parent) parent.append(el);
      return el;
    };
    const el = make('bar');
    make('fill', make('track', el));
    make('knob', el);
    const time = make('time', el);
    el.tabIndex = 0;
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-label', 'Seek');
    el.setAttribute('aria-valuemin', '0');

    let dragging = false;
    let target = null; // where the drag points to, in seconds
    let frame = 0;

    const render = () => {
      const { duration } = video;
      if (!(duration > 0)) return;
      const now = target ?? video.currentTime;
      el.style.setProperty('--msb-played', clamp(now / duration, 0, 1));
      const second = String(Math.floor(now));
      if (el.getAttribute('aria-valuenow') !== second) {
        el.setAttribute('aria-valuemax', String(Math.floor(duration)));
        el.setAttribute('aria-valuenow', second);
        el.setAttribute('aria-valuetext', `${formatTime(now)} / ${formatTime(duration)}`);
      }
    };

    // Redraw every frame only while the video plays, so the line moves smoothly.
    const tick = () => {
      frame = 0;
      render();
      if (!video.paused && el.isConnected) frame = requestAnimationFrame(tick);
    };
    const refresh = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };

    const pointAt = (event) => {
      const box = el.getBoundingClientRect();
      const ratio = clamp((event.clientX - box.left) / box.width, 0, 1);
      el.style.setProperty('--msb-hover', ratio);
      time.textContent = `${formatTime(ratio * video.duration)} / ${formatTime(video.duration)}`;
      // Stay just short of the end, or the video would loop back to the start.
      return Math.min(ratio * video.duration, Math.max(0, video.duration - 0.1));
    };

    // One seek at a time: the next one starts when the browser finishes the last.
    const seek = () => {
      if (target !== null && !video.seeking) video.currentTime = target;
    };

    el.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      dragging = true;
      el.setPointerCapture(event.pointerId);
      el.classList.add('msb-drag');
      target = pointAt(event);
      seek();
      refresh();
    });
    el.addEventListener('pointermove', (event) => {
      const at = pointAt(event);
      if (!dragging) return;
      target = at;
      seek();
      refresh();
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove('msb-drag');
      if (target !== null) video.currentTime = target;
      target = null;
      refresh();
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    el.addEventListener('lostpointercapture', endDrag);

    el.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: -KEY_STEP, ArrowRight: KEY_STEP }[event.key];
      if (!step) return;
      event.preventDefault();
      event.stopPropagation();
      video.currentTime = clamp(video.currentTime + step, 0, Math.max(0, video.duration - 0.1));
    });

    // Keep the mouse from focusing the bar, so Instagram's shortcuts still work.
    el.addEventListener('mousedown', (event) => event.preventDefault());
    // Some feed videos sit inside a link to the reel; don't follow it.
    el.addEventListener('click', (event) => event.preventDefault());
    // Instagram must not see these, or a click on the bar would also pause.
    for (const type of [
      'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick',
      'touchstart', 'touchmove', 'touchend',
    ]) {
      el.addEventListener(type, (event) => event.stopPropagation(), { passive: true });
    }

    video.addEventListener('seeked', () => {
      if (dragging && target !== null && Math.abs(video.currentTime - target) > 0.25) seek();
      refresh();
    });
    for (const type of ['play', 'pause', 'seeking', 'durationchange']) {
      video.addEventListener(type, refresh);
    }

    return { el, refresh };
  }

  function update(video) {
    let bar = bars.get(video);
    if (!wantsBar(video)) {
      bar?.el.remove();
      return;
    }
    if (bar?.el.isConnected && bar.el.parentElement.contains(video)) return;
    const host = findHost(video);
    if (!host) return;
    if (!bar) {
      bar = createBar(video);
      bars.set(video, bar);
    }
    host.append(bar.el);
    bar.refresh();
  }

  // Media events don't bubble, but they can be captured from the document, so
  // every video is picked up as it loads or plays, without watching the DOM.
  for (const type of ['loadedmetadata', 'playing', 'timeupdate']) {
    document.addEventListener(
      type,
      (event) => {
        if (event.target instanceof HTMLVideoElement) update(event.target);
      },
      true,
    );
  }
  document.querySelectorAll('video').forEach(update);
})();
