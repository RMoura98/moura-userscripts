// ==UserScript==
// @name         YouTube Notification Queue – "Add to queue" on notifications
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-19
// @description  Adds YouTube's "Add to queue" button to the videos in the notifications (bell) menu, so you can queue them without opening each one.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        none
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-notification-queue.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-notification-queue.user.js
// ==/UserScript==

(function () {
  'use strict';

  const MARK = 'data-moura-nq'; // set on notifications that already have the button
  const BTN_CLASS = 'moura-nq-btn';
  const STYLE_ID = 'moura-nq-style';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // YouTube's own "Add to queue" and checkmark icons (24px).
  const ICONS = {
    queue: 'M21 16h-7v-1h7v1zm0-5H9v1h12v-1zm0-4H3v1h18V7zm-11 8-7-4v8l7-4z',
    done: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2z',
  };

  // ---------------------------------------------------------------------------
  // Queueing: the same command YouTube's own "Add to queue" menu item sends
  // ---------------------------------------------------------------------------

  function queueCommand(videoId) {
    return {
      commandMetadata: { webCommandMetadata: { sendPost: true } },
      signalServiceEndpoint: {
        signal: 'CLIENT_SIGNAL',
        actions: [{
          addToPlaylistCommand: {
            openMiniplayer: true,
            videoId,
            listType: 'PLAYLIST_EDIT_LIST_TYPE_QUEUE',
            onCreateListCommand: {
              commandMetadata: { webCommandMetadata: { sendPost: true, apiUrl: '/youtubei/v1/playlist/create' } },
              createPlaylistServiceEndpoint: { videoIds: [videoId], params: 'CAQ%3D' },
            },
            videoIds: [videoId],
          },
        }],
      },
    };
  }

  // Hands the command to YouTube's app, which adds the video, opens the miniplayer queue and shows its toast.
  function addToQueue(videoId) {
    const app = document.querySelector('ytd-app');
    if (typeof app?.handleCommandWithCommandHandler !== 'function') {
      throw new Error('YouTube command handler not found.');
    }
    app.handleCommandWithCommandHandler(queueCommand(videoId), app);
  }

  /** Video id of a notification: /watch?v=ID or /shorts/ID; null for posts and other kinds. */
  function videoIdOf(notification) {
    const href = notification.querySelector('a.yt-simple-endpoint[href]')?.getAttribute('href');
    if (!href) return null;
    const url = new URL(href, location.origin);
    if (url.pathname === '/watch') return url.searchParams.get('v');
    const shorts = url.pathname.match(/^\/shorts\/([\w-]{11})/);
    return shorts ? shorts[1] : null;
  }

  // ---------------------------------------------------------------------------
  // UI: the small dark square YouTube shows on hovered thumbnails
  // ---------------------------------------------------------------------------

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      ytd-notification-renderer[${MARK}] .thumbnail-container { position: relative; }
      .${BTN_CLASS} {
        position: absolute; top: 2px; right: 2px; z-index: 2;
        width: 24px; height: 24px; padding: 2px; border: 0; border-radius: 4px;
        display: flex; align-items: center; justify-content: center; cursor: pointer;
        background: rgba(0, 0, 0, 0.8); color: #fff;
        opacity: 0; transition: opacity 0.1s;
      }
      ytd-notification-renderer:hover .${BTN_CLASS},
      .${BTN_CLASS}:focus-visible,
      .${BTN_CLASS}[data-done] { opacity: 1; }
      .${BTN_CLASS} svg { width: 20px; height: 20px; fill: currentColor; pointer-events: none; }
    `;
    document.head.appendChild(style);
  }

  // Built node by node: YouTube's Trusted Types policy blocks innerHTML.
  function buildButton(videoId) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = BTN_CLASS;
    btn.title = 'Add to queue';
    btn.setAttribute('aria-label', 'Add to queue');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', ICONS.queue);
    svg.appendChild(path);
    btn.appendChild(svg);

    // The whole notification is a link: keep presses on the button from opening the video.
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'tap']) btn.addEventListener(type, swallow, true);
    btn.addEventListener('click', (e) => {
      swallow(e);
      try {
        addToQueue(videoId);
        path.setAttribute('d', ICONS.done);
        btn.title = 'Added to queue';
        btn.setAttribute('aria-label', 'Added to queue');
        btn.setAttribute('data-done', '');
      } catch (err) {
        console.warn('[YouTube Notification Queue]', err);
      }
    }, true);
    return btn;
  }

  function decorate(notification) {
    const videoId = videoIdOf(notification);
    const thumb = notification.querySelector('.thumbnail-container');
    // Re-check when YouTube reuses the element for another notification.
    if (notification.getAttribute(MARK) === (videoId || '-')) return;
    notification.querySelector(`.${BTN_CLASS}`)?.remove();
    notification.setAttribute(MARK, videoId || '-');
    if (!videoId || !thumb) return;
    ensureStyle();
    thumb.appendChild(buildButton(videoId));
  }

  // The bell menu is rendered lazily and re-rendered when it reopens: check on DOM changes, once per frame.
  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      document.querySelectorAll('ytd-notification-renderer').forEach(decorate);
    });
  }

  schedule();
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
})();
