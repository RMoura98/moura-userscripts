// ==UserScript==
// @name         YouTube English SRT – one-click English subtitles download
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-24
// @description  Adds a button under YouTube videos that downloads the English subtitles as an .srt file, auto-translating them when the video has no English track.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        none
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-english-srt.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-english-srt.user.js
// ==/UserScript==

(function () {
  'use strict';

  const BTN_ID = 'moura-english-srt-btn';
  const LABEL = 'Download English subtitles';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ---------------------------------------------------------------------------
  // Player data
  // ---------------------------------------------------------------------------

  const getPlayer = () => document.getElementById('movie_player');
  const getVideoId = () =>
    location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null;

  // Player response for the video in the address bar, or null while it is still loading.
  function getResponse(videoId) {
    const response = getPlayer()?.getPlayerResponse?.();
    return response?.videoDetails?.videoId === videoId ? response : null;
  }

  // Best source first: uploaded English, auto-generated English (including the one from
  // an English auto-dub), then a translation of the original language.
  function pickSource(response) {
    const tracks = response?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const isEnglish = (t) => /^en(-|$)/i.test(t.languageCode);
    const isAuto = (t) => t.kind === 'asr';

    const english = tracks.find((t) => isEnglish(t) && !isAuto(t)) || tracks.find(isEnglish);
    if (english) return { track: english, translate: false };

    // The auto-generated track tells us the spoken language; prefer an uploaded track in it.
    const spoken = tracks.find(isAuto)?.languageCode.split('-')[0];
    const translatable = tracks.filter((t) => t.isTranslatable);
    const original =
      translatable.find((t) => !isAuto(t) && t.languageCode.split('-')[0] === spoken) ||
      translatable.find(isAuto) ||
      translatable[0];
    return original ? { track: original, translate: true } : null;
  }

  // ---------------------------------------------------------------------------
  // Captions request
  // ---------------------------------------------------------------------------

  // YouTube returns an empty body unless the request carries the player's proof-of-origin
  // token, so we reuse the parameters from the captions request the player itself makes.
  const tokenParams = new Map(); // videoId -> { pot, potc, c, cver }

  function scanEntries(entries) {
    for (const entry of entries) {
      if (!entry.name.includes('/api/timedtext')) continue;
      const params = new URL(entry.name).searchParams;
      if (!params.get('pot') || !params.get('v')) continue;
      const kept = {};
      for (const key of ['pot', 'potc', 'c', 'cver']) {
        if (params.get(key)) kept[key] = params.get(key);
      }
      tokenParams.set(params.get('v'), kept);
    }
  }
  scanEntries(performance.getEntriesByType('resource'));
  new PerformanceObserver((list) => scanEntries(list.getEntries()))
    .observe({ type: 'resource', buffered: true });

  async function getTokenParams(videoId) {
    if (tokenParams.has(videoId)) return tokenParams.get(videoId);

    // The player hasn't loaded captions yet: flip them briefly so it does, then restore.
    const player = getPlayer();
    const wasOn = player.isSubtitlesOn();
    if (wasOn) {
      player.toggleSubtitles();
      await sleep(200);
    }
    player.toggleSubtitles();
    for (let i = 0; i < 50 && !tokenParams.has(videoId); i++) await sleep(100);
    if (player.isSubtitlesOn() !== wasOn) player.toggleSubtitles();

    if (!tokenParams.has(videoId)) {
      throw new Error("Couldn't load the subtitles. Turn captions on and try again.");
    }
    return tokenParams.get(videoId);
  }

  async function fetchEvents(videoId, { track, translate }) {
    const url = new URL(track.baseUrl, location.origin);
    for (const [key, value] of Object.entries(await getTokenParams(videoId))) {
      url.searchParams.set(key, value);
    }
    url.searchParams.set('fmt', 'json3');
    if (translate) url.searchParams.set('tlang', 'en');

    const res = await fetch(url);
    if (res.status === 429) throw new Error('YouTube is limiting subtitle requests. Try again later.');
    if (!res.ok) throw new Error(`Subtitles request failed (${res.status}).`);
    const body = await res.text();
    if (!body) throw new Error('YouTube returned empty subtitles. Reload the page and try again.');
    return JSON.parse(body).events || [];
  }

  // ---------------------------------------------------------------------------
  // SRT
  // ---------------------------------------------------------------------------

  function srtTime(ms) {
    const pad = (n, len = 2) => String(n).padStart(len, '0');
    const total = Math.floor(ms / 1000);
    return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:` +
      `${pad(total % 60)},${pad(Math.floor(ms % 1000), 3)}`;
  }

  function toSrt(events, isAuto) {
    const cues = events
      .filter((e) => e.segs)
      .map((e) => ({
        start: e.tStartMs || 0,
        end: (e.tStartMs || 0) + (e.dDurationMs || 0),
        text: e.segs
          .map((s) => s.utf8 || '')
          .join('')
          .replace(/[​﻿]/g, '')
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .join('\n'),
      }))
      .filter((cue) => cue.text)
      .sort((a, b) => a.start - b.start);

    // Auto-generated captions roll (each line stays up while the next one appears), which
    // would show as overlapping cues in other players.
    if (isAuto) {
      cues.forEach((cue, i) => {
        const next = cues[i + 1];
        if (next && next.start > cue.start) cue.end = Math.min(cue.end, next.start);
      });
    }

    return cues
      .map((cue, i) => `${i + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.text}\n`)
      .join('\n');
  }

  function save(text, name) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/x-subrip' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function downloadSrt() {
    const videoId = getVideoId();
    const response = getResponse(videoId);
    const source = pickSource(response);
    if (!source) throw new Error('This video has no subtitles.');

    // The h1 can also hold labels added by other extensions (e.g. SponsorBlock).
    const title =
      document.querySelector('ytd-watch-metadata h1 yt-formatted-string')?.textContent.trim() ||
      response.videoDetails.title;
    const srt = toSrt(await fetchEvents(videoId, source), source.track.kind === 'asr');
    if (!srt) throw new Error('The subtitles are empty.');

    const safeTitle = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
    save(srt, `${safeTitle.slice(0, 150) || videoId}.en.srt`);
    return source.translate ? 'Subtitles translated to English and downloaded' : 'English subtitles downloaded';
  }

  // ---------------------------------------------------------------------------
  // UI
  // ---------------------------------------------------------------------------

  // YouTube's own toast (bottom-left), e.g. the one shown for "Saved to Watch later".
  function toast(message) {
    const app = document.querySelector('ytd-app');
    app?.dispatchEvent(new CustomEvent('yt-action', {
      bubbles: true,
      composed: true,
      detail: {
        actionName: 'yt-open-popup-action',
        args: [{
          openPopupAction: {
            popupType: 'TOAST',
            popup: { notificationActionRenderer: { responseText: { simpleText: message } } },
          },
        }, app],
        optionalAction: false,
        returnValue: [],
      },
    }));
  }

  // Caption box with a download arrow. Built node by node: YouTube's Trusted Types policy
  // blocks innerHTML.
  function buildIcon() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '24');
    svg.setAttribute('height', '24');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'pointer-events:none;display:block;width:100%;height:100%';
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d',
      'M21 10V6.5A1.5 1.5 0 0 0 19.5 5h-15A1.5 1.5 0 0 0 3 6.5v11A1.5 1.5 0 0 0 4.5 19H12' +
      'M6.5 11.5h4M13 11.5h3M6.5 15h5.5M18 13v7.5M14.75 17.5 18 20.75l3.25-3.25');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.7');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    return svg;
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

  async function onClick(btn) {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.style.opacity = '0.5';
    try {
      toast(await downloadSrt());
    } catch (err) {
      console.warn('[YouTube English SRT]', err);
      toast(err.message);
    }
    btn.disabled = false;
    btn.style.opacity = '';
  }

  function buildButton(reference) {
    const btn = document.createElement('button');
    // Same classes as the native button next to it, in its icon-only form.
    btn.className = reference.className.replace('ytSpecButtonShapeNextIconLeading', 'ytSpecButtonShapeNextIconButton');
    btn.setAttribute('aria-label', LABEL);

    const icon = document.createElement('div');
    icon.className = 'ytSpecButtonShapeNextIcon';
    icon.setAttribute('aria-hidden', 'true');
    const iconSize = document.createElement('span');
    iconSize.className = 'ytIconWrapperHost';
    iconSize.style.cssText = 'display:block;width:24px;height:24px';
    iconSize.append(buildIcon());
    icon.append(iconSize);
    btn.append(icon);
    btn.addEventListener('click', () => onClick(btn));
    addTooltip(btn);

    const wrapper = document.createElement('div');
    wrapper.id = BTN_ID;
    wrapper.style.cssText = 'flex:none;margin-left:8px';
    wrapper.append(btn);
    return wrapper;
  }

  function ensureButton() {
    const videoId = getVideoId();
    if (!videoId) return;

    let wrapper = document.getElementById(BTN_ID);
    if (!wrapper) {
      // Placed after YouTube's own button list, not inside it, so its re-renders leave it alone.
      const list = document.querySelector('ytd-watch-metadata #actions ytd-menu-renderer > #flexible-item-buttons');
      const reference = list?.parentElement.querySelector('yt-button-view-model button.ytSpecButtonShapeNextTonal');
      if (!reference) return;
      wrapper = buildButton(reference);
      list.after(wrapper);
    }

    // Only re-read the player data when the video changes.
    if (wrapper.dataset.videoId === videoId) return;
    const response = getResponse(videoId);
    wrapper.hidden = !pickSource(response);
    if (response) wrapper.dataset.videoId = videoId;
  }

  // YouTube swaps videos without reloading and fills the page in stages; a light poll covers
  // both without observing its very busy DOM.
  setInterval(ensureButton, 1000);
  ensureButton();
})();
