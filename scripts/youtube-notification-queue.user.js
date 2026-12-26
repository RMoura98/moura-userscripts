// ==UserScript==
// @name         YouTube Notification Queue – "Add to queue" on notifications and hover previews
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-26
// @description  Adds YouTube's "Add to queue" button to the videos in the notifications (bell) menu and to the hover previews in feeds (under the mute and captions buttons), so you can queue videos without opening them.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/dom.js#sha256=CbkWQmvNSp3Dg/5//xp0xRbqwYgx1Qj7xrcoi05dO5s=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/page.js#sha256=NkVkfmdttBMY2s4XZP7n9bZCu69NCoq4VJlw5x7m7Fw=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/menu-toggles.js#sha256=wJ12kupgjDPXVrt4vFv+iRAB/pjuI6xjtNZMX+fRnX4=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/youtube-tooltip.js#sha256=YZjI6MwDxzPu0bn+gZbQsfC8Pq3gWj8ATiZp+6oRDxQ=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/d8c0f3d589f9fa283dd631f9b7a59ef2662fb612/lib/youtube-queue-button.js#sha256=RnepJbINO/FHkf1LzDdxTAMlWumaSqeH4l9irmTq6JY=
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

  const { videoIdFromHref, wire, decoratePreviews } = MouraYouTubeQueueButton;
  const { menuToggles } = MouraMenu;
  const { watchPage } = MouraPage;

  // YouTube's app object lives in the page; the script manager may run us in a separate world.
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  const MARK = 'data-moura-nq'; // set on notifications that already have the button
  const BTN_CLASS = 'moura-nq-btn';
  const PREVIEW_CLASS = 'moura-nq-preview';
  const STYLE_ID = 'moura-nq-style';

  // Each place has its own toggle in the Tampermonkey menu; both on by default.
  const enabled = menuToggles([
    { key: 'notifications', label: 'Queue button on Notifications menu', on: true },
    { key: 'previews', label: 'Queue button on Hover previews', on: true },
  ], () => {
    removeAll();
    run();
  });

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
    // The YouTube Queue userscript, if installed, takes the video into its synced queue instead.
    if (!document.dispatchEvent(new CustomEvent('moura-queue-add', { detail: videoId, cancelable: true }))) return;
    const app = W.document.querySelector('ytd-app');
    if (typeof app?.handleCommandWithCommandHandler !== 'function') {
      throw new Error('YouTube command handler not found.');
    }
    // Built in the page's world so YouTube's code can read it.
    const command = W.JSON.parse(JSON.stringify(queueCommand(videoId)));
    app.handleCommandWithCommandHandler(command, app);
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
    wire(btn, 20, () => videoId, addToQueue);
    thumb.appendChild(btn);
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
      .${BTN_CLASS} svg { fill: currentColor; pointer-events: none; }
    `;
    document.head.appendChild(style);
  }

  function run() {
    if (enabled('notifications')) document.querySelectorAll('ytd-notification-renderer').forEach(decorateNotification);
    if (enabled('previews')) decoratePreviews(PREVIEW_CLASS, addToQueue);
  }

  function removeAll() {
    document.querySelectorAll(`.${BTN_CLASS}, .${PREVIEW_CLASS}`).forEach((el) => el.remove());
    document.querySelectorAll(`[${MARK}]`).forEach((el) => el.removeAttribute(MARK));
  }

  // Both the bell menu and the hover preview are rendered lazily and reused, so check whenever the page changes.
  ensureStyle();
  watchPage(run);
})();
