// ==UserScript==
// @name         YouTube Comment Timestamps – comment markers on the progress bar
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-24
// @description  Marks the timestamps people mention in a video's comments on the progress bar (videos and Shorts), with the comment shown when you hover a marker.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        unsafeWindow
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-comment-timestamps.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-comment-timestamps.user.js
// ==/UserScript==

(function () {
  'use strict';

  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  // Prefix for this script's CSS classes ("Moura comment timestamps"), so they never clash with YouTube's.
  const PREFIX = 'moura-cts';
  const HOVER_RADIUS_PX = 4; // how close the mouse must be to a marker to show its comment
  const MAX_PREVIEWS = 3; // comments shown at once when markers overlap
  const OVERLAP_PX = 2; // ticks closer than this look like one
  const MIN_TICK_OPACITY = 0.3; // a lone comment's tick; the busiest moment's is fully opaque
  const PREVIEW_WIDTH_PX = 280; // hover cards are this wide (narrower only if the bar is)
  const PAGE_DELAY_MS = [600, 1200]; // random pause between comment pages, to go easy on YouTube
  const CACHE_KEY = 'cache3'; // 'cache' held comments without like counts, 'cache2' without like state
  const HOUR_MS = 60 * 60 * 1000;
  const CACHE_TTL_MS = 6 * HOUR_MS; // reuse a video's results for 6 hours…
  const NEW_VIDEO_TTL_MS = HOUR_MS / 2; // …but only 30 minutes in a video's first day, while comments pour in…
  const RECENT_VIDEO_TTL_MS = 2 * HOUR_MS; // …and 2 hours in its first week
  const CACHE_MAX_VIDEOS = 50;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const pageDelay = () => sleep(PAGE_DELAY_MS[0] + Math.random() * (PAGE_DELAY_MS[1] - PAGE_DELAY_MS[0]));

  // ---------------------------------------------------------------------------
  // Settings (stored with GM_setValue; changed from the player's gear menu)
  // ---------------------------------------------------------------------------

  const POPUP_POSITIONS = [
    { id: 'top-left', label: 'Top left' },
    { id: 'top', label: 'Top' },
    { id: 'top-right', label: 'Top right' },
    { id: 'right', label: 'Right' },
    { id: 'bottom-right', label: 'Bottom right' },
    { id: 'bottom', label: 'Bottom' },
    { id: 'bottom-left', label: 'Bottom left' },
    { id: 'left', label: 'Left' },
  ];
  const DEFAULT_POSITION = 'top-right';
  const isPosition = (v) => POPUP_POSITIONS.some((p) => p.id === v);
  const popupLabel = (id) => POPUP_POSITIONS.find((p) => p.id === id)?.label || 'Top right';
  // The picker's 3×3 layout, read left to right, top to bottom; each tile's bar sits where its pop-ups would.
  // The middle cell (null) is the video itself, not a choice.
  const POPUP_GRID = [
    ['top-left', 'top: 6px; left: 6px;'], ['top', 'top: 6px; left: calc(50% - 9px);'], ['top-right', 'top: 6px; right: 6px;'],
    ['left', 'top: calc(50% - 2px); left: 6px;'], [null, ''], ['right', 'top: calc(50% - 2px); right: 6px;'],
    ['bottom-left', 'bottom: 6px; left: 6px;'], ['bottom', 'bottom: 6px; left: calc(50% - 9px);'], ['bottom-right', 'bottom: 6px; right: 6px;'],
  ];
  const PLAY_ICON = 'M8 5v14l11-7z';
  // Turns pop-ups on and off for what's on screen (video or Short). Plain P isn't one of YouTube's player keys
  // (Shift+P, previous video, is, so the shortcut only fires without Shift).
  const POPUP_KEY = 'p';
  // Which comments pop up, ranked by likes against the video's other timestamp comments, so it works the same
  // on a video out for an hour as on one with years of likes.
  const POPUP_FILTERS = [
    { id: 'any', label: 'All comments', share: 1 },
    { id: 'top50', label: 'Top half', share: 0.5 },
    { id: 'top25', label: 'Top 25%', share: 0.25 },
    { id: 'top10', label: 'Top 10%', share: 0.1 },
  ];
  const POPUP_FILTER_IDS = POPUP_FILTERS.map((f) => f.id);
  const popupFilterLabel = (id) => POPUP_FILTERS.find((f) => f.id === id)?.label || 'All comments';
  // Older installs picked a fixed number of likes (0, 10, 100, 1,000 or 10,000).
  const toPopupFilter = (v) => (POPUP_FILTER_IDS.includes(v) ? v : !v ? 'any' : v >= 1000 ? 'top10' : 'top25');
  const PAGE_CHOICES = [3, 5, 10, 20, 50];

  const settings = {
    get maxPages() { return GM_getValue('maxPages', 10); },
    set maxPages(v) { GM_setValue('maxPages', v); },
    get includeNewest() { return GM_getValue('includeNewest', true); },
    set includeNewest(v) { GM_setValue('includeNewest', v); },
    get skipChapterLists() { return GM_getValue('skipChapterLists', false); },
    set skipChapterLists(v) { GM_setValue('skipChapterLists', v); },
    get fullscreenPeek() { return GM_getValue('fullscreenPeek', false); },
    set fullscreenPeek(v) { GM_setValue('fullscreenPeek', v); },
    // On/off and where are separate settings. Older installs kept both in popupPosition ('off' or a position),
    // and before that had only an on/off toggle, where "on" meant top right.
    get popupsEnabled() {
      const v = GM_getValue('popupsEnabled', null);
      if (typeof v === 'boolean') return v;
      const old = GM_getValue('popupPosition', null);
      if (old === 'off') return false;
      return isPosition(old) || GM_getValue('commentPopups', false);
    },
    set popupsEnabled(v) { GM_setValue('popupsEnabled', v); },
    get popupPosition() {
      const v = GM_getValue('popupPosition', null);
      return isPosition(v) ? v : DEFAULT_POSITION;
    },
    set popupPosition(v) { GM_setValue('popupPosition', v); },
    get popupFilter() { return toPopupFilter(GM_getValue('popupFilter', null) ?? GM_getValue('minPopupLikes', 0)); },
    set popupFilter(v) { GM_setValue('popupFilter', v); },
    // Shorts have their own pop-up settings (set from the Short's ⋮ menu); until changed they follow the video ones.
    get shortsPopupsEnabled() {
      const v = GM_getValue('shortsPopupsEnabled', null);
      if (typeof v === 'boolean') return v;
      const old = GM_getValue('shortsPopupPosition', null);
      if (old === 'off') return false;
      return isPosition(old) || this.popupsEnabled;
    },
    set shortsPopupsEnabled(v) { GM_setValue('shortsPopupsEnabled', v); },
    get shortsPopupPosition() {
      const v = GM_getValue('shortsPopupPosition', null);
      return isPosition(v) ? v : this.popupPosition;
    },
    set shortsPopupPosition(v) { GM_setValue('shortsPopupPosition', v); },
    get shortsPopupFilter() {
      const v = GM_getValue('shortsPopupFilter', null) ?? GM_getValue('shortsMinPopupLikes', null);
      return v == null ? this.popupFilter : toPopupFilter(v);
    },
    set shortsPopupFilter(v) { GM_setValue('shortsPopupFilter', v); },
  };
  // The pop-up settings for what's on screen.
  const popupsEnabled = () => (isShorts() ? settings.shortsPopupsEnabled : settings.popupsEnabled);
  const popupPosition = () => (isShorts() ? settings.shortsPopupPosition : settings.popupPosition);
  const popupFilter = () => (isShorts() ? settings.shortsPopupFilter : settings.popupFilter);

  // The fewest likes a comment needs to pop up on this video: the like count at the cut-off rank, and at least
  // one like, so a ranked filter never lets through comments nobody liked.
  function popupMinLikes() {
    const share = POPUP_FILTERS.find((f) => f.id === popupFilter())?.share ?? 1;
    if (share >= 1) return 0;
    const likes = [...state.withTimestamps.values()].map((c) => c.likes || 0).sort((a, b) => b - a);
    if (!likes.length) return 1;
    return Math.max(1, likes[Math.ceil(likes.length * share) - 1]);
  }

  function clearPopups() {
    document.querySelectorAll(`.${PREFIX}-popups`).forEach((n) => n.remove());
  }

  // Every setting change goes through here, so it takes effect right away.
  const setters = {
    maxPages(n) { settings.maxPages = n; refresh(); },
    includeNewest(v) { settings.includeNewest = v; refresh(); },
    skipChapterLists(v) { settings.skipChapterLists = v; reload(); },
    fullscreenPeek(v) { settings.fullscreenPeek = v; },
    popupsEnabled(v) {
      settings.popupsEnabled = v;
      if (!v) clearPopups();
    },
    popupPosition(id) {
      settings.popupPosition = id;
      clearPopups();
    },
    popupFilter(id) { settings.popupFilter = id; },
    shortsPopupsEnabled(v) {
      settings.shortsPopupsEnabled = v;
      if (!v) clearPopups();
    },
    shortsPopupPosition(id) {
      settings.shortsPopupPosition = id;
      clearPopups();
    },
    shortsPopupFilter(id) { settings.shortsPopupFilter = id; },
  };

  // ---------------------------------------------------------------------------
  // Innertube requests (key, version and context come from the page itself)
  // ---------------------------------------------------------------------------

  // Signed in, requests go as the user (the same way YouTube's own page sends them), so comments come
  // with whether you liked them and the actions to like or unlike them. Signed out, they go anonymously.
  async function authHeaders() {
    const sapisid = W.ytcfg?.get('LOGGED_IN') &&
      (document.cookie.match(/(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID)=([^;]+)/) || [])[1];
    if (!sapisid) return null;
    const ts = Math.floor(Date.now() / 1000);
    const origin = location.origin;
    const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(`${ts} ${sapisid} ${origin}`));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return {
      Authorization: `SAPISIDHASH ${ts}_${hex}`,
      'X-Origin': origin,
      'X-Goog-AuthUser': String(W.ytcfg.get('SESSION_INDEX') ?? 0),
    };
  }

  async function innertube(endpoint, body) {
    const cfg = W.ytcfg;
    const key = cfg?.get('INNERTUBE_API_KEY');
    const url = `/youtubei/v1/${endpoint}?prettyPrint=false` + (key ? `&key=${encodeURIComponent(key)}` : '');
    const auth = await authHeaders();
    const res = await fetch(url, {
      method: 'POST',
      credentials: auth ? 'include' : 'omit',
      headers: { 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify({ context: cfg.get('INNERTUBE_CONTEXT'), ...body }),
    });
    if (!res.ok) throw new Error(`youtubei/${endpoint} ${res.status}`);
    return res.json();
  }
  const innertubeNext = (body) => innertube('next', body);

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

  // "1.2K", "1,2 mil", "15 mil", "3.4M", "987" → number. YouTube only gives the short form.
  function parseCount(label) {
    const m = String(label || '').replace(/\s/g, '').match(/^([\d.,]+)(\D*)/);
    if (!m) return 0;
    const suffix = m[2].toLowerCase();
    let mult = 1;
    if (/^(k|mil|tsd|тыс)/.test(suffix)) mult = 1e3;
    else if (/^(m|mi|mln|mio|млн)/.test(suffix)) mult = 1e6;
    else if (/^(b|bi|mrd)/.test(suffix)) mult = 1e9;
    const num = mult > 1 ? parseFloat(m[1].replace(',', '.')) : parseInt(m[1].replace(/[.,]/g, ''), 10);
    return Number.isFinite(num) ? Math.round(num * mult) : 0;
  }

  // The token YouTube's own like/unlike button sends; signed out, the button only asks you to sign in.
  const commentAction = (command) => command?.innertubeCommand?.performCommentActionEndpoint?.action || null;

  function parseComments(response) {
    const entities = new Map();
    for (const m of response?.frameworkUpdates?.entityBatchUpdate?.mutations || []) {
      if (m.payload) entities.set(m.entityKey, m.payload);
    }
    const comments = [];
    let nextToken = null;
    for (const item of continuationItems(response)) {
      const thread = item.commentThreadRenderer;
      if (thread?.commentViewModel) {
        const vm = thread.commentViewModel.commentViewModel || {};
        const p = entities.get(vm.commentKey)?.commentEntityPayload;
        if (p) {
          const likesLabel = p.toolbar?.likeCountNotliked || '';
          const toolbar = entities.get(vm.toolbarStateKey)?.engagementToolbarStateEntityPayload;
          const surface = entities.get(vm.toolbarSurfaceKey)?.engagementToolbarSurfaceEntityPayload;
          comments.push({
            id: p.properties?.commentId,
            author: p.author?.displayName || '',
            avatar: p.author?.avatarThumbnailUrl || '',
            text: p.properties?.content?.content || '',
            likes: parseCount(likesLabel),
            likesLabel: likesLabel.trim(),
            likedLabel: (p.toolbar?.likeCountLiked || '').trim(),
            liked: toolbar?.likeState === 'TOOLBAR_LIKE_STATE_LIKED',
            likeAction: commentAction(surface?.likeCommand),
            unlikeAction: commentAction(surface?.unlikeCommand),
          });
        }
      } else if (thread?.comment?.commentRenderer) {
        // Older response shape.
        const cr = thread.comment.commentRenderer;
        const likesLabel = cr.voteCount?.simpleText || '';
        comments.push({
          id: cr.commentId,
          author: cr.authorText?.simpleText || '',
          avatar: cr.authorThumbnail?.thumbnails?.[0]?.url || '',
          text: (cr.contentText?.runs || []).map((r) => r.text).join(''),
          likes: parseCount(likesLabel),
          likesLabel: likesLabel.trim(),
        });
      } else if (item.continuationItemRenderer) {
        nextToken = item.continuationItemRenderer.continuationEndpoint?.continuationCommand?.token ||
          item.continuationItemRenderer.button?.buttonRenderer?.command?.continuationCommand?.token || null;
      }
    }
    return { comments, next: nextToken };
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
      const { comments, next: nextToken } = parseComments(response);
      onPage(comments);
      token = nextToken !== token ? nextToken : null;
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
      likes: comment.likes || 0,
      likesLabel: comment.likesLabel || '',
      commentId: comment.id,
      key: `${comment.id}@${s.time}`,
    }));
  }

  const byLikes = (a, b) => (b.likes || 0) - (a.likes || 0);

  // ---------------------------------------------------------------------------
  // Cache: only comments that contain a timestamp, per video, for CACHE_TTL_MS (less for new videos)
  // ---------------------------------------------------------------------------

  for (const old of ['cache', 'cache2']) if (GM_getValue(old, null)) GM_setValue(old, {}); // free old caches' space

  function readCache() {
    const cache = GM_getValue(CACHE_KEY, {});
    const now = Date.now();
    for (const [id, entry] of Object.entries(cache)) {
      if (now - entry.t > (entry.ttl || CACHE_TTL_MS)) delete cache[id];
    }
    return cache;
  }

  function cachedComments(videoId) {
    return readCache()[videoId]?.comments || null;
  }

  function saveCache(videoId, comments, ttl = CACHE_TTL_MS) {
    const cache = readCache();
    cache[videoId] = { t: Date.now(), ttl, comments };
    const ids = Object.keys(cache).sort((a, b) => cache[b].t - cache[a].t);
    for (const id of ids.slice(CACHE_MAX_VIDEOS)) delete cache[id];
    GM_setValue(CACHE_KEY, cache);
  }

  // When the video went up (or its stream started), from the player; null when the player doesn't say.
  function publishedAt(videoId) {
    const response = getPlayer()?.getPlayerResponse?.();
    if (response?.videoDetails?.videoId !== videoId) return null;
    const mf = response.microformat?.playerMicroformatRenderer;
    const t = Date.parse(mf?.liveBroadcastDetails?.startTimestamp || mf?.publishDate || mf?.uploadDate || '');
    return Number.isFinite(t) ? t : null;
  }

  // New videos keep getting comments, so their results are read again sooner. Without a date,
  // a video whose comments all fit in a few pages is treated as new.
  function cacheTtl(videoId, commentsRead, readAll) {
    const published = publishedAt(videoId);
    if (published == null) return readAll && commentsRead < 200 ? NEW_VIDEO_TTL_MS : CACHE_TTL_MS;
    const age = Date.now() - published;
    if (age < 24 * HOUR_MS) return NEW_VIDEO_TTL_MS;
    if (age < 7 * 24 * HOUR_MS) return RECENT_VIDEO_TTL_MS;
    return CACHE_TTL_MS;
  }

  function cacheLiked(videoId, id, liked) {
    const cache = readCache();
    const comment = cache[videoId]?.comments.find((c) => c.id === id);
    if (!comment) return;
    comment.liked = liked;
    GM_setValue(CACHE_KEY, cache);
  }

  function dropCache(videoId) {
    const cache = readCache();
    delete cache[videoId];
    GM_setValue(CACHE_KEY, cache);
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  GM_addStyle(`
    /* Also carries YouTube's ytp-progress-list class, so it grows and shrinks exactly like the red bar. */
    .${PREFIX}-bar {
      position: absolute !important; inset: 0; background: transparent !important;
      pointer-events: none; z-index: 35; overflow: visible !important;
    }
    /* --heat runs from 0 (a lone comment) to 1 (the most talked-about moment): busier moments are more opaque. */
    .${PREFIX}-stamp {
      position: absolute; bottom: 0; height: 100%;
      width: 3px; margin-left: -1.5px; border-radius: 1px;
      background: rgba(255, 255, 255, calc(${MIN_TICK_OPACITY} + var(--heat, 0) * ${1 - MIN_TICK_OPACITY}));
    }
    /* Sits right on top of the thumbnail, in place of YouTube's "Pull up" hint. Wider than the thumbnail so the
       comment is readable; centred on it, then nudged (--shift) so it never runs past the progress bar's ends. */
    .${PREFIX}-previews {
      position: absolute; bottom: calc(100% + 6px); left: 50%; width: ${PREVIEW_WIDTH_PX}px;
      transform: translateX(calc(-50% + var(--${PREFIX}-shift, 0px)));
      display: flex; flex-direction: column; gap: 4px; pointer-events: none; text-align: left; z-index: 70;
    }
    .${PREFIX}-has-preview .ytp-tooltip-edu { display: none !important; }
    /* Shorts: the point the hover cards hang from, on top of the thumbnail or on the bar under the mouse. */
    .${PREFIX}-anchor { position: absolute; top: 0; left: 0; width: 0; height: 0; pointer-events: none; z-index: 70; }
    .${PREFIX}-preview {
      background: #212121; color: #fff; border-radius: 8px; padding: 8px 10px;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
      font-family: "YouTube Sans", "Roboto", Arial, sans-serif; white-space: normal;
    }
    .${PREFIX}-author { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; color: #aaa; }
    .${PREFIX}-author img { width: 18px; height: 18px; border-radius: 50%; flex: none; }
    .${PREFIX}-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .${PREFIX}-likes { margin-left: auto; display: flex; align-items: center; gap: 3px; flex: none; font-weight: 400; }
    .${PREFIX}-likes svg { width: 14px; height: 14px; fill: currentColor; }
    .${PREFIX}-likes svg path { fill: currentColor; }
    .${PREFIX}-likes.${PREFIX}-liked { color: #fff; }
    /* In pop-ups the like count is YouTube's like button: click to like or unlike. */
    .${PREFIX}-likes.${PREFIX}-can-like {
      pointer-events: auto; cursor: pointer; border-radius: 12px;
      padding: 2px 6px; margin: -2px -6px -2px auto; transition: background-color 0.1s;
    }
    .${PREFIX}-likes.${PREFIX}-can-like:hover { background: rgba(255, 255, 255, 0.2); }
    .${PREFIX}-likes.${PREFIX}-busy { opacity: 0.6; cursor: progress; }
    .${PREFIX}-text {
      margin-top: 4px; font-size: 13px; line-height: 18px; font-weight: 400;
      display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden;
      word-break: break-word;
    }
    .${PREFIX}-text b { color: #3ea6ff; font-weight: 500; }
    .${PREFIX}-more { font-size: 12px; color: #aaa; text-align: center; }

    /* Full screen, controls hidden: a white pixel shoots up from the bottom edge as playback passes a comment.
       Busier moments shoot a brighter one, like their tick on the progress bar. */
    .${PREFIX}-spark {
      position: absolute; bottom: 0; width: 3px; height: 3px; margin-left: -1.5px;
      background: rgba(255, 255, 255, calc(${MIN_TICK_OPACITY} + var(--heat, 0) * ${1 - MIN_TICK_OPACITY}));
      box-shadow: 0 0 3px rgba(0, 0, 0, 0.6); pointer-events: none; z-index: 60;
      animation: ${PREFIX}-spark 1.2s cubic-bezier(0.2, 0.8, 0.4, 1) forwards;
    }
    @keyframes ${PREFIX}-spark {
      0% { transform: translateY(100%); opacity: 1; }
      100% { transform: translateY(-48px); opacity: 0; }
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
    /* Shorts: narrow, tall player with buttons along the top and the title and channel along the bottom. */
    .${PREFIX}-popups.${PREFIX}-shorts { width: min(340px, 84%); }
    .${PREFIX}-popups.${PREFIX}-shorts.${PREFIX}-pos-top-left,
    .${PREFIX}-popups.${PREFIX}-shorts.${PREFIX}-pos-top,
    .${PREFIX}-popups.${PREFIX}-shorts.${PREFIX}-pos-top-right { top: 72px; }
    .${PREFIX}-popups.${PREFIX}-shorts.${PREFIX}-pos-bottom-left,
    .${PREFIX}-popups.${PREFIX}-shorts.${PREFIX}-pos-bottom,
    .${PREFIX}-popups.${PREFIX}-shorts.${PREFIX}-pos-bottom-right { bottom: 140px; }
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
    .${PREFIX}-popup .${PREFIX}-more { margin-top: 6px; text-align: left; color: rgba(255, 255, 255, 0.7); }
    .ytp-fullscreen .${PREFIX}-popup .${PREFIX}-text { font-size: 16px; line-height: 22px; }
    @keyframes ${PREFIX}-in {
      from { opacity: 0; transform: translate(var(--${PREFIX}-dx), var(--${PREFIX}-dy)); }
      to { opacity: 1; transform: none; }
    }

    /* Our sub-panels in the player's gear menu: YouTube's own ytp-panel markup, plus a scroll cap. */
    .${PREFIX}-panel .ytp-panel-menu { overflow-y: auto; }
    .${PREFIX}-panel .ytp-menuitem-label, .${PREFIX}-panel .ytp-menuitem-content,
    .${PREFIX}-menuitem .ytp-menuitem-label, .${PREFIX}-menuitem .ytp-menuitem-content { white-space: nowrap; }

    /* Pop-up position picker: a 3×3 grid shaped like the player, "Off" in the middle. Tiles look like
       YouTube's chips: a faint layer, brighter on hover, solid when picked. The gear menu is always dark;
       the Shorts menu follows YouTube's theme through its own colour variables. */
    .${PREFIX}-grid {
      display: grid; grid-template-columns: repeat(3, var(--${PREFIX}-tile-w, 1fr)); justify-content: center;
      gap: 6px; padding: 12px;
      --${PREFIX}-tile: rgba(255, 255, 255, 0.1); --${PREFIX}-tile-hover: rgba(255, 255, 255, 0.2);
      --${PREFIX}-tile-on: #f1f1f1; --${PREFIX}-tile-on-fg: #0f0f0f; color: #eee;
    }
    .${PREFIX}-panel .ytp-panel-menu:has(> .${PREFIX}-grid) { display: block; }
    .${PREFIX}-grid.${PREFIX}-sheet-grid {
      padding: 8px 16px 16px;
      --${PREFIX}-tile: var(--yt-spec-10-percent-layer, rgba(255, 255, 255, 0.1));
      --${PREFIX}-tile-hover: var(--yt-spec-20-percent-layer, rgba(255, 255, 255, 0.2));
      --${PREFIX}-tile-on: var(--yt-spec-text-primary, #f1f1f1);
      --${PREFIX}-tile-on-fg: var(--yt-spec-text-primary-inverse, #0f0f0f);
      color: var(--yt-spec-text-primary, #f1f1f1);
    }
    .${PREFIX}-tile {
      position: relative; aspect-ratio: 16 / 10; min-width: 48px; border-radius: 8px; cursor: pointer;
      background: var(--${PREFIX}-tile); color: inherit; display: flex; align-items: center; justify-content: center;
      outline: none; transition: background-color 0.1s;
    }
    .${PREFIX}-tile:hover, .${PREFIX}-tile:focus-visible { background: var(--${PREFIX}-tile-hover); }
    .${PREFIX}-tile[aria-checked="true"] { background: var(--${PREFIX}-tile-on); color: var(--${PREFIX}-tile-on-fg); }
    .${PREFIX}-tile svg { fill: currentColor; }
    .${PREFIX}-tile svg path { fill: currentColor; }
    .${PREFIX}-tile-bar {
      position: absolute; width: 18px; height: 4px; border-radius: 2px; background: currentColor; opacity: 0.6;
    }
    .${PREFIX}-tile[aria-checked="true"] .${PREFIX}-tile-bar { opacity: 0.9; }
    /* The middle of the grid stands for the video itself: not a choice, just a faint play button. */
    .${PREFIX}-tile-video {
      aspect-ratio: 16 / 10; min-width: 48px; border-radius: 8px; box-sizing: border-box;
      border: 1px dashed var(--${PREFIX}-tile-hover); display: flex; align-items: center; justify-content: center;
      opacity: 0.5;
    }
    .${PREFIX}-tile-video svg, .${PREFIX}-tile-video svg path { fill: currentColor; }
    /* Shown when the shortcut turns pop-ups on or off, where the pop-ups go. */
    .${PREFIX}-popup.${PREFIX}-toast { display: flex; align-items: center; gap: 8px; font-size: 14px; line-height: 20px; }
    .${PREFIX}-toast svg { flex: none; }
    /* The shortcut's key, as a small badge after the label (in the menus and the on/off notice). */
    .${PREFIX}-key {
      display: inline-block; margin-left: 8px; padding: 0 5px; border-radius: 4px; vertical-align: 1px;
      font: 500 12px/16px Roboto, Arial, sans-serif; text-shadow: none; background: rgba(255, 255, 255, 0.2);
    }
    .${PREFIX}-sheet-item .${PREFIX}-key { background: var(--yt-spec-10-percent-layer, rgba(255, 255, 255, 0.2)); }
    .${PREFIX}-grid-note {
      grid-column: 1 / -1; font-size: 12px; line-height: 16px; opacity: 0.7; padding-top: 2px;
      font-family: Roboto, Arial, sans-serif;
    }
  `);

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls.split(' ').map((c) => (c.startsWith('ytp-') ? c : `${PREFIX}-${c}`)).join(' ');
    if (text != null) n.textContent = text;
    return n;
  };

  // The pop-ups shortcut's key as a small badge, like the one in the on/off notice.
  const keyBadge = () => el('span', 'key', POPUP_KEY.toUpperCase());

  const SVG_NS = 'http://www.w3.org/2000/svg';
  function svgIcon(d, size = 24) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'white');
    svg.appendChild(path);
    if (d === ICONS.spark) svg.appendChild(shootingPixel());
    return svg;
  }
  // The spark icon's pixel: shoots up off the bar and fades, then waits a beat and goes again.
  function shootingPixel() {
    const px = document.createElementNS(SVG_NS, 'rect');
    for (const [k, v] of Object.entries({ x: 11, y: 14, width: 2, height: 2, fill: 'white' })) px.setAttribute(k, v);
    const anim = (attr, values) => {
      const a = document.createElementNS(SVG_NS, 'animate');
      for (const [k, v] of Object.entries({
        attributeName: attr, values, keyTimes: '0;0.45;1', dur: '1.8s', repeatCount: 'indefinite',
        calcMode: 'spline', keySplines: '0.2 0.8 0.4 1;0 0 1 1',
      })) a.setAttribute(k, v);
      return a;
    };
    px.append(anim('y', '14;3;3'), anim('opacity', '1;0;0'));
    return px;
  }
  // The pop-up position picker for both menus. Arrow keys move between tiles (hopping over the video in the
  // middle); Enter, Space or a click picks.
  function positionGrid(current, enabled, onPick, extraClass = '') {
    const grid = el('div', `grid${extraClass ? ` ${extraClass}` : ''}`);
    grid.setAttribute('role', 'radiogroup');
    grid.setAttribute('aria-label', 'Pop-up position');
    const tiles = POPUP_GRID.map(([id, barPos]) => {
      if (!id) {
        const video = el('div', 'tile-video');
        video.setAttribute('aria-hidden', 'true');
        video.appendChild(svgIcon(PLAY_ICON, 18));
        return video;
      }
      const tile = el('div', 'tile');
      tile.setAttribute('role', 'menuitemradio');
      tile.setAttribute('aria-checked', String(id === current));
      tile.setAttribute('aria-label', popupLabel(id));
      tile.title = popupLabel(id);
      tile.tabIndex = id === current ? 0 : -1;
      const bar = el('span', 'tile-bar');
      bar.style.cssText = barPos;
      tile.appendChild(bar);
      const pick = (event) => {
        event.stopPropagation();
        event.preventDefault();
        onPick(id);
      };
      tile.addEventListener('click', pick);
      tile.addEventListener('keydown', (event) => {
        const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[event.key];
        if (event.key === 'Enter' || event.key === ' ') { pick(event); return; }
        if (!move) return;
        event.stopPropagation();
        event.preventDefault();
        const i = tiles.indexOf(tile);
        let j = i + move;
        if (tiles[j] && !tiles[j].classList.contains(`${PREFIX}-tile`)) j += move; // the video in the middle
        const sameRow = Math.floor(j / 3) === Math.floor(i / 3);
        if (tiles[j] && (Math.abs(move) === 3 || sameRow)) tiles[j].focus();
      });
      return tile;
    });
    grid.append(...tiles);
    const note = `Pop-ups appear: ${popupLabel(current).toLowerCase()}`;
    grid.appendChild(el('div', 'grid-note', enabled ? note : `${note} (pop-ups are off)`));
    return grid;
  }

  const THUMB_UP = 'M9 21h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2zM1 21h4V9H1v12z';
  // Material icons for the settings panel, so it lines up with YouTube's own icon column.
  const ICONS = {
    popup: 'M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z',
    // The same speech bubble, struck through.
    popupOff: 'M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z' +
      'M2.81 1.39 1.39 2.81l19.8 19.8 1.42-1.42z',
    position: 'M19 11h-8v6h8v-6zm4 8V4.98C23 3.88 22.1 3 21 3H3c-1.1 0-2 .88-2 1.98V19c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2zm-2 .02H3V4.97h18v14.05z',
    likes: 'M21 8h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2c0-1.1-.9-2-2-2zm0 4l-3 7H9V9l4.34-4.34L12.23 10H21v2zM1 9h4v12H1z',
    // The progress bar; svgIcon adds the pixel that shoots up off it, like the sparks in full screen.
    spark: 'M3 17h18v3H3z',
    pages: 'M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z',
    newest: 'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z',
    chapters: 'M2 17h2v.5H3v1h1v.5H2v1h3v-4H2v1zm1-9h1V4H2v1h1v3zm-1 3h1.8L2 13.1v.9h3v-1H3.2L5 10.9V10H2v1zm5-6v2h14V5H7zm0 14h14v-2H7v2zm0-6h14v-2H7v2z',
    rescan: 'M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
  };
  const COMMENT_CLOCK = 'M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H5.17L4 17.17V4h16v12zM12.5 6H11v5l4.25 2.52.75-1.23-3.5-2.08V6z';

  // Shorts have their own player and progress bar; the watch player (#movie_player) stays in the page, hidden.
  const isShorts = () => location.pathname.startsWith('/shorts/');
  const getPlayer = () => document.getElementById(isShorts() ? 'shorts-player' : 'movie_player');
  const getVideo = () => getPlayer()?.querySelector('video');
  function getVideoId() {
    if (location.pathname === '/watch') return new URLSearchParams(location.search).get('v');
    if (isShorts()) return location.pathname.split('/')[2] || null;
    return null;
  }

  // The Shorts progress line of the Short on screen (each Short in the feed has its own).
  function shortsProgressLine() {
    return [...document.querySelectorAll('ytd-reel-video-renderer yt-progress-bar .ytProgressBarLineHost')]
      .find((n) => {
        const r = n.getBoundingClientRect();
        return r.width > 0 && r.bottom > 0 && r.top < innerHeight;
      }) || null;
  }

  function videoDuration() {
    const player = getPlayer();
    if (!player || player.classList.contains('ad-showing')) return 0;
    return player.getDuration?.() || getVideo()?.duration || 0;
  }

  let state = { videoId: null, markers: [], keys: new Set(), withTimestamps: new Map(), loading: false, popped: new Set() };

  // How much each moment is talked about: the comments within a short window around it,
  // each counting a bit more when it has lots of likes. Scaled to 0..1 across the video.
  function heatLevels(markers, duration) {
    const span = Math.max(3, duration * 0.005);
    const weight = (m) => 1 + Math.log10(1 + (m.likes || 0));
    const sorted = [...markers].sort((a, b) => a.time - b.time);
    const heat = new Map();
    let lo = 0;
    let hi = 0;
    let sum = 0;
    for (const m of sorted) {
      while (hi < sorted.length && sorted[hi].time <= m.time + span) sum += weight(sorted[hi++]);
      while (sorted[lo].time < m.time - span) sum -= weight(sorted[lo++]);
      heat.set(m, sum);
    }
    const values = [...heat.values()];
    const min = Math.min(...values);
    const max = Math.max(...values);
    for (const [m, h] of heat) heat.set(m, max > min ? (h - min) / (max - min) : 0);
    return heat;
  }

  // The chapters of the watch player's bar, each as the share of the video it covers. YouTube grows only the
  // hovered chapter, so the ticks go inside each chapter and grow with it. Each chapter is "calc(P% - Gpx)" wide
  // (G is the gap before the next one); null when there's no chapter to draw into.
  function chapterBoxes(container) {
    const nodes = [...container.querySelectorAll(':scope > .ytp-chapter-hover-container')]
      .filter((n) => n.offsetWidth > 0);
    if (!nodes.length) return null;
    const parsed = nodes.map((n) => {
      const w = n.style.width.replace(/\s+/g, ' ');
      const m = w.match(/^calc\(([\d.]+)% - ([\d.]+)px\)$/) || w.match(/^([\d.]+)%$/);
      return m ? { node: n, span: parseFloat(m[1]) / 100, gap: m[2] ? parseFloat(m[2]) : 0 } : null;
    });
    let boxes;
    if (parsed.every(Boolean)) {
      let start = 0;
      boxes = parsed.map((b) => { const box = { ...b, start }; start += b.span; return box; });
    } else {
      // Unknown width format: measure instead (exact until the player is resized, then redrawn on play).
      const c = container.getBoundingClientRect();
      if (!c.width) return null;
      boxes = nodes.map((n) => {
        const r = n.getBoundingClientRect();
        return { node: n, start: (r.left - c.left) / c.width, span: r.width / c.width, gap: 0 };
      });
    }
    return boxes.filter((b) => b.span > 0).length ? boxes.filter((b) => b.span > 0) : null;
  }

  // Redraw when YouTube (or an extension such as SponsorBlock) rebuilds the chapters.
  const watchedContainers = new WeakSet();
  let renderQueued = false;
  function watchContainer(container) {
    if (watchedContainers.has(container)) return;
    watchedContainers.add(container);
    new MutationObserver((records) => {
      const ours = (n) => n instanceof Element && n.classList.contains(`${PREFIX}-bar`);
      if (records.every((r) => [...r.addedNodes, ...r.removedNodes].every(ours)) || renderQueued) return;
      renderQueued = true;
      requestAnimationFrame(() => { renderQueued = false; render(); });
    }).observe(container, { childList: true });
  }

  function render() {
    const shorts = isShorts();
    const container = shorts ? shortsProgressLine()
      : document.querySelector('#movie_player .ytp-chapters-container') ||
        document.querySelector('#movie_player .ytp-progress-bar');
    const duration = videoDuration();
    const show = container && duration && state.markers.length && getVideoId() === state.videoId;
    const boxes = show && !shorts ? chapterBoxes(container) : null;
    const hosts = !show ? [] : boxes ? boxes.map((b) => b.node) : [container];
    // A bar left on another Short's line, the hidden watch player or an old chapter is stale.
    document.querySelectorAll(`.${PREFIX}-bar`).forEach((b) => { if (!hosts.includes(b.parentElement)) b.remove(); });
    if (!show) return;
    if (!shorts) watchContainer(container);
    const markers = state.markers.filter((m) => m.time <= duration);
    const heat = heatLevels(markers, duration);
    // Hottest last, so it's drawn on top of quieter ticks at the same spot.
    markers.sort((a, b) => heat.get(a) - heat.get(b));
    const frags = hosts.map(() => document.createDocumentFragment());
    for (const m of markers) {
      const f = m.time / duration;
      const s = el('div', 'stamp');
      if (boxes) {
        let i = boxes.findIndex((b) => f < b.start + b.span);
        if (i < 0) i = boxes.length - 1;
        const b = boxes[i];
        // Inside the chapter, which is (span × bar width − gap) wide: offset (f − start) × bar width.
        const k = (f - b.start) / b.span;
        s.style.left = b.gap ? `calc(${k * 100}% + ${k * b.gap}px)` : `${k * 100}%`;
        frags[i].appendChild(s);
      } else {
        s.style.left = `${f * 100}%`;
        frags[0].appendChild(s);
      }
      s.style.setProperty('--heat', heat.get(m).toFixed(2));
    }
    hosts.forEach((host, i) => {
      let bar = host.querySelector(`:scope > .${PREFIX}-bar`);
      if (!bar) {
        bar = host.appendChild(el('div', 'bar'));
        // Same class and parent as YouTube's red bar, so it grows and shrinks with it.
        if (!shorts) bar.classList.add('ytp-progress-list');
      }
      bar.replaceChildren(frags[i]);
    });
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
    if (added) {
      render();
      updateGearItem();
    }
  }

  // ---------------------------------------------------------------------------
  // Hover preview and click-to-seek
  // ---------------------------------------------------------------------------

  function markersNear(event) {
    const progress = progressBar();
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
    // Most-liked first, so the best comment is the one you see.
    const closest = near[0].pos;
    return near
      .filter(({ pos }) => Math.abs(pos - closest) < OVERLAP_PX)
      .map(({ m }) => m)
      .filter((m, i, all) => all.findIndex((o) => o.commentId === m.commentId) === i)
      .sort(byLikes);
  }

  // Outlined thumb until you've liked the comment, then filled, like YouTube's own button.
  function likeNode(c, canLike) {
    const likes = el('span', `likes${c.liked ? ' liked' : ''}${canLike ? ' can-like' : ''}`);
    likes.dataset.comment = c.id || '';
    const label = c.liked ? c.likedLabel || String((c.likes || 0) + 1) : c.likesLabel || (c.likes ? String(c.likes) : '');
    likes.append(svgIcon(c.liked ? THUMB_UP : ICONS.likes, 14), label);
    if (canLike) {
      likes.title = c.liked ? 'Unlike' : 'Like';
      likes.setAttribute('role', 'button');
      likes.setAttribute('aria-pressed', String(!!c.liked));
      // Keep the click to the button: the player would otherwise pause, or go full screen on a double click.
      for (const type of ['mousedown', 'mouseup', 'dblclick', 'pointerdown', 'pointerup']) {
        likes.addEventListener(type, (event) => event.stopPropagation());
      }
      likes.addEventListener('click', (event) => {
        event.stopPropagation();
        event.preventDefault();
        toggleLike(c);
      });
    }
    return likes;
  }

  function redrawLikes(c) {
    document.querySelectorAll(`.${PREFIX}-likes[data-comment="${CSS.escape(c.id)}"]`).forEach((n) => {
      n.replaceWith(likeNode(c, n.classList.contains(`${PREFIX}-can-like`)));
    });
  }

  // Shown as done straight away; put back if YouTube refuses it.
  const liking = new Set();
  async function toggleLike(c) {
    if (liking.has(c.id)) return;
    liking.add(c.id);
    const videoId = state.videoId;
    const liked = !c.liked;
    c.liked = liked;
    redrawLikes(c);
    document.querySelectorAll(`.${PREFIX}-likes[data-comment="${CSS.escape(c.id)}"]`)
      .forEach((n) => n.classList.add(`${PREFIX}-busy`));
    try {
      await innertube('comment/perform_comment_action', { actions: [liked ? c.likeAction : c.unlikeAction] });
      cacheLiked(videoId, c.id, liked);
    } catch (e) {
      console.warn('[comment-timestamps] like failed', e);
      c.liked = !liked;
    } finally {
      liking.delete(c.id);
      redrawLikes(c);
    }
  }

  function previewNode(m, clickable = false) {
    const card = el('div', 'preview');
    const author = el('div', 'author');
    if (m.avatar) {
      const img = document.createElement('img');
      img.src = m.avatar;
      img.referrerPolicy = 'no-referrer';
      author.appendChild(img);
    }
    author.appendChild(el('span', 'name', m.author));
    const comment = state.withTimestamps.get(m.commentId) || m;
    const canLike = clickable && !!(comment.likeAction && comment.unlikeAction);
    if (comment.likes || comment.liked || canLike) author.appendChild(likeNode(comment, canLike));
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

  // The bar the mouse measures against, and the box YouTube shows the thumbnail in while hovering it.
  // Shorts use their own progress bar and storyboard instead of the watch player's .ytp-* ones.
  const progressBar = () => (isShorts() ? shortsProgressLine() : getPlayer()?.querySelector('.ytp-progress-bar'));
  const hoverTooltip = () => (isShorts() ? shortsHoverAnchor() : getPlayer()?.querySelector('.ytp-tooltip'));

  // On Shorts the cards hang from an anchor of ours on the progress bar. YouTube shows a thumbnail above the bar
  // only for Shorts with a storyboard, and draws it after our mousemove handler runs, so the anchor is placed
  // again on the next frame: on top of the thumbnail when there is one, else on the bar under the mouse.
  function shortsHoverAnchor() {
    const bar = shortsProgressLine()?.closest('yt-progress-bar');
    if (!bar) return null;
    return bar.querySelector(`:scope > .${PREFIX}-anchor`) || bar.appendChild(el('div', 'anchor'));
  }

  function placeAnchor(anchor, event) {
    if (!event || !anchor?.classList.contains(`${PREFIX}-anchor`)) return;
    const place = () => {
      if (!anchor.isConnected) return;
      const r = anchor.parentElement.getBoundingClientRect();
      const thumb = anchor.parentElement.querySelector('.ytPlayerStoryboardHost');
      const t = thumb?.offsetWidth ? thumb.getBoundingClientRect() : null;
      const x = t ? t.left + t.width / 2 : event.clientX;
      anchor.style.left = `${Math.max(0, Math.min(r.width, x - r.left))}px`;
      anchor.style.top = `${t ? t.top - r.top : 0}px`;
      const box = anchor.querySelector(`.${PREFIX}-previews`);
      if (box) keepInside(box);
    };
    place();
    requestAnimationFrame(place);
  }

  const BAR_SELECTOR = '#movie_player .ytp-progress-bar-container, ytd-reel-video-renderer yt-progress-bar';

  // Keep the card within the progress bar's ends, so it isn't cut off near the start or end of the video.
  function keepInside(box) {
    const bar = progressBar()?.getBoundingClientRect();
    if (!bar) return;
    box.style.width = `${Math.min(PREVIEW_WIDTH_PX, bar.width)}px`;
    box.style.setProperty(`--${PREFIX}-shift`, '0px');
    const r = box.getBoundingClientRect();
    const shift = r.left < bar.left ? bar.left - r.left : r.right > bar.right ? bar.right - r.right : 0;
    box.style.setProperty(`--${PREFIX}-shift`, `${shift}px`);
  }

  let shownKey = '';
  function showPreviews(near, event) {
    const tooltip = near.length ? hoverTooltip() : document.querySelector(`.${PREFIX}-previews`)?.parentElement;
    document.querySelectorAll(`.${PREFIX}-previews`).forEach((b) => { if (b.parentElement !== tooltip) b.remove(); });
    let box = tooltip?.querySelector(`.${PREFIX}-previews`);
    const key = near.slice(0, MAX_PREVIEWS).map((m) => m.key).join('|');
    tooltip?.classList.toggle(`${PREFIX}-has-preview`, near.length > 0);
    if (!near.length || !tooltip) {
      box?.remove();
      shownKey = '';
      return;
    }
    if (!box || key !== shownKey) {
      shownKey = key;
      if (!box) box = tooltip.appendChild(el('div', 'previews'));
      box.replaceChildren(...near.slice(0, MAX_PREVIEWS).map((m) => previewNode(m)));
      if (near.length > MAX_PREVIEWS) box.appendChild(el('div', 'more', `+${near.length - MAX_PREVIEWS} more`));
    }
    // The thumbnail (or our anchor) follows the mouse, so re-check the edges every move.
    placeAnchor(tooltip, event);
    keepInside(box);
  }

  // Capture phase: the Shorts progress bar stops mouse moves from bubbling up to the document.
  document.addEventListener('mousemove', (event) => {
    if (!state.markers.length) return;
    const onBar = event.target instanceof Element && event.target.closest(BAR_SELECTOR);
    showPreviews(onBar ? markersNear(event) : [], event);
  }, { passive: true, capture: true });

  // Snap to the exact comment time: at this zoom a pixel can be several seconds.
  document.addEventListener('mouseup', (event) => {
    if (!(event.target instanceof Element) || !event.target.closest(BAR_SELECTOR)) return;
    const near = markersNear(event);
    if (!near.length) return;
    const time = near[0].time;
    setTimeout(() => {
      const player = getPlayer();
      if (player?.seekTo) player.seekTo(time, true);
      else if (getVideo()) getVideo().currentTime = time;
    }, 0);
  }, true);

  // ---------------------------------------------------------------------------
  // While playing: full-screen sparks and comment pop-ups (both off by default)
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

  function spark(player, time, duration, heat) {
    if (!player.classList.contains('ytp-fullscreen') || !player.classList.contains('ytp-autohide')) return;
    const bar = player.querySelector('.ytp-progress-bar');
    if (!bar) return;
    const p = player.getBoundingClientRect();
    const b = bar.getBoundingClientRect();
    const px = el('div', 'spark');
    px.style.left = `${b.left - p.left + (time / duration) * b.width}px`;
    px.style.setProperty('--heat', heat.toFixed(2));
    px.addEventListener('animationend', () => px.remove());
    player.appendChild(px);
  }

  // Comments reaching the same moment share one card: the most-liked one, plus "+N more".
  function popup(player, markers) {
    const shown = markers
      .map((m) => ({ ...m, text: withoutTimestamps(m.text), label: '' }))
      .filter((m) => m.text)
      .sort(byLikes);
    if (!shown.length) return;
    const card = previewNode(shown[0], true);
    card.className = `${PREFIX}-popup`;
    if (shown.length > 1) {
      card.appendChild(el('div', 'more', `+${shown.length - 1} more comment${shown.length > 2 ? 's' : ''} at this moment`));
    }
    showCard(player, card);
    const seconds = Math.min(10, 4 + shown[0].text.length * 0.045);
    const now = getVideo()?.currentTime ?? shown[0].time;
    timedCards.set(card, { from: Math.min(...markers.map((m) => m.time)), until: now + seconds });
  }

  // Comment cards on screen, each with the stretch of the video it belongs to. They follow the video's time
  // rather than the clock, so a card stays put while the video is paused or buffering.
  const timedCards = new Map();
  let cardsTime = 0; // the video time at the last check

  // Fades out the cards whose stretch is over, or that a seek has left behind.
  function expireCards(now) {
    const duration = videoDuration();
    // A Short that just started over: carry its cards into the new loop instead of cutting them off.
    const looped = isShorts() && duration > 0 && now < 1 && cardsTime > duration - 1;
    cardsTime = now;
    for (const [card, span] of timedCards) {
      if (looped) {
        span.from -= duration;
        span.until -= duration;
      }
      if (!card.isConnected) timedCards.delete(card);
      else if (now < span.from || now >= span.until) fadeCard(card);
    }
  }

  // At the end the video's time stops, so whatever a card has left runs on the clock.
  document.addEventListener('ended', (event) => {
    if (event.target !== getVideo()) return;
    for (const [card, span] of timedCards) {
      setTimeout(() => {
        if (event.target.ended) fadeCard(card);
      }, Math.max(0, span.until - event.target.currentTime) * 1000);
    }
  }, true);

  function fadeCard(card) {
    timedCards.delete(card);
    card.classList.add(`${PREFIX}-out`);
    setTimeout(() => card.remove(), 300);
  }

  // Puts a card in the pop-up area, in the picked corner or edge.
  function showCard(player, card) {
    let box = player.querySelector(`.${PREFIX}-popups`);
    if (!box) box = player.appendChild(el('div', 'popups'));
    box.className = `${PREFIX}-popups ${PREFIX}-pos-${popupPosition()}${isShorts() ? ` ${PREFIX}-shorts` : ''}`;
    box.appendChild(card);
    while (box.children.length > MAX_POPUPS) box.firstElementChild.remove();
  }

  // The shortcut key: turns pop-ups on or off for what's on screen, and says so where they appear.
  function togglePopups() {
    const player = getPlayer();
    if (!player) return;
    const on = !popupsEnabled();
    setters[isShorts() ? 'shortsPopupsEnabled' : 'popupsEnabled'](on);
    clearPopups();
    const toast = el('div', 'popup toast');
    const text = el('span', null, `Comment pop-ups ${on ? 'on' : 'off'}`);
    text.appendChild(keyBadge());
    toast.append(svgIcon(on ? ICONS.popup : ICONS.popupOff, 20), text);
    showCard(player, toast);
    setTimeout(() => fadeCard(toast), 1500);
  }

  // Ignored while typing (search box, comment box) and with a modifier held (Shift+P is YouTube's previous video).
  document.addEventListener('keydown', (event) => {
    if (event.key?.toLowerCase() !== POPUP_KEY || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    const t = event.target;
    if (t instanceof Element && (t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') ||
      t.isContentEditable)) return;
    if (!getVideoId()) return;
    event.stopPropagation();
    event.preventDefault();
    togglePopups();
  }, true);

  function onTimeUpdate(event) {
    const video = event.target;
    const player = getPlayer();
    if (!(video instanceof HTMLVideoElement) || !player?.contains(video)) return;
    const now = video.currentTime;
    const prev = lastTime;
    lastTime = now;
    expireCards(now);
    if (prev == null || video.paused || now <= prev || now - prev > MAX_JUMP_S) return;
    if (!state.markers.length || getVideoId() !== state.videoId) return;
    const popups = popupsEnabled();
    const sparks = settings.fullscreenPeek && !isShorts();
    if (!sparks && !popups) return;
    const duration = videoDuration();
    if (!duration) return;
    const passed = state.markers.filter((m) => m.time > prev && m.time <= now);
    if (!passed.length) return;
    if (sparks) {
      // Same opacity as the tick on the progress bar: the busiest marker at that moment.
      const heat = heatLevels(state.markers.filter((m) => m.time <= duration), duration);
      const byTime = new Map();
      for (const m of passed) byTime.set(m.time, Math.max(byTime.get(m.time) ?? 0, heat.get(m) ?? 0));
      for (const [time, h] of byTime) spark(player, time, duration, h);
    }
    if (popups) {
      const minLikes = popupMinLikes();
      // Shorts loop, so there each comment pops up only the first time round.
      const liked = passed
        .filter((m) => (m.likes || 0) >= minLikes)
        .filter((m) => !isShorts() || !state.popped.has(m.key))
        .filter((m, i, all) => all.findIndex((o) => o.commentId === m.commentId) === i);
      liked.forEach((m) => state.popped.add(m.key));
      if (liked.length) popup(player, liked);
    }
  }

  document.addEventListener('timeupdate', onTimeUpdate, true);
  document.addEventListener('seeking', () => { lastTime = null; }, true);

  // ---------------------------------------------------------------------------
  // Settings in the player's gear menu, built from YouTube's own menu markup
  // ---------------------------------------------------------------------------

  const gear = { stack: [], mainPanel: null, mainSize: null, panelSize: null };

  function gearMenu() {
    return getPlayer()?.querySelector('.ytp-settings-menu') || null;
  }

  function gearItemValue() {
    if (state.loading && !state.markers.length) return 'Loading…';
    const n = new Set(state.markers.map((m) => m.commentId)).size;
    return n ? `${n} found` : 'None';
  }

  function updateGearItem() {
    const content = gearMenu()?.querySelector(`.${PREFIX}-menuitem .ytp-menuitem-content`);
    const value = gearItemValue();
    // Only on a real change: the menu observer would otherwise see this write and loop.
    if (content && content.textContent !== value) content.textContent = value;
    const entry = document.querySelector(`.${PREFIX}-sheet-entry .${LI}TrailingSelectionText`);
    if (entry && entry.textContent !== value) entry.textContent = value;
  }

  function menuItem({ label, icon, role = 'menuitem', checked, value, submenu, title, shortcut, onClick }) {
    const item = el('div', 'ytp-menuitem');
    item.setAttribute('role', role);
    item.tabIndex = 0;
    if (title) item.title = title;
    if (checked != null) item.setAttribute('aria-checked', String(checked));
    if (submenu) item.setAttribute('aria-haspopup', 'true');
    if (icon !== undefined) {
      const iconBox = el('div', 'ytp-menuitem-icon');
      if (icon) iconBox.appendChild(svgIcon(icon));
      item.appendChild(iconBox);
    }
    const labelNode = item.appendChild(el('div', 'ytp-menuitem-label', label));
    if (shortcut) labelNode.appendChild(keyBadge());
    if (role === 'menuitemcheckbox') {
      const content = el('div', 'ytp-menuitem-content');
      content.appendChild(el('div', 'ytp-menuitem-toggle-checkbox'));
      item.appendChild(content);
    } else if (value != null) {
      item.appendChild(el('div', 'ytp-menuitem-content', value));
    }
    const activate = (event) => {
      event.stopPropagation();
      event.preventDefault();
      onClick(item);
    };
    item.addEventListener('click', activate);
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') activate(event);
    });
    return item;
  }

  // The root panel and its sub-panels. Each is rebuilt when shown, so values are always current.
  function rootPanel() {
    const toggle = (icon, label, key) => ({
      icon, label, role: 'menuitemcheckbox', checked: settings[key],
      onClick: (item) => {
        setters[key](!settings[key]);
        item.setAttribute('aria-checked', String(settings[key]));
      },
    });
    const choice = (icon, label, key, choices, labelOf) => ({
      icon, label, submenu: true, value: labelOf(settings[key]),
      onClick: () => pushPanel(() => ({
        title: label,
        items: choices.map((c) => ({
          label: labelOf(c), role: 'menuitemradio', checked: c === settings[key],
          onClick: () => { setters[key](c); popPanel(); },
        })),
      })),
    });
    const pages = PAGE_CHOICES.includes(settings.maxPages)
      ? PAGE_CHOICES : [...PAGE_CHOICES, settings.maxPages].sort((a, b) => a - b);
    return {
      title: 'Comment timestamps',
      items: [
        { ...toggle(ICONS.popup, 'Pop-ups while playing', 'popupsEnabled'), shortcut: true },
        {
          icon: ICONS.position, label: 'Pop-up position', submenu: true, value: popupLabel(settings.popupPosition),
          onClick: () => pushPanel(() => ({
            title: 'Pop-up position',
            grid: (pick) => positionGrid(settings.popupPosition, settings.popupsEnabled,
              (id) => { setters.popupPosition(id); pick(); }),
          })),
        },
        choice(ICONS.likes, 'Pop-ups for', 'popupFilter', POPUP_FILTER_IDS, popupFilterLabel),
        toggle(ICONS.spark, 'Comment sparks in full screen', 'fullscreenPeek'),
        choice(ICONS.pages, 'Comment pages per sort', 'maxPages', pages, String),
        toggle(ICONS.newest, 'Also scan newest comments', 'includeNewest'),
        toggle(ICONS.chapters, 'Skip chapter lists', 'skipChapterLists'),
        {
          icon: ICONS.rescan, label: 'Rescan this video', value: '',
          onClick: () => { refresh(); closeGear(); },
        },
      ],
    };
  }

  // A menu too short for the position grid would need a scrollbar: shrink the tiles (keeping the player's
  // shape) until the whole grid fits in whatever scrolls it.
  const MIN_TILE_H = 30;
  function fitGrid(grid) {
    if (!grid?.isConnected) return;
    grid.style.removeProperty(`--${PREFIX}-tile-w`);
    let box = grid.parentElement;
    while (box && box !== document.body &&
      !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) {
      box = box.parentElement;
    }
    const tile = grid.querySelector(`.${PREFIX}-tile`);
    if (!box || box === document.body || !tile) return;
    const extra = box.scrollHeight - box.clientHeight;
    const height = Math.max(MIN_TILE_H, tile.offsetHeight - Math.ceil(extra / 3));
    grid.style.setProperty(`--${PREFIX}-tile-w`, `${Math.floor(height * 1.6)}px`);
  }

  function buildPanel({ title, items, grid }) {
    const panel = el('div', 'ytp-panel panel');
    const header = el('div', 'ytp-panel-header');
    const backBox = el('div', 'ytp-panel-back-button-container');
    const back = el('button', 'ytp-button ytp-panel-back-button');
    back.setAttribute('aria-label', 'Back to previous menu');
    back.addEventListener('click', (event) => { event.stopPropagation(); popPanel(); });
    backBox.appendChild(back);
    const heading = el('span', 'ytp-panel-title', title);
    heading.setAttribute('role', 'heading');
    header.append(backBox, heading);
    const list = el('div', 'ytp-panel-menu');
    list.setAttribute('role', 'menu');
    if (grid) list.appendChild(grid(popPanel));
    else list.append(...items.map(menuItem));
    panel.append(header, list);
    return panel;
  }

  // Shows a panel in place of the current one and sizes the menu to fit it, like YouTube's own sub-menus.
  function showPanel(panel) {
    const menu = gearMenu();
    const content = menu?.querySelector('.ytp-popup-content');
    if (!content) return;
    content.querySelectorAll(`.${PREFIX}-panel`).forEach((p) => p.remove());
    if (gear.mainPanel) gear.mainPanel.style.display = 'none';
    content.appendChild(panel);
    const player = getPlayer();
    const maxHeight = Math.max(160, (player?.clientHeight || 400) - 90);
    const width = Math.min(neededWidth(panel), (player?.clientWidth || 600) - 24);
    const list = panel.querySelector('.ytp-panel-menu');
    const headerHeight = panel.querySelector('.ytp-panel-header').offsetHeight;
    let height = Math.min(panel.scrollHeight, maxHeight);
    list.style.height = `${height - headerHeight}px`;
    const grid = list.querySelector(`.${PREFIX}-grid`);
    if (grid) {
      fitGrid(grid);
      list.style.height = '';
      height = Math.min(panel.scrollHeight, maxHeight);
      list.style.height = `${height - headerHeight}px`;
    }
    gear.panelSize = { width, height };
    applyPanelSize();
    (list.querySelector('[aria-checked="true"]') || list.firstElementChild)?.focus({ preventScroll: true });
  }

  // YouTube resizes the menu to its own (hidden) main panel after a click, so this is re-applied whenever it does.
  function applyPanelSize() {
    const menu = gearMenu();
    const panel = menu?.querySelector(`.${PREFIX}-panel`);
    if (!panel || !gear.panelSize) return;
    const { width, height } = gear.panelSize;
    for (const n of [menu, panel]) {
      if (n.style.width !== `${width}px`) n.style.width = `${width}px`;
      if (n.style.height !== `${height}px`) n.style.height = `${height}px`;
    }
  }

  // Labels don't wrap, so a too-narrow panel overflows: widen it to its content (never narrower than YouTube's).
  function neededWidth(panel) {
    const list = panel.querySelector('.ytp-panel-menu');
    return Math.ceil(Math.max(gear.mainSize?.width || 250, panel.scrollWidth, list?.scrollWidth || 0));
  }

  function pushPanel(build) {
    gear.stack.push(build);
    showPanel(buildPanel(build()));
  }

  function popPanel() {
    gear.stack.pop();
    const build = gear.stack[gear.stack.length - 1];
    if (build) showPanel(buildPanel(build()));
    else restoreMainPanel();
  }

  function restoreMainPanel() {
    const menu = gearMenu();
    menu?.querySelectorAll(`.${PREFIX}-panel`).forEach((p) => p.remove());
    gear.stack = [];
    gear.panelSize = null;
    if (gear.mainPanel) {
      gear.mainPanel.style.display = '';
      if (gear.mainSize && menu) {
        menu.style.width = `${gear.mainSize.width}px`;
        menu.style.height = `${gear.mainSize.height}px`;
      }
    }
    updateGearItem();
  }

  function closeGear() {
    getPlayer()?.querySelector('.ytp-settings-button')?.click();
  }

  // Adds our entry to the main gear panel (above Quality) and grows the menu to fit it.
  function ensureGearItem() {
    const menu = gearMenu();
    if (!menu || menu.style.display === 'none' || gear.stack.length) return;
    const panels = [...menu.querySelectorAll('.ytp-popup-content > .ytp-panel')];
    // Only the main panel has no header; inside a YouTube sub-menu there's nothing to do.
    const main = panels.find((p) => !p.classList.contains(`${PREFIX}-panel`) && !p.querySelector('.ytp-panel-header'));
    const list = main?.querySelector('.ytp-panel-menu');
    if (!list) return;
    gear.mainPanel = main;
    if (!list.querySelector(`.${PREFIX}-menuitem`)) {
      const item = menuItem({
        label: 'Comment timestamps', icon: COMMENT_CLOCK, submenu: true, value: gearItemValue(),
        onClick: () => pushPanel(rootPanel),
      });
      item.classList.add(`${PREFIX}-menuitem`);
      const quality = [...list.children].pop();
      list.insertBefore(item, quality);
    }
    updateGearItem();
    // YouTube sized the menu before our entry was there.
    const player = getPlayer();
    const maxHeight = Math.max(160, (player?.clientHeight || 400) - 90);
    const height = Math.min(list.scrollHeight, maxHeight);
    if (Math.abs(parseFloat(list.style.height) - height) > 1) {
      for (const n of [list, main, menu]) n.style.height = `${height}px`;
    }
    const width = Math.min(Math.ceil(list.scrollWidth), (player?.clientWidth || 600) - 24);
    if (width > menu.offsetWidth + 1) {
      for (const n of [main, menu]) n.style.width = `${width}px`;
    }
    gear.mainSize = { width: menu.offsetWidth, height: menu.offsetHeight };
  }

  // Watch the gear menu open and close (YouTube toggles display on it, and swaps its panels).
  let gearObserver = null;
  function watchGear() {
    const menu = gearMenu();
    if (!menu || gearObserver?.menu === menu) return;
    gearObserver?.disconnect();
    gearObserver = new MutationObserver(() => {
      if (menu.style.display === 'none') {
        if (gear.stack.length) restoreMainPanel();
        return;
      }
      if (gear.stack.length) applyPanelSize();
      else ensureGearItem();
      // Drop the records our own changes just made, so they don't call us again.
      gearObserver.takeRecords();
    });
    gearObserver.menu = menu;
    gearObserver.observe(menu, { attributes: true, attributeFilter: ['style'], childList: true, subtree: true });
  }

  // ---------------------------------------------------------------------------
  // Settings in the Short's ⋮ menu, built from YouTube's own sheet markup
  // ---------------------------------------------------------------------------

  const LI = 'ytListItemViewModel';
  const CHECK = 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z';
  const CHEVRON = 'M9.4 18.4 8.7 17.7l5.6-5.6-5.6-5.7.7-.7 6.3 6.4z';
  const sheet = { dropdown: null, layout: null, chevron: null, open: false };

  // Like el(), but YouTube's class names as they are.
  const yt = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  function sheetIcon(d) {
    const wrap = yt('span', 'ytIconWrapperHost');
    const shape = wrap.appendChild(yt('span', 'yt-icon-shape ytSpecIconShapeHost'));
    const box = shape.appendChild(yt('div'));
    box.style.cssText = 'width: 100%; height: 100%; display: block; fill: currentcolor;';
    if (d) {
      const svg = svgIcon(d);
      svg.querySelector('path').removeAttribute('fill');
      box.appendChild(svg);
    }
    return wrap;
  }

  // YouTube's own chevron when we've seen one, so it matches exactly.
  function chevronNode() {
    if (sheet.chevron) return sheet.chevron.cloneNode(true);
    const n = sheetIcon(CHEVRON);
    n.classList.add(`${LI}ChevronIcon`);
    return n;
  }

  function sheetRow({ icon, label, value, chevron, toggle, checked, radio, title, shortcut, onClick }) {
    const host = yt('div', `${PREFIX}-sheet-item`);
    if (title) host.title = title;
    host.setAttribute('role', radio ? 'menuitemradio' : toggle ? 'menuitemcheckbox' : 'menuitem');
    if (checked != null) host.setAttribute('aria-checked', String(checked));
    host.tabIndex = 0;
    const trailingText = value != null;
    const wrap = host.appendChild(yt('div', `${LI}LayoutWrapper ${LI}Container ${LI}Compact ${LI}Tappable ${LI}InPopup${trailingText ? '' : ` ${LI}NoTrailingText`}`));
    const main = wrap.appendChild(yt('div', `${LI}MainContainer`));
    const lead = main.appendChild(yt('div', `${LI}ImageContainer ${LI}Leading`));
    const iconPath = radio ? (checked ? CHECK : '') : icon;
    if (iconPath !== undefined) {
      const ic = lead.appendChild(sheetIcon(iconPath));
      ic.classList.add(`${LI}Accessory`, `${LI}Image`);
    }
    const textWrap = main.appendChild(yt('div', `${LI}TextWrapper`));
    const titleNode = textWrap.appendChild(yt('div', `${LI}TitleWrapper`))
      .appendChild(yt('span', `ytAttributedStringHost ${LI}Title ytAttributedStringWhiteSpacePreWrap`, label));
    if (shortcut) titleNode.appendChild(keyBadge());
    if (trailingText) {
      main.appendChild(yt('span', `ytAttributedStringHost ${LI}SelectionText ${LI}TrailingSelectionText ytAttributedStringWhiteSpacePreWrap`, value));
    }
    if (chevron) main.appendChild(chevronNode());
    let track = null;
    let knob = null;
    if (toggle) {
      const button = main.appendChild(yt('div', `${LI}Trailing`))
        .appendChild(yt('div', 'ytSwitchButtonViewModelHost'))
        .appendChild(yt('div', 'ytSwitchButtonViewModelButton ytSwitchButtonViewModelTappable'));
      const shape = button.appendChild(yt('div', 'ytSwitchShapeHost'));
      track = shape.appendChild(yt('div', 'ytSwitchShapeTrack'));
      knob = shape.appendChild(yt('div', 'ytSwitchShapeKnob'));
    }
    const paint = (on) => {
      track?.classList.toggle('ytSwitchShapeTrackActive', on);
      knob?.classList.toggle('ytSwitchShapeKnobActive', on);
    };
    if (toggle) paint(checked);
    const activate = (event) => {
      event.stopPropagation();
      event.preventDefault();
      onClick(host, paint);
    };
    host.addEventListener('click', activate);
    host.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') activate(event);
    });
    return host;
  }

  // Shorts settings: their own pop-up settings, and the comment-reading ones shared with videos.
  function shortsRootPanel() {
    const toggle = (icon, label, key) => ({
      icon, label, toggle: true, checked: settings[key],
      onClick: (row, paint) => {
        setters[key](!settings[key]);
        row.setAttribute('aria-checked', String(settings[key]));
        paint(settings[key]);
      },
    });
    const choice = (icon, label, key, choices, labelOf) => ({
      icon, label, chevron: true, value: labelOf(settings[key]),
      onClick: () => showSheet(() => ({
        title: label,
        items: choices.map((c) => ({
          label: labelOf(c), radio: true, checked: c === settings[key],
          onClick: () => { setters[key](c); showSheet(shortsRootPanel); },
        })),
      })),
    });
    const pages = PAGE_CHOICES.includes(settings.maxPages)
      ? PAGE_CHOICES : [...PAGE_CHOICES, settings.maxPages].sort((a, b) => a - b);
    return {
      title: 'Comment timestamps',
      items: [
        { ...toggle(ICONS.popup, 'Pop-ups while playing', 'shortsPopupsEnabled'), shortcut: true },
        {
          icon: ICONS.position, label: 'Pop-up position', chevron: true, value: popupLabel(settings.shortsPopupPosition),
          onClick: () => showSheet(() => ({
            title: 'Pop-up position',
            grid: () => positionGrid(settings.shortsPopupPosition, settings.shortsPopupsEnabled, (id) => {
              setters.shortsPopupPosition(id);
              showSheet(shortsRootPanel);
            }, 'sheet-grid'),
          })),
        },
        choice(ICONS.likes, 'Pop-ups for', 'shortsPopupFilter', POPUP_FILTER_IDS, popupFilterLabel),
        choice(ICONS.pages, 'Comment pages per sort', 'maxPages', pages, String),
        toggle(ICONS.newest, 'Also scan newest comments', 'includeNewest'),
        toggle(ICONS.chapters, 'Skip chapter lists', 'skipChapterLists'),
        {
          icon: ICONS.rescan, label: 'Rescan this Short',
          onClick: () => { refresh(); sheet.dropdown?.close?.(); },
        },
      ],
    };
  }

  // Shows our panel in the open menu in place of YouTube's, the way its Captions sub-menu does.
  function showSheet(build) {
    const { layout, dropdown } = sheet;
    if (!layout?.isConnected) return;
    const { title, items, grid } = build();
    layout.querySelectorAll(`:scope > .${PREFIX}-sheet`).forEach((n) => n.remove());
    for (const c of layout.children) {
      if (c.hasAttribute(`data-${PREFIX}-hidden`)) continue;
      c.setAttribute(`data-${PREFIX}-hidden`, c.style.display);
      c.style.display = 'none';
    }
    const header = layout.appendChild(yt('div', `ytContextualSheetLayoutHeaderContainer ${PREFIX}-sheet`));
    header.appendChild(yt('div', 'ytPanelHeaderViewModelHost'))
      .appendChild(yt('div', 'ytPanelHeaderViewModelTitleWrapper'))
      .appendChild(yt('h2', 'ytPanelHeaderViewModelTitleHeader ytPanelHeaderViewModelTitleHeaderNonInteractive'))
      .appendChild(yt('span', 'ytAttributedStringHost ytPanelHeaderViewModelTitle ytAttributedStringWhiteSpacePreWrap', title));
    const content = layout.appendChild(yt('div', `ytContextualSheetLayoutContentContainer ${PREFIX}-sheet`));
    const list = content.appendChild(yt('div', 'ytListViewModelHost'));
    list.setAttribute('role', 'menu');
    if (grid) list.appendChild(grid());
    else list.append(...items.map(sheetRow));
    sheet.open = true;
    dropdown?.refit?.();
    const sheetGrid = list.querySelector(`.${PREFIX}-grid`);
    if (sheetGrid) requestAnimationFrame(() => { fitGrid(sheetGrid); dropdown?.refit?.(); });
    (list.querySelector('[aria-checked="true"]') || list.firstElementChild)?.focus({ preventScroll: true });
  }

  // Puts YouTube's menu back as it was (and takes our entry out, in case the menu is reused for another).
  function restoreSheet() {
    const { layout } = sheet;
    document.querySelectorAll(`.${PREFIX}-sheet, .${PREFIX}-sheet-entry`).forEach((n) => n.remove());
    layout?.querySelectorAll(`[data-${PREFIX}-hidden]`).forEach((c) => {
      c.style.display = c.getAttribute(`data-${PREFIX}-hidden`);
      c.removeAttribute(`data-${PREFIX}-hidden`);
    });
    Object.assign(sheet, { dropdown: null, layout: null, open: false });
  }

  function openShortsMenu() {
    const container = document.querySelector('ytd-popup-container');
    if (!container) return null;
    return [...container.querySelectorAll('tp-yt-iron-dropdown')].find((d) =>
      d.style.display !== 'none' && d.getAttribute('aria-hidden') !== 'true' &&
      d.positionTarget?.closest?.('ytd-shorts-player-controls')) || null;
  }

  // Adds our entry under YouTube's own sub-menus (Captions, Playback speed) when a Short's ⋮ menu opens.
  function checkShortsMenu() {
    const dropdown = isShorts() ? openShortsMenu() : null;
    if (sheet.dropdown && sheet.dropdown !== dropdown) restoreSheet();
    if (!dropdown || sheet.open) return;
    const list = dropdown.querySelector('yt-sheet-view-model yt-list-view-model');
    if (!list) return;
    sheet.dropdown = dropdown;
    sheet.layout = list.closest('yt-contextual-sheet-layout');
    // YouTube reuses the list for its own sub-menus (which have a title): the entry only belongs on the main one.
    if (sheet.layout?.querySelector(':scope > .ytContextualSheetLayoutHeaderContainer yt-panel-header-view-model')) {
      list.querySelectorAll(`.${PREFIX}-sheet-entry`).forEach((n) => n.remove());
      return;
    }
    if (list.querySelector(`.${PREFIX}-sheet-entry`)) return;
    const rows = [...list.children];
    const after = rows.filter((r) => r.querySelector(`.${LI}ChevronIcon`)).pop() || rows[rows.length - 1];
    const chevron = after?.querySelector(`.${LI}ChevronIcon`);
    if (chevron) sheet.chevron = chevron.cloneNode(true);
    const entry = sheetRow({
      icon: COMMENT_CLOCK, label: 'Comment timestamps', value: gearItemValue(), chevron: true,
      onClick: () => showSheet(shortsRootPanel),
    });
    entry.classList.add(`${PREFIX}-sheet-entry`);
    list.insertBefore(entry, after ? after.nextSibling : null);
    dropdown.refit?.();
  }

  let sheetObserver = null;
  let sheetQueued = false;
  function watchShortsMenu() {
    const container = document.querySelector('ytd-popup-container');
    if (!container || sheetObserver?.container === container) return;
    sheetObserver?.disconnect();
    sheetObserver = new MutationObserver(() => {
      if (sheetQueued) return;
      sheetQueued = true;
      requestAnimationFrame(() => { sheetQueued = false; checkShortsMenu(); });
    });
    sheetObserver.container = container;
    sheetObserver.observe(container, { attributes: true, attributeFilter: ['style', 'aria-hidden'], childList: true, subtree: true });
  }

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
    state = { videoId, markers: [], keys: new Set(), withTimestamps: new Map(), loading: !!videoId, popped: new Set() };
    lastTime = null;
    document.querySelectorAll(`.${PREFIX}-popups, .${PREFIX}-spark`).forEach((n) => n.remove());
    render();
    updateGearItem();
    if (!videoId) return;
    const isStale = () => state.videoId !== videoId;
    const done = () => {
      if (isStale()) return;
      state.loading = false;
      updateGearItem();
    };

    const cached = cachedComments(videoId);
    if (cached) {
      addComments(cached);
      done();
      return;
    }

    await whenVisible();
    if (isStale()) return;
    try {
      const token = firstCommentsToken(await innertubeNext({ videoId }));
      if (!token || isStale()) return;
      let read = 0;
      const onPage = (comments) => { read += comments.length; addComments(comments); };
      const top = await readPages(token, settings.maxPages, isStale, onPage);
      if (top.stale) return;
      // If Top reached the end, every comment has been read; Newest would only repeat them.
      if (settings.includeNewest && !top.complete) {
        const newest = newestToken(top.first);
        if (newest) {
          await pageDelay();
          if ((await readPages(newest, settings.maxPages, isStale, onPage)).stale) return;
        }
      }
      saveCache(videoId, [...state.withTimestamps.values()], cacheTtl(videoId, read, top.complete));
    } catch (e) {
      console.warn('[comment-timestamps]', e);
    } finally {
      done();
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
    watchGear();
    watchShortsMenu();
    const id = getVideoId();
    if (id !== state.videoId) load(id);
    else render();
  }

  document.addEventListener('yt-navigate-finish', onNavigate);
  // Redraw when the duration becomes known or an ad ends.
  document.addEventListener('durationchange', render, true);
  document.addEventListener('playing', () => { watchGear(); watchShortsMenu(); render(); }, true);
  onNavigate();
})();
