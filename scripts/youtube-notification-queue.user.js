// ==UserScript==
// @name         YouTube Notification Queue – "Add to queue" on notifications and hover previews
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-24
// @description  Adds YouTube's "Add to queue" button to the videos in the notifications (bell) menu and to the hover previews in feeds (under the mute and captions buttons), so you can queue videos without opening them.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        unsafeWindow
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-notification-queue.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-notification-queue.user.js
// ==/UserScript==

(function () {
  'use strict';

  // YouTube's app object lives in the page; the script manager may run us in a separate world.
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  const MARK = 'data-moura-nq'; // set on notifications that already have the button
  const BTN_CLASS = 'moura-nq-btn';
  const PREVIEW_CLASS = 'moura-nq-preview';
  const STYLE_ID = 'moura-nq-style';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // YouTube's own "Add to queue" and checkmark icons (24px).
  const ICONS = {
    queue: 'M21 16h-7v-1h7v1zm0-5H9v1h12v-1zm0-4H3v1h18V7zm-11 8-7-4v8l7-4z',
    done: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2z',
  };

  // Each place has its own toggle in the Tampermonkey menu; both on by default.
  const PLACES = [
    { key: 'notifications', label: 'Notifications menu' },
    { key: 'previews', label: 'Hover previews' },
  ];
  const enabled = (key) => GM_getValue(key, true);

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
    const app = W.document.querySelector('ytd-app');
    if (typeof app?.handleCommandWithCommandHandler !== 'function') {
      throw new Error('YouTube command handler not found.');
    }
    // Built in the page's world so YouTube's code can read it.
    const command = W.JSON.parse(JSON.stringify(queueCommand(videoId)));
    app.handleCommandWithCommandHandler(command, app);
  }

  /** Video id from a /watch?v=ID or /shorts/ID link; null for posts and other kinds. */
  function videoIdFromHref(href) {
    if (!href) return null;
    const url = new URL(href, location.origin);
    if (url.pathname === '/watch') return url.searchParams.get('v');
    const shorts = url.pathname.match(/^\/shorts\/([\w-]{11})/);
    return shorts ? shorts[1] : null;
  }

  // ---------------------------------------------------------------------------
  // Shared button behaviour
  // ---------------------------------------------------------------------------

  function svgIcon(size) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', ICONS.queue);
    svg.appendChild(path);
    return svg;
  }

  function setDone(btn, done) {
    btn.querySelector('path').setAttribute('d', done ? ICONS.done : ICONS.queue);
    const label = done ? 'Added to queue' : 'Add to queue';
    btn.setAttribute('aria-label', label);
    btn.toggleAttribute('data-done', done);
  }

  // The small grey label YouTube shows under its own buttons, in the same place and style. The
  // text is the button's aria-label, read each time, so it follows changes.
  function addTooltip(btn) {
    let tip = null;
    let watcher = 0;
    const hide = () => {
      clearInterval(watcher);
      tip?.remove();
      tip = null;
    };
    const show = () => {
      hide();
      tip = document.createElement('div');
      tip.className = 'moura-tooltip';
      tip.setAttribute('aria-hidden', 'true');
      tip.textContent = btn.getAttribute('aria-label');
      tip.style.cssText = 'position:absolute;z-index:9999;padding:8px;border-radius:4px;background:#606060;color:#fff;' +
        'font:400 12px/18px Roboto,Arial,sans-serif;white-space:nowrap;opacity:.9;pointer-events:none';
      document.body.append(tip);
      const box = btn.getBoundingClientRect();
      const page = document.body.getBoundingClientRect();
      const room = document.documentElement.clientWidth - tip.offsetWidth - 8;
      const left = Math.max(8, Math.min(box.left + (box.width - tip.offsetWidth) / 2, room));
      const below = box.bottom + 16;
      const top = below + tip.offsetHeight <= innerHeight ? below : box.top - 16 - tip.offsetHeight;
      const offset = getComputedStyle(document.body).position === 'static'
        ? { left: -scrollX, top: -scrollY } : { left: page.left, top: page.top };
      tip.style.left = `${left - offset.left}px`;
      tip.style.top = `${top - offset.top}px`;
      tip.animate([{ opacity: 0 }, { opacity: 0.9 }], { duration: 150, easing: 'ease-in' });
      // YouTube can remove or hide the button without the pointer ever leaving it.
      watcher = setInterval(() => { if (!btn.getClientRects().length) hide(); }, 300);
    };
    btn.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') show(); });
    btn.addEventListener('pointerleave', hide);
    btn.addEventListener('focus', () => { if (btn.matches(':focus-visible')) show(); });
    btn.addEventListener('blur', hide);
    btn.addEventListener('click', hide);
  }

  // Notifications and previews are links: keep presses on the button from opening the video.
  function wire(btn, getVideoId) {
    btn.type = 'button';
    setDone(btn, false);
    addTooltip(btn);
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'tap']) btn.addEventListener(type, swallow, true);
    btn.addEventListener('click', (e) => {
      swallow(e);
      const videoId = getVideoId();
      if (!videoId) return;
      try {
        addToQueue(videoId);
        btn.dataset.videoId = videoId;
        setDone(btn, true);
      } catch (err) {
        console.warn('[YouTube Notification Queue]', err);
      }
    }, true);
  }

  // ---------------------------------------------------------------------------
  // Notifications menu: the small dark square YouTube shows on hovered thumbnails
  // ---------------------------------------------------------------------------

  function decorateNotification(notification) {
    const videoId = videoIdFromHref(notification.querySelector('a.yt-simple-endpoint[href]')?.getAttribute('href'));
    const thumb = notification.querySelector('.thumbnail-container');
    // Re-check when YouTube reuses the element for another notification.
    if (notification.getAttribute(MARK) === (videoId || '-')) return;
    notification.querySelector(`.${BTN_CLASS}`)?.remove();
    notification.setAttribute(MARK, videoId || '-');
    if (!videoId || !thumb) return;
    const btn = document.createElement('button');
    btn.className = BTN_CLASS;
    btn.appendChild(svgIcon(20));
    wire(btn, () => videoId);
    thumb.appendChild(btn);
  }

  // ---------------------------------------------------------------------------
  // Hover previews: a round button under YouTube's mute and captions buttons
  // ---------------------------------------------------------------------------

  /** The video playing in the shared preview element that holds these controls. */
  function previewVideoId(controls) {
    const preview = controls.closest('#video-preview, ytd-video-preview, [class*="VideoPreviewContainer"]') || document;
    const link = preview.querySelector('a[href*="/watch?v="], a[href^="/shorts/"]');
    return videoIdFromHref(link?.getAttribute('href'));
  }

  function decoratePreview(controls) {
    let wrap = controls.querySelector(`.${PREVIEW_CLASS}`);
    if (!wrap) {
      // Same markup as the mute/captions buttons, so YouTube's own styles apply.
      wrap = document.createElement('div');
      wrap.className = `ytInlinePlayerControlsTopRightControlsCircleButton ${PREVIEW_CLASS}`;
      const icon = document.createElement('div');
      icon.className = 'ytInlinePlayerControlsButtonIcon';
      const btn = document.createElement('button');
      btn.className = 'ytmMuteButtonButton';
      btn.appendChild(svgIcon(24));
      wire(btn, () => previewVideoId(controls));
      icon.appendChild(btn);
      wrap.appendChild(icon);
      controls.appendChild(wrap);
    }
    // The preview element is reused for every card: reset the check when it moves to another video.
    const btn = wrap.querySelector('button');
    if (btn.hasAttribute('data-done') && btn.dataset.videoId !== previewVideoId(controls)) setDone(btn, false);
  }

  // ---------------------------------------------------------------------------
  // Setup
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
      .${BTN_CLASS} svg, .${PREVIEW_CLASS} svg { fill: currentColor; pointer-events: none; }
      .${PREVIEW_CLASS} button { color: #fff; cursor: pointer; }
    `;
    document.head.appendChild(style);
  }

  function run() {
    if (enabled('notifications')) document.querySelectorAll('ytd-notification-renderer').forEach(decorateNotification);
    if (enabled('previews')) document.querySelectorAll('.ytInlinePlayerControlsTopRightControls').forEach(decoratePreview);
  }

  function removeAll() {
    document.querySelectorAll(`.${BTN_CLASS}, .${PREVIEW_CLASS}`).forEach((el) => el.remove());
    document.querySelectorAll(`[${MARK}]`).forEach((el) => el.removeAttribute(MARK));
  }

  const menuIds = [];
  function registerMenu() {
    if (typeof GM_unregisterMenuCommand === 'function') menuIds.splice(0).forEach((id) => GM_unregisterMenuCommand(id));
    for (const { key, label } of PLACES) {
      menuIds.push(GM_registerMenuCommand(`${enabled(key) ? '✓' : '✗'} Queue button on ${label}`, () => {
        GM_setValue(key, !enabled(key));
        removeAll();
        run();
        registerMenu();
      }));
    }
  }

  // Both the bell menu and the hover preview are rendered lazily and reused: check on DOM changes, once per frame.
  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      run();
    });
  }

  ensureStyle();
  registerMenu();
  schedule();
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
})();
