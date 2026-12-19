// ==UserScript==
// @name         YouTube Comment Timestamps – comment markers on the progress bar
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @version      2026-12-19.2
// @description  Marks the timestamps people mention in a video's comments on the progress bar, with the comment shown when you hover a marker.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_addStyle
// @grant        unsafeWindow
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-comment-timestamps.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-comment-timestamps.user.js
// ==/UserScript==

(function () {
  'use strict';

  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const PREFIX = 'moura-cts';
  const HOVER_RADIUS_PX = 4; // how close the mouse must be to a marker to show its comment
  const MAX_PREVIEWS = 3; // comments shown at once when markers overlap
  const OVERLAP_PX = 2; // ticks closer than this look like one
  const PAGE_DELAY_MS = [600, 1200]; // random pause between comment pages, to go easy on YouTube
  const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // reuse a video's results for 6 hours
  const CACHE_MAX_VIDEOS = 50;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const pageDelay = () => sleep(PAGE_DELAY_MS[0] + Math.random() * (PAGE_DELAY_MS[1] - PAGE_DELAY_MS[0]));

  // ---------------------------------------------------------------------------
  // Settings (Tampermonkey menu)
  // ---------------------------------------------------------------------------

  const POPUP_POSITIONS = [
    { id: 'top-left', label: 'top left' },
    { id: 'top', label: 'top' },
    { id: 'top-right', label: 'top right' },
    { id: 'right', label: 'right' },
    { id: 'bottom-right', label: 'bottom right' },
    { id: 'bottom', label: 'bottom' },
    { id: 'bottom-left', label: 'bottom left' },
    { id: 'left', label: 'left' },
  ];
  const POPUP_CHOICES = ['off', ...POPUP_POSITIONS.map((p) => p.id)];
  const popupLabel = (id) => POPUP_POSITIONS.find((p) => p.id === id)?.label || 'off';

  const settings = {
    get maxPages() { return GM_getValue('maxPages', 10); },
    set maxPages(v) { GM_setValue('maxPages', v); },
    get includeNewest() { return GM_getValue('includeNewest', true); },
    set includeNewest(v) { GM_setValue('includeNewest', v); },
    get skipChapterLists() { return GM_getValue('skipChapterLists', false); },
    set skipChapterLists(v) { GM_setValue('skipChapterLists', v); },
    get fullscreenPeek() { return GM_getValue('fullscreenPeek', false); },
    set fullscreenPeek(v) { GM_setValue('fullscreenPeek', v); },
    // 'off' or one of POPUP_POSITIONS. Older installs had an on/off toggle; "on" meant top right.
    get popupPosition() {
      const v = GM_getValue('popupPosition', null);
      if (v === 'off' || POPUP_POSITIONS.some((p) => p.id === v)) return v;
      return GM_getValue('commentPopups', false) ? 'top-right' : 'off';
    },
    set popupPosition(v) { GM_setValue('popupPosition', v); },
  };

  // Registered with fixed ids so a toggle can relabel its own entry in place (Tampermonkey 4.18+).
  // Toggles keep the menu open (autoClose: false), so you can see the new value and click again to cycle.
  function registerMenu() {
    const onOff = (v) => (v ? 'on' : 'off');
    GM_registerMenuCommand(`Comment pages to scan per sort (now ${settings.maxPages})`, () => {
      const answer = prompt('How many pages of comments to read per sort order? Each page is about 20 comments.', settings.maxPages);
      const n = parseInt(answer, 10);
      if (n > 0) { settings.maxPages = n; registerMenu(); refresh(); }
    }, { id: 'maxPages' });
    GM_registerMenuCommand(`Also scan newest comments: ${onOff(settings.includeNewest)}`, () => {
      settings.includeNewest = !settings.includeNewest; registerMenu(); refresh();
    }, { id: 'includeNewest', autoClose: false });
    GM_registerMenuCommand('Refresh this video\'s comment timestamps', () => refresh(), { id: 'refresh' });
    GM_registerMenuCommand(`Skip chapter-list comments: ${onOff(settings.skipChapterLists)}`, () => {
      settings.skipChapterLists = !settings.skipChapterLists; registerMenu(); reload();
    }, { id: 'skipChapterLists', autoClose: false });
    GM_registerMenuCommand(`Peek markers in full screen while playing: ${onOff(settings.fullscreenPeek)}`, () => {
      settings.fullscreenPeek = !settings.fullscreenPeek; registerMenu();
    }, { id: 'fullscreenPeek', autoClose: false });
    // Each click moves to the next position: off → top left → top → … → left → off.
    GM_registerMenuCommand(`Pop up comments as the video plays: ${popupLabel(settings.popupPosition)}`, () => {
      const i = POPUP_CHOICES.indexOf(settings.popupPosition);
      settings.popupPosition = POPUP_CHOICES[(i + 1) % POPUP_CHOICES.length];
      registerMenu();
      document.querySelectorAll(`.${PREFIX}-popups`).forEach((n) => n.remove());
    }, { id: 'commentPopups', autoClose: false });
  }
  registerMenu();

  // ---------------------------------------------------------------------------
  // Innertube requests (key, version and context come from the page itself)
  // ---------------------------------------------------------------------------

  async function innertubeNext(body) {
    const cfg = W.ytcfg;
    const key = cfg?.get('INNERTUBE_API_KEY');
    const url = '/youtubei/v1/next?prettyPrint=false' + (key ? `&key=${encodeURIComponent(key)}` : '');
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ context: cfg.get('INNERTUBE_CONTEXT'), ...body }),
    });
    if (!res.ok) throw new Error(`youtubei/next ${res.status}`);
    return res.json();
  }

  // Token for the first page of comments, from the watch-next response.
  function firstCommentsToken(watchNext) {
    const contents = watchNext?.contents?.twoColumnWatchNextResults?.results?.results?.contents || [];
    const section = contents.find((c) => c.itemSectionRenderer?.sectionIdentifier === 'comment-item-section');
    // Comments disabled: the section holds a messageRenderer instead.
    return section?.itemSectionRenderer?.contents?.[0]?.continuationItemRenderer
      ?.continuationEndpoint?.continuationCommand?.token || null;
  }

  function continuationItems(response) {
    return (response?.onResponseReceivedEndpoints || []).flatMap((e) =>
      e.reloadContinuationItemsCommand?.continuationItems ||
      e.appendContinuationItemsAction?.continuationItems || []);
  }

  // Token of the "Newest first" sort, from the header of the first comments page.
  function newestToken(response) {
    for (const item of continuationItems(response)) {
      const items = item.commentsHeaderRenderer?.sortMenu?.sortFilterSubMenuRenderer?.subMenuItems;
      if (items?.[1]) return items[1].serviceEndpoint?.continuationCommand?.token || null;
    }
    return null;
  }

  function parseComments(response) {
    const entities = new Map();
    for (const m of response?.frameworkUpdates?.entityBatchUpdate?.mutations || []) {
      if (m.payload?.commentEntityPayload) entities.set(m.entityKey, m.payload.commentEntityPayload);
    }
    const comments = [];
    let next = null;
    for (const item of continuationItems(response)) {
      const thread = item.commentThreadRenderer;
      if (thread?.commentViewModel) {
        const p = entities.get(thread.commentViewModel.commentViewModel?.commentKey);
        if (p) {
          comments.push({
            id: p.properties?.commentId,
            author: p.author?.displayName || '',
            avatar: p.author?.avatarThumbnailUrl || '',
            text: p.properties?.content?.content || '',
          });
        }
      } else if (thread?.comment?.commentRenderer) {
        // Older response shape.
        const cr = thread.comment.commentRenderer;
        comments.push({
          id: cr.commentId,
          author: cr.authorText?.simpleText || '',
          avatar: cr.authorThumbnail?.thumbnails?.[0]?.url || '',
          text: (cr.contentText?.runs || []).map((r) => r.text).join(''),
        });
      } else if (item.continuationItemRenderer) {
        next = item.continuationItemRenderer.continuationEndpoint?.continuationCommand?.token ||
          item.continuationItemRenderer.button?.buttonRenderer?.command?.continuationCommand?.token || null;
      }
    }
    return { comments, next };
  }

  // Reads up to maxPages pages from one sort order, one at a time with a pause in between.
  // complete is true when it reached the last page, i.e. it saw every comment.
  async function readPages(token, maxPages, isStale, onPage) {
    let first = null;
    for (let page = 0; token && page < maxPages; page++) {
      if (page > 0) await pageDelay();
      if (isStale()) return { first, complete: false, stale: true };
      const response = await innertubeNext({ continuation: token });
      if (isStale()) return { first, complete: false, stale: true };
      if (page === 0) first = response;
      const { comments, next } = parseComments(response);
      onPage(comments);
      token = next !== token ? next : null;
    }
    return { first, complete: !token, stale: false };
  }

  // ---------------------------------------------------------------------------
  // Timestamps
  // ---------------------------------------------------------------------------

  const TIMESTAMP = /(?<![\d:])(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?![\d:])/g;

  function findTimestamps(text) {
    const found = [];
    for (const m of text.matchAll(TIMESTAMP)) {
      const hours = m[1] ? parseInt(m[1], 10) : 0;
      const mins = parseInt(m[2], 10);
      const secs = parseInt(m[3], 10);
      if (secs > 59 || (m[1] && mins > 59)) continue;
      found.push({ time: hours * 3600 + mins * 60 + secs, label: m[0], index: m.index });
    }
    return found;
  }

  // The line around a timestamp, so long comments with many timestamps show only the relevant part.
  function lineAround(text, index) {
    const start = text.lastIndexOf('\n', index) + 1;
    const end = text.indexOf('\n', index);
    return text.slice(start, end === -1 ? text.length : end).trim();
  }

  function toMarkers(comment) {
    const stamps = findTimestamps(comment.text);
    if (!stamps.length) return [];
    if (settings.skipChapterLists && stamps.length >= 3 && stamps[0].time === 0) return [];
    const multi = stamps.length > 1;
    const seen = new Set();
    return stamps.filter((s) => !seen.has(s.time) && seen.add(s.time)).map((s) => ({
      time: s.time,
      label: s.label,
      author: comment.author,
      avatar: comment.avatar,
      text: multi ? lineAround(comment.text, s.index) : comment.text,
      commentId: comment.id,
      key: `${comment.id}@${s.time}`,
    }));
  }

  // ---------------------------------------------------------------------------
  // Cache: only comments that contain a timestamp, per video, for CACHE_TTL_MS
  // ---------------------------------------------------------------------------

  function readCache() {
    const cache = GM_getValue('cache', {});
    const now = Date.now();
    for (const [id, entry] of Object.entries(cache)) {
      if (now - entry.t > CACHE_TTL_MS) delete cache[id];
    }
    return cache;
  }

  function cachedComments(videoId) {
    return readCache()[videoId]?.comments || null;
  }

  function saveCache(videoId, comments) {
    const cache = readCache();
    cache[videoId] = { t: Date.now(), comments };
    const ids = Object.keys(cache).sort((a, b) => cache[b].t - cache[a].t);
    for (const id of ids.slice(CACHE_MAX_VIDEOS)) delete cache[id];
    GM_setValue('cache', cache);
  }

  function dropCache(videoId) {
    const cache = readCache();
    delete cache[videoId];
    GM_setValue('cache', cache);
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  GM_addStyle(`
    /* Also carries YouTube's ytp-progress-list class, so it grows and shrinks exactly like the red bar. */
    .${PREFIX}-bar {
      position: absolute !important; inset: 0; background: transparent !important;
      pointer-events: none; z-index: 35;
    }
    .${PREFIX}-stamp {
      position: absolute; top: 0; bottom: 0; width: 3px; margin-left: -1.5px;
      background: rgba(255, 255, 255, 0.9); border-radius: 1px;
    }
    /* Sits right on top of the thumbnail, same width, in place of YouTube's "Pull up" hint. */
    .${PREFIX}-previews {
      position: absolute; bottom: calc(100% + 6px); left: 0; right: 0;
      display: flex; flex-direction: column; gap: 4px; pointer-events: none; text-align: left;
    }
    .${PREFIX}-has-preview .ytp-tooltip-edu { display: none !important; }
    .${PREFIX}-preview {
      background: #212121; color: #fff; border-radius: 8px; padding: 8px 10px;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
      font-family: "YouTube Sans", "Roboto", Arial, sans-serif; white-space: normal;
    }
    .${PREFIX}-author { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; color: #aaa; }
    .${PREFIX}-author img { width: 18px; height: 18px; border-radius: 50%; flex: none; }
    .${PREFIX}-text {
      margin-top: 4px; font-size: 13px; line-height: 18px; font-weight: 400;
      display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden;
      word-break: break-word;
    }
    .${PREFIX}-text b { color: #3ea6ff; font-weight: 500; }
    .${PREFIX}-more { font-size: 12px; color: #aaa; text-align: center; }

    /* Full screen, controls hidden: the white tick peeks up from the bottom edge as playback passes it. */
    .${PREFIX}-peek {
      position: absolute; bottom: 0; width: 3px; height: 7px; margin-left: -1.5px;
      background: rgba(255, 255, 255, 0.9); border-radius: 1px 1px 0 0;
      box-shadow: 0 0 4px rgba(0, 0, 0, 0.6); pointer-events: none; z-index: 60;
      animation: ${PREFIX}-peek 3.5s ease forwards;
    }
    @keyframes ${PREFIX}-peek {
      0% { transform: translateY(100%); opacity: 1; }
      10%, 75% { transform: translateY(0); opacity: 1; }
      100% { transform: translateY(0); opacity: 0; }
    }

    /* Comment pop-ups, styled like YouTube's own in-player notices, in the corner or edge picked in the menu. */
    .${PREFIX}-popups {
      position: absolute; z-index: 61; width: min(340px, 40%);
      display: flex; flex-direction: column; gap: 8px; pointer-events: none;
      transition: top 0.25s cubic-bezier(0.4, 0, 1, 1), bottom 0.25s cubic-bezier(0.4, 0, 1, 1);
      --${PREFIX}-dx: 0px; --${PREFIX}-dy: 0px;
    }
    /* Vertical: top edge clears the full-screen title bar, bottom edge clears the controls while they show. */
    .${PREFIX}-pos-top-left, .${PREFIX}-pos-top, .${PREFIX}-pos-top-right { top: 16px; }
    .ytp-fullscreen:not(.ytp-autohide) .${PREFIX}-pos-top-left,
    .ytp-fullscreen:not(.ytp-autohide) .${PREFIX}-pos-top,
    .ytp-fullscreen:not(.ytp-autohide) .${PREFIX}-pos-top-right { top: 72px; }
    .${PREFIX}-pos-bottom-left, .${PREFIX}-pos-bottom, .${PREFIX}-pos-bottom-right { bottom: 68px; }
    .ytp-fullscreen .${PREFIX}-pos-bottom-left,
    .ytp-fullscreen .${PREFIX}-pos-bottom,
    .ytp-fullscreen .${PREFIX}-pos-bottom-right { bottom: 96px; }
    .ytp-autohide .${PREFIX}-pos-bottom-left,
    .ytp-autohide .${PREFIX}-pos-bottom,
    .ytp-autohide .${PREFIX}-pos-bottom-right { bottom: 16px; }
    .${PREFIX}-pos-left, .${PREFIX}-pos-right { top: 50%; transform: translateY(-50%); }
    /* Horizontal, and which way the cards slide in from. */
    .${PREFIX}-pos-top-left, .${PREFIX}-pos-left, .${PREFIX}-pos-bottom-left {
      left: 16px; align-items: flex-start; --${PREFIX}-dx: -12px;
    }
    .${PREFIX}-pos-top-right, .${PREFIX}-pos-right, .${PREFIX}-pos-bottom-right {
      right: 16px; align-items: flex-end; --${PREFIX}-dx: 12px;
    }
    .${PREFIX}-pos-top, .${PREFIX}-pos-bottom { left: 50%; transform: translateX(-50%); align-items: center; }
    .${PREFIX}-pos-top { --${PREFIX}-dy: -12px; }
    .${PREFIX}-pos-bottom { --${PREFIX}-dy: 12px; }
    .${PREFIX}-popup {
      max-width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 12px;
      background: rgba(0, 0, 0, 0.6); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
      color: #fff; text-shadow: 0 0 2px rgba(0, 0, 0, 0.5); text-align: left;
      font-family: "YouTube Noto", "Roboto", Arial, sans-serif;
      animation: ${PREFIX}-in 0.25s ease-out;
      transition: opacity 0.3s, transform 0.3s;
    }
    .${PREFIX}-popup.${PREFIX}-out { opacity: 0; transform: translate(var(--${PREFIX}-dx), var(--${PREFIX}-dy)); }
    .${PREFIX}-popup .${PREFIX}-author { color: rgba(255, 255, 255, 0.75); }
    .${PREFIX}-popup .${PREFIX}-text { -webkit-line-clamp: 3; font-size: 14px; line-height: 20px; }
    .ytp-fullscreen .${PREFIX}-popup .${PREFIX}-text { font-size: 16px; line-height: 22px; }
    @keyframes ${PREFIX}-in {
      from { opacity: 0; transform: translate(var(--${PREFIX}-dx), var(--${PREFIX}-dy)); }
      to { opacity: 1; transform: none; }
    }
  `);

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = `${PREFIX}-${cls}`;
    if (text != null) n.textContent = text;
    return n;
  };

  const getPlayer = () => document.getElementById('movie_player');
  const getVideo = () => getPlayer()?.querySelector('video');
  const getVideoId = () => (location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null);

  function videoDuration() {
    const player = getPlayer();
    if (!player || player.classList.contains('ad-showing')) return 0;
    return player.getDuration?.() || getVideo()?.duration || 0;
  }

  let state = { videoId: null, markers: [], keys: new Set(), withTimestamps: new Map() };

  function render() {
    const container = document.querySelector('#movie_player .ytp-chapters-container') ||
      document.querySelector('#movie_player .ytp-progress-bar');
    if (!container) return;
    let bar = container.querySelector(`.${PREFIX}-bar`);
    const duration = videoDuration();
    if (!duration || !state.markers.length || getVideoId() !== state.videoId) {
      bar?.remove();
      return;
    }
    if (!bar) {
      bar = container.appendChild(el('div', 'bar'));
      bar.classList.add('ytp-progress-list');
    }
    const frag = document.createDocumentFragment();
    for (const m of state.markers) {
      if (m.time > duration) continue;
      const s = el('div', 'stamp');
      s.style.left = `${(m.time / duration) * 100}%`;
      frag.appendChild(s);
    }
    bar.replaceChildren(frag);
  }

  function addComments(comments) {
    let added = false;
    for (const c of comments) {
      if (findTimestamps(c.text).length && !state.withTimestamps.has(c.id)) state.withTimestamps.set(c.id, c);
      for (const m of toMarkers(c)) {
        if (state.keys.has(m.key)) continue;
        state.keys.add(m.key);
        state.markers.push(m);
        added = true;
      }
    }
    if (added) render();
  }

  // ---------------------------------------------------------------------------
  // Hover preview and click-to-seek
  // ---------------------------------------------------------------------------

  function markersNear(event) {
    const progress = getPlayer()?.querySelector('.ytp-progress-bar');
    const duration = videoDuration();
    if (!progress || !duration || !state.markers.length) return [];
    const rect = progress.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const near = state.markers
      .map((m) => ({ m, pos: (m.time / duration) * rect.width }))
      .filter(({ pos }) => Math.abs(pos - x) <= HOVER_RADIUS_PX)
      .sort((a, b) => Math.abs(a.pos - x) - Math.abs(b.pos - x));
    if (!near.length) return [];
    // Only the closest tick, plus any drawn on top of it; separate ticks get their own card.
    const closest = near[0].pos;
    return near
      .filter(({ pos }) => Math.abs(pos - closest) < OVERLAP_PX)
      .map(({ m }) => m)
      .filter((m, i, all) => all.findIndex((o) => o.commentId === m.commentId) === i);
  }

  function previewNode(m) {
    const card = el('div', 'preview');
    const author = el('div', 'author');
    if (m.avatar) {
      const img = document.createElement('img');
      img.src = m.avatar;
      img.referrerPolicy = 'no-referrer';
      author.appendChild(img);
    }
    author.appendChild(el('span', null, m.author));
    const text = el('div', 'text');
    const i = m.label ? m.text.indexOf(m.label) : -1;
    if (i >= 0) {
      text.append(m.text.slice(0, i), el('b', null, m.label), m.text.slice(i + m.label.length));
    } else {
      text.textContent = m.text;
    }
    card.append(author, text);
    return card;
  }

  let shownKey = '';
  function showPreviews(near) {
    const tooltip = getPlayer()?.querySelector('.ytp-tooltip');
    let box = tooltip?.querySelector(`.${PREFIX}-previews`);
    const key = near.slice(0, MAX_PREVIEWS).map((m) => m.key).join('|');
    tooltip?.classList.toggle(`${PREFIX}-has-preview`, near.length > 0);
    if (!near.length || !tooltip) {
      box?.remove();
      shownKey = '';
      return;
    }
    if (box && key === shownKey) return;
    shownKey = key;
    if (!box) box = tooltip.appendChild(el('div', 'previews'));
    box.replaceChildren(...near.slice(0, MAX_PREVIEWS).map(previewNode));
    if (near.length > MAX_PREVIEWS) box.appendChild(el('div', 'more', `+${near.length - MAX_PREVIEWS} more`));
  }

  document.addEventListener('mousemove', (event) => {
    if (!state.markers.length) return;
    const onBar = event.target instanceof Element && event.target.closest('#movie_player .ytp-progress-bar-container');
    showPreviews(onBar ? markersNear(event) : []);
  }, { passive: true });

  // Snap to the exact comment time: at this zoom a pixel can be several seconds.
  document.addEventListener('mouseup', (event) => {
    if (!(event.target instanceof Element) || !event.target.closest('#movie_player .ytp-progress-bar-container')) return;
    const near = markersNear(event);
    if (!near.length) return;
    const time = near[0].time;
    setTimeout(() => getPlayer()?.seekTo?.(time, true), 0);
  }, true);

  // ---------------------------------------------------------------------------
  // While playing: full-screen peek ticks and comment pop-ups (both off by default)
  // ---------------------------------------------------------------------------

  const MAX_POPUPS = 2;
  const MAX_JUMP_S = 2; // a bigger jump between time updates is a seek, so nothing in between "plays"
  let lastTime = null;

  // The comment with every timestamp taken out, plus leftover separators at the start/end.
  function withoutTimestamps(text) {
    return text
      .replace(TIMESTAMP, ' ')
      .split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n')
      .replace(/^[\s\-–—:|,.@]+|[\s\-–—:|,@]+$/g, '')
      .trim();
  }

  function peek(player, time, duration) {
    if (!player.classList.contains('ytp-fullscreen') || !player.classList.contains('ytp-autohide')) return;
    const bar = player.querySelector('.ytp-progress-bar');
    if (!bar) return;
    const p = player.getBoundingClientRect();
    const b = bar.getBoundingClientRect();
    const tick = el('div', 'peek');
    tick.style.left = `${b.left - p.left + (time / duration) * b.width}px`;
    tick.addEventListener('animationend', () => tick.remove());
    player.appendChild(tick);
  }

  function popup(player, markers) {
    let box = player.querySelector(`.${PREFIX}-popups`);
    if (!box) box = player.appendChild(el('div', 'popups'));
    box.className = `${PREFIX}-popups ${PREFIX}-pos-${settings.popupPosition}`;
    for (const m of markers) {
      const text = withoutTimestamps(m.text);
      if (!text) continue;
      const card = previewNode({ ...m, text, label: '' });
      card.className = `${PREFIX}-popup`;
      box.appendChild(card);
      const ms = Math.min(10000, 4000 + text.length * 45);
      setTimeout(() => {
        card.classList.add(`${PREFIX}-out`);
        setTimeout(() => card.remove(), 300);
      }, ms);
    }
    while (box.children.length > MAX_POPUPS) box.firstElementChild.remove();
  }

  function onTimeUpdate(event) {
    const video = event.target;
    const player = getPlayer();
    if (!(video instanceof HTMLVideoElement) || !player?.contains(video)) return;
    const now = video.currentTime;
    const prev = lastTime;
    lastTime = now;
    if (prev == null || video.paused || now <= prev || now - prev > MAX_JUMP_S) return;
    if (!state.markers.length || getVideoId() !== state.videoId) return;
    const popups = settings.popupPosition !== 'off';
    if (!settings.fullscreenPeek && !popups) return;
    const duration = videoDuration();
    if (!duration) return;
    const passed = state.markers.filter((m) => m.time > prev && m.time <= now);
    if (!passed.length) return;
    if (settings.fullscreenPeek) {
      for (const time of new Set(passed.map((m) => m.time))) peek(player, time, duration);
    }
    if (popups) {
      popup(player, passed.filter((m, i, all) => all.findIndex((o) => o.commentId === m.commentId) === i));
    }
  }

  document.addEventListener('timeupdate', onTimeUpdate, true);
  document.addEventListener('seeking', () => { lastTime = null; }, true);

  // ---------------------------------------------------------------------------
  // Loading per video
  // ---------------------------------------------------------------------------

  // Resolves once the tab is visible, so videos opened in background tabs wait until you look.
  function whenVisible() {
    if (!document.hidden) return Promise.resolve();
    return new Promise((resolve) => {
      const onChange = () => {
        if (document.hidden) return;
        document.removeEventListener('visibilitychange', onChange);
        resolve();
      };
      document.addEventListener('visibilitychange', onChange);
    });
  }

  async function load(videoId) {
    state = { videoId, markers: [], keys: new Set(), withTimestamps: new Map() };
    lastTime = null;
    document.querySelectorAll(`.${PREFIX}-popups, .${PREFIX}-peek`).forEach((n) => n.remove());
    render();
    if (!videoId) return;
    const isStale = () => state.videoId !== videoId;

    const cached = cachedComments(videoId);
    if (cached) {
      addComments(cached);
      return;
    }

    await whenVisible();
    if (isStale()) return;
    try {
      const token = firstCommentsToken(await innertubeNext({ videoId }));
      if (!token || isStale()) return;
      const top = await readPages(token, settings.maxPages, isStale, addComments);
      if (top.stale) return;
      // If Top reached the end, every comment has been read; Newest would only repeat them.
      if (settings.includeNewest && !top.complete) {
        const newest = newestToken(top.first);
        if (newest) {
          await pageDelay();
          if ((await readPages(newest, settings.maxPages, isStale, addComments)).stale) return;
        }
      }
      saveCache(videoId, [...state.withTimestamps.values()]);
    } catch (e) {
      console.warn('[comment-timestamps]', e);
    }
  }

  function reload() {
    load(getVideoId());
  }

  // Forget the cached result for this video and read its comments again.
  function refresh() {
    const id = getVideoId();
    if (id) dropCache(id);
    reload();
  }

  function onNavigate() {
    const id = getVideoId();
    if (id !== state.videoId) load(id);
    else render();
  }

  document.addEventListener('yt-navigate-finish', onNavigate);
  // Redraw when the duration becomes known or an ad ends.
  document.addEventListener('durationchange', render, true);
  document.addEventListener('playing', render, true);
  onNavigate();
})();
