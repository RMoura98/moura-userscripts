// ==UserScript==
// @name         YouTube Watch Later button – one-click save under the video
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-24
// @description  Adds a Watch Later button next to Save under YouTube videos that adds or removes the video in one click, without opening the playlist dialog.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        none
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-watch-later-button.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-watch-later-button.user.js
// ==/UserScript==

(function () {
  'use strict';

  const BTN_ID = 'moura-watch-later-btn';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    // Clock outline / solid clock with the hands cut out, like YouTube's like button states.
    off: 'M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19ZM12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16Z' +
      'M11.25 7v5.4l4.1 2.45.77-1.28-3.37-2.02V7Z',
    on: 'M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19Z' +
      'M11.25 7v5.4l4.1 2.45.77-1.28-3.37-2.02V7Z',
  };

  let currentId = null; // video the button currently describes
  let saved = false;
  let busy = false;
  let revision = 0; // bumped on every change, so a slower, older check can't overwrite it
  let ownEdits = 0; // requests sent by this button, which needs no re-check

  const getVideoId = () =>
    location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null;

  // ---------------------------------------------------------------------------
  // YouTube requests
  // ---------------------------------------------------------------------------

  // Hands a command to YouTube's own app, which signs the request and shows its usual toast.
  async function runCommand(apiUrl, command) {
    const app = document.querySelector('ytd-app');
    const detail = {
      actionName: 'yt-service-request',
      args: [app, { commandMetadata: { webCommandMetadata: { sendPost: true, apiUrl } }, ...command }],
      optionalAction: false,
      returnValue: [],
    };
    app.dispatchEvent(new CustomEvent('yt-action', { bubbles: true, composed: true, detail }));
    const request = detail.returnValue[0]?.ajaxPromise;
    if (!request) throw new Error('YouTube did not accept the command.');
    return (await request).data;
  }

  async function isInWatchLater(videoId) {
    const data = await runCommand('/youtubei/v1/playlist/get_add_to_playlist', {
      addToPlaylistServiceEndpoint: { videoId },
    });
    const find = (node) => {
      if (!node || typeof node !== 'object') return null;
      if (node.playlistAddToOptionRenderer?.playlistId === 'WL') return node.playlistAddToOptionRenderer;
      for (const child of Object.values(node)) {
        const hit = find(child);
        if (hit) return hit;
      }
      return null;
    };
    return find(data?.contents)?.containsSelectedVideos === 'ALL';
  }

  async function setWatchLater(videoId, add) {
    const data = await runCommand('/youtubei/v1/browse/edit_playlist', {
      playlistEditEndpoint: {
        playlistId: 'WL',
        actions: [add
          ? { action: 'ACTION_ADD_VIDEO', addedVideoId: videoId }
          : { action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID', removedVideoId: videoId }],
      },
    });
    if (data?.status !== 'STATUS_SUCCEEDED') throw new Error(`Unexpected status: ${data?.status}`);
  }

  // ---------------------------------------------------------------------------
  // UI
  // ---------------------------------------------------------------------------

  function render(wrapper) {
    const btn = wrapper.querySelector('button');
    const label = saved ? 'Remove from Watch later' : 'Save to Watch later';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', String(saved));
    btn.querySelector('path').setAttribute('d', saved ? ICONS.on : ICONS.off);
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

  async function onClick(wrapper) {
    if (busy || !currentId) return;
    busy = true;
    revision++;
    ownEdits++;
    const videoId = currentId;
    const add = !saved;
    saved = add; // switch right away, undo if YouTube refuses
    render(wrapper);
    try {
      await setWatchLater(videoId, add);
    } catch (err) {
      console.warn('[YouTube Watch Later button]', err);
      if (currentId === videoId) {
        saved = !add;
        render(wrapper);
      }
    }
    busy = false;
  }

  // Reads the real state from YouTube and updates the button.
  async function refresh() {
    const videoId = currentId;
    if (!videoId || busy) return;
    const mine = ++revision;
    try {
      const value = await isInWatchLater(videoId);
      const wrapper = document.getElementById(BTN_ID);
      if (mine !== revision || !wrapper) return;
      saved = value;
      render(wrapper);
    } catch (err) {
      console.warn('[YouTube Watch Later button]', err);
    }
  }

  // Built node by node: YouTube's Trusted Types policy blocks innerHTML.
  function buildButton(reference) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'pointer-events:none;display:block;width:100%;height:100%;fill:currentcolor';
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('fill-rule', 'evenodd');
    svg.append(path);

    const iconSize = document.createElement('span');
    iconSize.className = 'ytIconWrapperHost';
    iconSize.style.cssText = 'display:block;width:24px;height:24px';
    iconSize.append(svg);

    const icon = document.createElement('div');
    icon.className = 'ytSpecButtonShapeNextIcon';
    icon.setAttribute('aria-hidden', 'true');
    icon.append(iconSize);

    const btn = document.createElement('button');
    // Same classes as the native button next to it, in its icon-only form.
    btn.className = reference.className.replace('ytSpecButtonShapeNextIconLeading', 'ytSpecButtonShapeNextIconButton');
    btn.append(icon);

    const wrapper = document.createElement('div');
    wrapper.id = BTN_ID;
    wrapper.style.cssText = 'flex:none;margin-left:8px';
    wrapper.append(btn);
    btn.addEventListener('click', () => onClick(wrapper));
    addTooltip(btn);
    return wrapper;
  }

  function ensureButton() {
    const videoId = getVideoId();
    if (!videoId || !window.ytcfg?.get('LOGGED_IN')) return;

    // Placed after YouTube's own button list, not inside it, so its re-renders leave it alone.
    const list = document.querySelector('ytd-watch-metadata #actions ytd-menu-renderer > #flexible-item-buttons');
    const reference = list?.parentElement.querySelector('yt-button-view-model button.ytSpecButtonShapeNextTonal');
    if (!reference) return;

    let wrapper = document.getElementById(BTN_ID);
    if (!wrapper) {
      wrapper = buildButton(reference);
      render(wrapper);
    }
    // Stay right beside Save even if another script adds its own button there.
    if (list.nextElementSibling !== wrapper) list.after(wrapper);

    if (videoId === currentId) return;
    currentId = videoId;
    saved = false;
    render(wrapper);
    refresh();
  }

  // Playlist changes made elsewhere on the page (the Save dialog, the toast's Undo, the
  // clock on thumbnails) all go through this request, so re-check whenever one finishes.
  // YouTube can still report the old state right after a change, hence the delays.
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (!entry.name.includes('/browse/edit_playlist')) continue;
      if (ownEdits > 0) {
        ownEdits--;
        continue;
      }
      setTimeout(refresh, 500);
      setTimeout(refresh, 2500);
    }
  }).observe({ type: 'resource' });

  // YouTube swaps videos without reloading and fills the page in stages; a light poll covers
  // both without observing its very busy DOM.
  setInterval(ensureButton, 1000);
  ensureButton();
})();
