// ==UserScript==
// @name         YouTube Queue – middle-click videos into a synced queue instead of tabs
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-26
// @description  Turns middle-clicks on YouTube videos into a queue saved as a private playlist (so it follows you to other computers, phone and TV), gathers open video tabs into it, and removes videos once you finish them.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/dom.js#sha256=CbkWQmvNSp3Dg/5//xp0xRbqwYgx1Qj7xrcoi05dO5s=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/page.js#sha256=NkVkfmdttBMY2s4XZP7n9bZCu69NCoq4VJlw5x7m7Fw=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/youtube-tooltip.js#sha256=YZjI6MwDxzPu0bn+gZbQsfC8Pq3gWj8ATiZp+6oRDxQ=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/d8c0f3d589f9fa283dd631f9b7a59ef2662fb612/lib/youtube-queue-button.js#sha256=RnepJbINO/FHkf1LzDdxTAMlWumaSqeH4l9irmTq6JY=
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @grant        window.close
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-queue.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-queue.user.js
// ==/UserScript==

(function () {
  'use strict';

  // YouTube's app object lives in the page; the script manager may run us in a separate world.
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  if (window.top !== window.self) return;

  const PLAYLIST_TITLE = 'Queue';
  // Written in the playlist's description. Another computer finds the queue by this text, and a
  // playlist of yours that just happens to be called "Queue" is never touched.
  const MARKER = 'YouTube Queue userscript';
  const DESCRIPTION = `Synced by the ${MARKER}. Keep this text so your other computers can find the queue.`;

  const STALE_MS = 60 * 1000; // re-read the playlist when coming back to a tab after this long
  const FINISHED_GRACE_MS = 12 * 1000; // time after a video ends before it leaves the queue
  const ADD_CHUNK = 50; // videos per request when adding many
  const GATHER_WAIT_MS = 1200; // how long other tabs have to answer
  const TOAST_MS = 7000;
  const SHORT_MAX_SECONDS = 185; // Shorts last up to 3 minutes
  const ANY_VIDEO = 'jNQXAC9IVRw'; // listing your playlists needs some video id; this is YouTube's first video

  const { watchPage } = MouraPage;
  const { addTooltip } = MouraYouTubeTooltip;
  const { decoratePreviews } = MouraYouTubeQueueButton;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    queue: 'M3 5h18v1.5H3V5Zm0 6h18v1.5H3V11Zm0 6h8v1.5H3V17Zm11-2.7v7.4l6.5-3.7-6.5-3.7Z',
    play: 'M6 4v16l14-8L6 4z',
    gear: 'M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.5 7.5 0 0 0-1.7-1L15 3.3h-4l-.4 2.6a7.5 7.5 0 0 0-1.7 1l-2.5-1-2 3.5L6.5 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.8 1.7 1l.4 2.6h4l.4-2.6c.6-.2 1.2-.6 1.7-1l2.5 1 2-3.5L19.4 13ZM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z',
    back: 'M20 11.25H6.9l5.7-5.7-1.1-1.1L4 12l7.5 7.55 1.1-1.1-5.7-5.7H20v-1.5Z',
    // A Short (upright screen) with an arrow to the top.
    shortsUp: 'M4 3h16v1.5H4V3Zm1.5 5h6A1.5 1.5 0 0 1 13 9.5v10a1.5 1.5 0 0 1-1.5 1.5h-6A1.5 1.5 0 0 1 4 19.5v-10A1.5 1.5 0 0 1 5.5 8Zm0 1.5v10h6v-10h-6Zm1.7 2.7 3.3 2.3-3.3 2.3v-4.6ZM17.25 21V10.4l-1.7 1.7-1.05-1.05L18 7.5l3.5 3.55-1.05 1.05-1.7-1.7V21h-1.5Z',
    close: 'm12.7 12 6.65 6.65-.7.7L12 12.7l-6.65 6.65-.7-.7L11.3 12 4.65 5.35l.7-.7L12 11.3l6.65-6.65.7.7L12.7 12z',
  };

  // Changed from the gear in the queue panel. Settings without choices are on/off.
  const SETTINGS = [
    { key: 'middleClick', initial: true, label: 'Middle-click adds to queue', hint: 'Shift + middle-click still opens a tab' },
    { key: 'ctrlClick', initial: false, label: 'Ctrl/Cmd + click adds too', hint: 'Instead of opening a new tab' },
    { key: 'nativeAdd', initial: true, label: 'YouTube\'s “Add to queue” adds here', hint: 'Instead of YouTube\'s own temporary queue' },
    { key: 'previewButton', initial: true, label: 'Queue button on hover previews' },
    { key: 'addTo', initial: 'end', label: 'Add new videos to', choices: [['end', 'End of queue'], ['start', 'Start of queue']] },
    { key: 'autoRemove', initial: true, label: 'Remove finished videos', hint: 'Also the ones you finish on your phone or TV' },
    { key: 'watchedPercent', initial: 95, label: 'Count as finished at', choices: [[80, '80%'], [90, '90%'], [95, '95%'], [99, '99%']] },
    { key: 'closeTabs', initial: true, label: 'Close tabs after gathering', hint: 'Only once their video is safely in the queue' },
    { key: 'gatherPlaying', initial: false, label: 'Gather tabs that are playing' },
    { key: 'badge', initial: true, label: 'Show video count on the button' },
  ];
  const setting = (key) => GM_getValue(key, SETTINGS.find((item) => item.key === key).initial);
  const warn = (...args) => console.warn('[YouTube Queue]', ...args);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ---------------------------------------------------------------------------
  // Local copy of the queue, shared by every YouTube tab of the same account
  // ---------------------------------------------------------------------------

  // { playlistId, items: [{ videoId, setVideoId, title, channel, seconds, percent }], syncedAt, finished: { videoId: time }, shorts: { videoId: isShort } }
  const loggedIn = () => !!W.ytcfg?.get('LOGGED_IN');
  const storeKey = () => `moura-queue:${W.ytcfg?.get('DATASYNC_ID') || 'default'}`;

  function load() {
    let state = null;
    try { state = JSON.parse(localStorage.getItem(storeKey())); } catch { /* start fresh */ }
    return { playlistId: null, items: [], syncedAt: 0, finished: {}, shorts: {}, ...state };
  }

  function save(changes) {
    localStorage.setItem(storeKey(), JSON.stringify({ ...load(), ...changes }));
    render();
    if (changes.items) updateNativeSoon();
  }

  // Edits run one at a time, across tabs too, so two tabs can't both create the playlist.
  const locked = (work) => navigator.locks.request('moura-queue', work);

  // ---------------------------------------------------------------------------
  // YouTube requests
  // ---------------------------------------------------------------------------

  // Hands a command to YouTube's own app, which signs and sends the request.
  async function request(apiUrl, command) {
    const app = W.document.querySelector('ytd-app');
    // Built in the page's world so YouTube's code can read and fill it in.
    const detail = W.JSON.parse(JSON.stringify({
      actionName: 'yt-service-request',
      args: [null, { commandMetadata: { webCommandMetadata: { sendPost: true, apiUrl } }, ...command }],
      optionalAction: false,
      returnValue: [],
    }));
    detail.args[0] = app;
    app.dispatchEvent(new W.CustomEvent('yt-action', { bubbles: true, composed: true, detail }));
    const pending = detail.returnValue[0]?.ajaxPromise;
    if (!pending) throw new Error('YouTube did not accept the command.');
    const data = (await pending)?.data;
    if (!data) throw new Error('YouTube sent an empty answer.');
    return data;
  }

  /** Every value stored under `key`, anywhere in a YouTube response, except inside keys that match `skip`. */
  function findAll(node, key, found = [], skip = null) {
    if (!node || typeof node !== 'object') return found;
    for (const [name, value] of Object.entries(node)) {
      if (name === key) found.push(value);
      else if (!skip?.test(name)) findAll(value, key, found, skip);
    }
    return found;
  }

  const textOf = (node) => node?.simpleText ?? node?.runs?.map((run) => run.text).join('') ?? '';

  function toItem(renderer) {
    return {
      videoId: renderer.videoId,
      setVideoId: renderer.setVideoId,
      title: textOf(renderer.title),
      channel: textOf(renderer.shortBylineText),
      seconds: Number(renderer.lengthSeconds) || 0,
      percent: findAll(renderer.thumbnailOverlays, 'percentDurationWatched')[0] || 0,
    };
  }

  /** The playlist's videos, or null when it no longer exists or isn't ours. */
  async function readPlaylist(playlistId) {
    let data;
    try {
      data = await request('/youtubei/v1/browse', { browseEndpoint: { browseId: `VL${playlistId}` } });
    } catch (err) {
      if ([400, 404].includes(err?.status ?? err?.statusCode ?? err?.xhr?.status)) return null;
      throw err;
    }
    if (!data.metadata?.playlistMetadataRenderer) return null;
    const ours = JSON.stringify(data.metadata).includes(MARKER) || JSON.stringify(data.microformat ?? '').includes(MARKER) ||
      JSON.stringify(data.header ?? '').includes(MARKER) || JSON.stringify(data.sidebar ?? '').includes(MARKER);
    const list = findAll(data.contents, 'playlistVideoListRenderer');
    const items = findAll(list, 'playlistVideoRenderer').map(toItem);
    // Long queues come in pages of 100.
    let token = findAll(list, 'continuationCommand')[0]?.token;
    while (token) {
      const page = await request('/youtubei/v1/browse', {
        continuationCommand: { token, request: 'CONTINUATION_REQUEST_TYPE_BROWSE' },
      });
      items.push(...findAll(page.onResponseReceivedActions, 'playlistVideoRenderer').map(toItem));
      const next = findAll(page.onResponseReceivedActions, 'continuationCommand')[0]?.token;
      token = next === token ? null : next;
    }
    return { ours, items };
  }

  /** The queue made on this or another computer, if there is one. */
  async function findPlaylist() {
    const data = await request('/youtubei/v1/playlist/get_add_to_playlist', {
      addToPlaylistServiceEndpoint: { videoId: ANY_VIDEO },
    });
    for (const option of findAll(data.contents, 'playlistAddToOptionRenderer')) {
      if (textOf(option.title) !== PLAYLIST_TITLE) continue;
      const playlist = await readPlaylist(option.playlistId);
      if (playlist?.ours) return { playlistId: option.playlistId, items: playlist.items };
    }
    return null;
  }

  async function createPlaylist() {
    const data = await request('/youtubei/v1/playlist/create', {
      createPlaylistServiceEndpoint: { title: PLAYLIST_TITLE, description: DESCRIPTION, privacyStatus: 'PRIVATE' },
    });
    if (!data.playlistId) throw new Error('YouTube did not create the playlist.');
    return data.playlistId;
  }

  async function edit(playlistId, actions) {
    quietNativeToast();
    const data = await request('/youtubei/v1/browse/edit_playlist', { playlistEditEndpoint: { playlistId, actions } });
    if (data.status !== 'STATUS_SUCCEEDED') throw new Error(`Unexpected status: ${data.status}`);
    return data;
  }

  // ---------------------------------------------------------------------------
  // Queue operations
  // ---------------------------------------------------------------------------

  /** Reads the queue from YouTube. Call it inside locked(). */
  async function sync() {
    const before = load();
    let { playlistId } = before;
    let items = playlistId ? (await readPlaylist(playlistId))?.items : null;
    if (!items) {
      const found = await findPlaylist();
      playlistId = found?.playlistId ?? null;
      items = found?.items ?? [];
    }
    save({ playlistId, items, syncedAt: Date.now() });
    if (playlistId !== before.playlistId || !setting('autoRemove')) return;

    // Finished somewhere else (phone, TV, another computer) since the last look. Videos that were
    // already watched when they entered the queue stay: you queued them to watch again.
    const known = new Map(before.items.filter((item) => item.percent !== null).map((item) => [item.setVideoId, item.percent]));
    const done = items.filter((item) => item.percent >= setting('watchedPercent') && known.get(item.setVideoId) < setting('watchedPercent') &&
      item.videoId !== playerVideoId());
    if (done.length) await removeItems(done, { finished: true });
  }

  const refresh = () => locked(sync).catch((err) => warn('refresh failed', err));

  function refreshIfStale() {
    if (loggedIn() && document.visibilityState === 'visible' && Date.now() - load().syncedAt > STALE_MS) refresh();
  }

  let refreshTimer = 0;
  function refreshSoon() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, 1500);
  }

  /**
   * Adds videos to the queue (start or end, as set), skipping the ones already there.
   * Returns the new items and the set of video ids that are confirmed to be in the queue.
   */
  const add = (videoIds, { fresh = false, atStart = setting('addTo') === 'start' } = {}) => locked(async () => {
    if (fresh || !load().playlistId || Date.now() - load().syncedAt > 5 * STALE_MS) await sync();
    let { playlistId } = load();
    if (!playlistId) {
      playlistId = await createPlaylist();
      save({ playlistId, items: [] });
    }
    const present = new Set(load().items.map((item) => item.videoId));
    const wanted = [...new Set(videoIds)].filter((id) => !present.has(id));
    const added = [];
    for (let i = 0; i < wanted.length; i += ADD_CHUNK) {
      const data = await edit(playlistId, wanted.slice(i, i + ADD_CHUNK)
        .map((id) => ({ action: 'ACTION_ADD_VIDEO', addedVideoId: id })));
      // Only videos YouTube reports back were really added; private or deleted ones are left out.
      const results = findAll(data.playlistEditResults, 'playlistEditVideoAddedResultData')
        .map(({ videoId, setVideoId }) => ({ videoId, setVideoId, title: '', channel: '', seconds: 0, percent: null })); // read on the next sync
      added.push(...results);
      const finished = { ...load().finished };
      for (const { videoId } of results) delete finished[videoId];
      save({ items: [...load().items, ...results], finished });
    }
    const first = load().items[0];
    if (atStart && added.length && first && first.setVideoId !== added[0].setVideoId) {
      await edit(playlistId, added.map(({ setVideoId }) => (
        { action: 'ACTION_MOVE_VIDEO_BEFORE', setVideoId, movedSetVideoIdSuccessor: first.setVideoId })));
      const moved = new Set(added.map((item) => item.setVideoId));
      save({ items: [...added, ...load().items.filter((item) => !moved.has(item.setVideoId))] });
    }
    for (const { videoId } of added) present.add(videoId);
    if (added.length) refreshSoon();
    return { added, present };
  });

  /** Removes items and offers to put them back where they were. Call it inside locked(). */
  async function removeItems(items, { finished = false, quiet = false } = {}) {
    const { playlistId, items: before } = load();
    const gone = new Set(items.map((item) => item.setVideoId));
    await edit(playlistId, items.map(({ setVideoId }) => ({ action: 'ACTION_REMOVE_VIDEO', setVideoId })));
    save({ items: before.filter((item) => !gone.has(item.setVideoId)) });
    if (quiet) return;
    const what = items.length > 1 ? `${items.length} videos` : 'Video';
    toast(finished ? `${items.length > 1 ? `${what} finished` : 'Finished'}, removed from queue` : `${what} removed from queue`,
      'Undo', () => putBack(items, before));
  }

  async function putBack(items, before) {
    const { added } = await add(items.map((item) => item.videoId), { atStart: false });
    const newIds = new Map(added.map((item) => [item.videoId, item.setVideoId]));
    await locked(async () => {
      const { playlistId } = load();
      const moves = [];
      // From the last one up, so each video's old neighbour is already back in place.
      for (const item of [...items].reverse()) {
        const setVideoId = newIds.get(item.videoId);
        const next = before[before.findIndex((old) => old.setVideoId === item.setVideoId) + 1];
        const successor = next && (newIds.get(next.videoId) ?? next.setVideoId);
        if (setVideoId && successor) {
          moves.push({ action: 'ACTION_MOVE_VIDEO_BEFORE', setVideoId, movedSetVideoIdSuccessor: successor });
        }
      }
      if (moves.length) await edit(playlistId, moves);
      await sync();
    });
    toast(items.length > 1 ? 'Videos are back in the queue' : 'Video is back in the queue');
  }

  const remove = (items) => locked(() => removeItems(items)).catch((err) => {
    warn('remove failed', err);
    toast("Couldn't remove from queue");
  });

  // ---------------------------------------------------------------------------
  // Shorts first
  // ---------------------------------------------------------------------------

  /** Whether each video is a Short. A playlist doesn't say, but /shorts/ID only opens for real Shorts. */
  async function findShorts(items) {
    const known = load().shorts;
    const shorts = Object.fromEntries(items.filter(({ videoId }) => videoId in known).map(({ videoId }) => [videoId, known[videoId]]));
    const waiting = items.filter(({ videoId, seconds }) => !(videoId in shorts) && seconds <= SHORT_MAX_SECONDS);
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (waiting.length) {
        const { videoId } = waiting.pop();
        const answer = await fetch(`/shorts/${videoId}`, { method: 'HEAD', redirect: 'manual' }).catch(() => null);
        if (answer?.type === 'opaqueredirect') shorts[videoId] = false;
        else if (answer?.ok) shorts[videoId] = true;
      }
    }));
    save({ shorts });
    return shorts;
  }

  const shortsFirst = () => locked(async () => {
    await sync();
    const { playlistId, items: before } = load();
    const shorts = await findShorts(before);
    const isShort = (item) => shorts[item.videoId] === true;
    if (!before.some(isShort)) return toast('No Shorts in the queue');
    const top = before.findIndex((item) => !isShort(item));
    const moving = top < 0 ? [] : before.slice(top).filter(isShort);
    if (!moving.length) return toast('Shorts are already at the top');
    await edit(playlistId, moving.map(({ setVideoId }) => (
      { action: 'ACTION_MOVE_VIDEO_BEFORE', setVideoId, movedSetVideoIdSuccessor: before[top].setVideoId })));
    save({ items: [...before.filter(isShort), ...before.filter((item) => !isShort(item))] });
    toast(`${count(moving.length, 'Short')} moved to the top`, 'Undo', () => moveBack(moving, before));
  });

  const moveBack = (moved, before) => locked(async () => {
    const { playlistId, items } = load();
    const here = new Set(items.map((item) => item.setVideoId));
    const last = before.filter((item) => here.has(item.setVideoId) && !moved.includes(item)).pop();
    const moves = [];
    // From the last one up, so each video's old neighbour is already back in place.
    for (const { setVideoId } of [...moved].reverse()) {
      if (!here.has(setVideoId)) continue;
      const next = before.slice(before.findIndex((item) => item.setVideoId === setVideoId) + 1).find((item) => here.has(item.setVideoId));
      if (next) moves.push({ action: 'ACTION_MOVE_VIDEO_BEFORE', setVideoId, movedSetVideoIdSuccessor: next.setVideoId });
      else if (last) moves.push({ action: 'ACTION_MOVE_VIDEO_AFTER', setVideoId, movedSetVideoIdPredecessor: last.setVideoId });
    }
    if (moves.length) await edit(playlistId, moves);
    await sync();
    toast('Queue order restored');
  });

  // ---------------------------------------------------------------------------
  // Links
  // ---------------------------------------------------------------------------

  const ID = /^[\w-]{11}$/;

  function parseVideoUrl(href) {
    let url;
    try { url = new URL(href, location.origin); } catch { return null; }
    const host = url.hostname.replace(/^(www|m|music)\./, '');
    let videoId = null;
    if (host === 'youtu.be') videoId = url.pathname.slice(1, 12);
    else if (host === 'youtube.com') {
      videoId = url.pathname === '/watch' ? url.searchParams.get('v')
        : url.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})/)?.[1];
    }
    return ID.test(videoId ?? '') ? { videoId, list: url.searchParams.get('list') } : null;
  }

  function parseLinks(text) {
    const found = text.match(/(?:https?:\/\/)?(?:[\w-]+\.)?youtu(?:\.be|be\.com)\/[^\s"'<>)\]]+/g) ?? [];
    return [...new Set(found.map((url) => parseVideoUrl(url.replace(/^(?!https?:)/, 'https://'))?.videoId).filter(Boolean))];
  }

  // ---------------------------------------------------------------------------
  // Middle-click
  // ---------------------------------------------------------------------------

  /** The video a middle-click should queue, or null to let the browser open its tab. */
  function videoToQueue(link) {
    const video = parseVideoUrl(link.href);
    if (!video || link.closest('.moura-queue-panel')) return null;
    if (video.videoId === parseVideoUrl(location.href)?.videoId) return null; // timestamps, the video itself
    if (video.list && video.list === load().playlistId) return null; // already in the queue
    // A card for a whole playlist or mix is not a single video.
    if (video.list && video.list !== 'WL' && !link.closest('ytd-playlist-panel-video-renderer, ytd-playlist-video-renderer')) return null;
    return video.videoId;
  }

  /** Adds one video and says how it went. False when it couldn't be added. */
  async function queueFromLink(videoId, href = `/watch?v=${videoId}`) {
    try {
      const { added, present } = await add([videoId]);
      if (added.length) {
        toast('Added to queue', 'Undo', () => locked(() => removeItems(added, { quiet: true })).then(() => toast('Removed from queue')));
      } else if (present.has(videoId)) toast('Already in queue');
      else {
        toast("This video can't be queued", 'Open tab', () => window.open(href, '_blank'));
        return false;
      }
      return true;
    } catch (err) {
      warn('add failed', err);
      toast("Couldn't add to queue", 'Open tab', () => window.open(href, '_blank'));
      return false;
    }
  }

  // Shift is the way out: with it, the browser opens its tab as usual.
  function onClick(e) {
    if (e.shiftKey || e.altKey) return;
    const middle = e.type === 'auxclick' && e.button === 1 && setting('middleClick');
    const ctrl = e.type === 'click' && e.button === 0 && (e.ctrlKey || e.metaKey) && setting('ctrlClick');
    if (!(middle || ctrl) || !loggedIn()) return;
    const link = e.composedPath().find((node) => node.tagName === 'A' && node.href);
    const videoId = link && videoToQueue(link);
    if (!videoId) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    queueFromLink(videoId, link.href);
  }
  window.addEventListener('auxclick', onClick, true);
  window.addEventListener('click', onClick, true);

  // ---------------------------------------------------------------------------
  // YouTube's own "Add to queue": menu items and the button on some thumbnails
  // ---------------------------------------------------------------------------

  const NATIVE_ADD = 'yt-list-item-view-model, ytd-menu-service-item-renderer, ytd-thumbnail-overlay-toggle-button-renderer, ' +
    'toggle-button-view-model, button-view-model';

  /** The video that YouTube's "Add to queue" under this click would add, if that is what was clicked. */
  function nativeAddVideo(path) {
    const end = path.findIndex((node) => node.matches?.(NATIVE_ADD));
    if (end < 0) return null;
    for (const node of path.slice(0, end + 1)) {
      if (!node.data || typeof node.data !== 'object') continue;
      // A three-dot button holds its whole menu, "Add to queue" included; opening it must not add anything.
      const command = findAll(node.data, 'addToPlaylistCommand', [], /menu|sheet|popup|dialog/i).find((found) => found.listType === 'PLAYLIST_EDIT_LIST_TYPE_QUEUE');
      if (ID.test(command?.videoId ?? '')) return command.videoId;
    }
    return null;
  }

  window.addEventListener('click', (e) => {
    if (e.button !== 0 || !setting('nativeAdd') || !loggedIn()) return;
    const path = e.composedPath();
    const videoId = nativeAddVideo(path);
    if (!videoId) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    path.find((node) => node.tagName === 'TP-YT-IRON-DROPDOWN')?.close?.();
    queueFromLink(videoId);
  }, true);

  // Sent by the YouTube Notification Queue userscript, so its buttons fill this queue too.
  document.addEventListener('moura-queue-add', (e) => {
    if (!ID.test(e.detail ?? '') || !setting('nativeAdd') || !loggedIn()) return;
    e.preventDefault();
    queueFromLink(e.detail);
  });

  // ---------------------------------------------------------------------------
  // Gathering other tabs
  // ---------------------------------------------------------------------------

  const TAB_ID = Math.random().toString(36).slice(2);
  const tabs = new BroadcastChannel('moura-queue');
  const answers = new Map(); // tabs that answered the latest question
  let questionId = null;

  /** What this tab would hand over, or null if it should stay open. */
  function gatherable() {
    if (location.pathname !== '/watch' || !loggedIn()) return null;
    const video = parseVideoUrl(location.href);
    if (!video) return null;
    const playing = [...document.querySelectorAll('video.html5-main-video')].some((el) => !el.paused && !el.ended);
    if (playing && !setting('gatherPlaying')) return null;
    return { tabId: TAB_ID, videoId: video.videoId, openedAt: performance.timeOrigin, account: storeKey() };
  }

  tabs.addEventListener('message', ({ data }) => {
    // A sleeping tab can get messages long after they were sent; those no longer count.
    if (!data || Math.abs(Date.now() - data.at) > 10000) return;
    if (data.type === 'ask') {
      const tab = gatherable();
      if (tab && tab.account === data.account) tabs.postMessage({ type: 'here', id: data.id, at: Date.now(), tab });
    } else if (data.type === 'here' && data.id === questionId) {
      answers.set(data.tab.tabId, data.tab);
      render();
    } else if (data.type === 'close') {
      // Only if it still shows the video that was saved.
      if (data.tabs[TAB_ID] && gatherable()?.videoId === data.tabs[TAB_ID]) window.close();
    }
  });

  function askTabs() {
    answers.clear();
    questionId = `${TAB_ID}:${Date.now()}`;
    tabs.postMessage({ type: 'ask', id: questionId, at: Date.now(), account: storeKey() });
  }

  async function gather() {
    askTabs();
    await sleep(GATHER_WAIT_MS);
    const found = [...answers.values()].sort((a, b) => a.openedAt - b.openedAt);
    if (!found.length) return toast('No other video tabs to gather');
    const { added, present } = await add(found.map((tab) => tab.videoId), { fresh: true });
    const closing = found.filter((tab) => present.has(tab.videoId));
    const close = setting('closeTabs');
    if (close) tabs.postMessage({ type: 'close', at: Date.now(), tabs: Object.fromEntries(closing.map((tab) => [tab.tabId, tab.videoId])) });
    answers.clear();
    render();
    const left = found.length - closing.length;
    toast(`${count(added.length, 'video')} added${close ? `, ${count(closing.length, 'tab')} closed` : ''}${left ? `, ${left} couldn't be saved` : ''}`);
  }

  // ---------------------------------------------------------------------------
  // Finished videos
  // ---------------------------------------------------------------------------

  const player = () => (location.pathname === '/watch' ? W.document.getElementById('movie_player') : null);
  const playerVideoId = () => player()?.getVideoData?.()?.video_id ?? null;

  // Runs while a video plays, in background tabs too. Near the end it notes the video as finished,
  // and the note survives the tab being closed.
  let lastCheck = 0;
  function checkProgress(e) {
    if (!e.target.matches?.('video.html5-main-video') || (e.type === 'timeupdate' && Date.now() - lastCheck < 1000)) return;
    lastCheck = Date.now();
    const p = player();
    if (!p || p.classList.contains('ad-showing') || !setting('autoRemove')) return;
    const { video_id: videoId, isLive } = p.getVideoData?.() ?? {};
    const duration = p.getDuration?.() ?? 0;
    if (!videoId || isLive || duration <= 0) return;
    const left = duration - p.getCurrentTime();
    const state = load();
    if (left <= Math.min(30, duration * (1 - setting('watchedPercent') / 100))) {
      if (state.items.some((item) => item.videoId === videoId)) save({ finished: { ...state.finished, [videoId]: Date.now() } });
    } else if (state.finished[videoId]) { // rewound or playing again
      const { [videoId]: _, ...finished } = state.finished;
      save({ finished });
    }
  }
  for (const type of ['timeupdate', 'ended']) document.addEventListener(type, checkProgress, true);

  let flushing = false;
  async function flushFinished() {
    const due = () => Object.keys(load().finished).filter((id) => Date.now() - load().finished[id] > FINISHED_GRACE_MS);
    if (flushing || document.visibilityState !== 'visible' || !loggedIn() || !setting('autoRemove') || !due().length) return;
    flushing = true;
    try {
      await locked(async () => {
        const { items, finished } = load();
        const ids = due();
        const done = items.filter((item) => ids.includes(item.videoId) && item.setVideoId);
        if (done.length) await removeItems(done, { finished: true });
        const rest = { ...finished };
        for (const id of ids) delete rest[id];
        save({ finished: rest });
      });
    } catch (err) {
      warn('could not remove finished videos', err);
      await sleep(30000);
    }
    flushing = false;
  }

  // ---------------------------------------------------------------------------
  // UI helpers. Built node by node: YouTube's Trusted Types policy blocks innerHTML.
  // ---------------------------------------------------------------------------

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key === 'class') node.className = value;
      else if (value !== null && value !== undefined && value !== false) node.setAttribute(key, value === true ? '' : value);
    }
    node.append(...children.filter((child) => child !== null && child !== undefined));
    return node;
  }

  function icon(name, size = 24) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', focusable: 'false' })) {
      svg.setAttribute(key, value);
    }
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  }

  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function clock(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = String(Math.floor(seconds % 60)).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  }

  function roughTime(seconds) {
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min`;
    return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
  }

  // YouTube's own message can't carry an Undo button, so ours takes its place, in the same style.
  let nativeToastTimer = 0;
  function quietNativeToast() {
    document.documentElement.setAttribute('moura-queue-quiet', '');
    clearTimeout(nativeToastTimer);
    nativeToastTimer = setTimeout(() => document.documentElement.removeAttribute('moura-queue-quiet'), 6000);
  }

  let toastTimer = 0;
  function toast(message, action, onAction) {
    document.querySelector('.moura-queue-toast')?.remove();
    clearTimeout(toastTimer);
    const box = el('div', { class: 'moura-queue-toast', role: 'status' }, el('span', {}, message));
    const close = () => box.remove();
    if (action) {
      box.append(el('button', {
        type: 'button',
        onclick: () => {
          close();
          Promise.resolve(onAction()).catch((err) => {
            warn(`${action} failed`, err);
            toast('Something went wrong');
          });
        },
      }, action));
    }
    document.body.append(box);
    toastTimer = setTimeout(close, TOAST_MS);
  }

  // Opens a queued video the way YouTube's own links do, without reloading the page.
  function play(videoId) {
    const { playlistId } = load();
    const url = `/watch?v=${videoId}&list=${playlistId}`;
    const app = W.document.querySelector('ytd-app');
    closePanel();
    if (typeof app?.handleCommandWithCommandHandler !== 'function') {
      location.href = url;
      return;
    }
    app.handleCommandWithCommandHandler(W.JSON.parse(JSON.stringify({
      commandMetadata: { webCommandMetadata: { url, webPageType: 'WEB_PAGE_TYPE_WATCH', rootVe: 3832 } },
      watchEndpoint: { videoId, playlistId },
    })), app);
  }

  // ---------------------------------------------------------------------------
  // Queue button and panel in the top bar
  // ---------------------------------------------------------------------------

  let button = null;
  let panel = null;
  let view = 'list'; // 'list', 'paste' or 'settings'
  let working = false; // gathering or adding pasted links

  function ensureButton() {
    const bell = document.querySelector('ytd-masthead #end #buttons ytd-notification-topbar-button-renderer');
    if (!bell || !loggedIn()) return;
    if (!button) {
      button = el('button', {
        class: 'moura-queue-button', type: 'button', 'aria-label': 'Queue', title: 'Queue', 'aria-haspopup': 'dialog',
        onclick: () => (panel ? closePanel() : openPanel()),
      }, icon('queue'), el('span', { class: 'moura-queue-badge' }));
      render();
    }
    if (bell.previousElementSibling !== button) bell.before(button);
  }

  function openPanel() {
    view = 'list';
    panel = el('div', { class: 'moura-queue-panel', role: 'dialog', 'aria-label': 'Queue' });
    document.body.append(panel);
    button.setAttribute('aria-expanded', 'true');
    askTabs();
    render();
    refresh();
  }

  function show(name) {
    view = name;
    panel.replaceChildren();
    render();
  }

  function closePanel() {
    panel?.remove();
    panel = null;
    button?.removeAttribute('aria-expanded');
  }

  async function busyWith(work) {
    if (working) return;
    working = true;
    render();
    try {
      await work();
    } catch (err) {
      warn(err);
      toast('Something went wrong');
    }
    working = false;
    render();
  }

  const chip = (label, onclick, props = {}) =>
    el('button', { class: 'moura-queue-chip', type: 'button', onclick, ...props }, label);

  function pasteForm() {
    const input = el('textarea', { rows: 8, placeholder: 'Paste YouTube links, in any format', 'aria-label': 'YouTube links' });
    const submit = chip('Add to queue', () => busyWith(async () => {
      const ids = parseLinks(input.value);
      if (!ids.length) return toast('No YouTube links found');
      submit.textContent = 'Adding…';
      const { added, present } = await add(ids, { fresh: true });
      const failed = ids.filter((id) => !present.has(id)).length;
      const known = ids.length - added.length - failed;
      view = 'list';
      toast([`${count(added.length, 'video')} added`, known && `${known} already there`, failed && `${failed} unavailable`]
        .filter(Boolean).join(', '));
    }), { 'data-main': true });
    input.addEventListener('input', () => {
      const n = parseLinks(input.value).length;
      submit.textContent = n ? `Add ${count(n, 'video')}` : 'Add to queue';
    });
    setTimeout(() => input.focus());
    return el('div', { class: 'moura-queue-paste' }, input,
      el('div', { class: 'moura-queue-chips' }, submit, chip('Cancel', () => { show('list'); })));
  }

  function settingRow({ key, label, hint, choices }) {
    const change = (value) => {
      GM_setValue(key, value);
      render();
    };
    const control = choices
      ? el('select', { onchange: (e) => change(choices[e.target.selectedIndex][0]) },
        ...choices.map(([value, text]) => el('option', { selected: value === setting(key) }, text)))
      : el('input', { type: 'checkbox', role: 'switch', checked: setting(key), onchange: (e) => change(e.target.checked) });
    return el('label', { class: 'moura-queue-setting' },
      el('span', {}, label, hint ? el('span', { class: 'moura-queue-sub' }, hint) : null), control);
  }

  const roundButton = (name, label, onclick) =>
    el('button', { class: 'moura-queue-round', type: 'button', 'aria-label': label, title: label, onclick }, icon(name));

  function progressBar(percent) {
    const bar = el('span', { class: 'moura-queue-progress' });
    bar.style.width = `${percent}%`;
    return bar;
  }

  function row(item) {
    const { playlistId } = load();
    const title = item.title || 'Loading…';
    return el('div', { class: 'moura-queue-row', 'data-current': item.videoId === playerVideoId() },
      el('a', {
        href: `/watch?v=${item.videoId}&list=${playlistId}`, title,
        onclick: (e) => {
          if (e.ctrlKey || e.metaKey || e.shiftKey) return;
          e.preventDefault();
          play(item.videoId);
        },
      },
      el('span', { class: 'moura-queue-thumb' },
        el('img', { src: `https://i.ytimg.com/vi/${item.videoId}/mqdefault.jpg`, alt: '', loading: 'lazy' }),
        item.seconds ? el('span', { class: 'moura-queue-time' }, clock(item.seconds)) : null,
        item.percent ? progressBar(item.percent) : null),
      el('span', { class: 'moura-queue-text' },
        el('span', { class: 'moura-queue-title' }, title),
        el('span', { class: 'moura-queue-sub' }, item.channel))),
      el('button', {
        class: 'moura-queue-remove', type: 'button', 'aria-label': `Remove ${title}`, title: 'Remove from queue',
        onclick: () => remove([item]),
      }, icon('close', 20)));
  }

  function render() {
    const { items, playlistId } = load();
    if (button) {
      const badge = button.querySelector('.moura-queue-badge');
      badge.textContent = !setting('badge') || !items.length ? '' : items.length > 99 ? '99+' : String(items.length);
      button.setAttribute('aria-label', items.length ? `Queue, ${count(items.length, 'video')}` : 'Queue');
    }
    if (!panel) return;
    if (view === 'paste' && panel.querySelector('textarea')) return; // don't wipe what is being typed
    if (view === 'settings') {
      if (panel.querySelector('.moura-queue-setting')) return; // the controls already show the new value
      panel.replaceChildren(
        el('div', { class: 'moura-queue-head' }, roundButton('back', 'Back to queue', () => show('list')),
          el('div', { class: 'moura-queue-heading' }, 'Queue settings')),
        el('div', { class: 'moura-queue-list' }, ...SETTINGS.map(settingRow)));
      return;
    }

    const left = items.reduce((sum, item) => sum + item.seconds * (1 - item.percent / 100), 0);
    const watched = items.filter((item) => item.percent >= setting('watchedPercent') && item.setVideoId);
    const next = items.find((item) => item.percent < setting('watchedPercent')) ?? items[0];
    const scroll = panel.querySelector('.moura-queue-list')?.scrollTop ?? 0;

    const head = el('div', { class: 'moura-queue-head' },
      el('div', { class: 'moura-queue-summary' },
        el('div', { class: 'moura-queue-heading' }, 'Queue'),
        el('div', { class: 'moura-queue-sub' }, items.length ? `${count(items.length, 'video')} · ${roughTime(left)} left` : 'No videos')),
      next ? el('button', { class: 'moura-queue-play', type: 'button', onclick: () => play(next.videoId) }, icon('play', 20), 'Play') : null,
      roundButton('gear', 'Queue settings', () => show('settings')));

    const actions = el('div', { class: 'moura-queue-chips' },
      chip(working ? 'Working…' : answers.size ? `Gather ${count(answers.size, 'tab')}` : 'Gather tabs', () => busyWith(gather),
        { title: 'Add your other open video tabs to the queue and close them', disabled: working }),
      chip('Paste links', () => { show('paste'); }),
      items.length > 1 ? chip('Shorts first', () => busyWith(shortsFirst), { title: 'Move all Shorts to the top of the queue', disabled: working }) : null,
      watched.length ? chip(`Remove ${watched.length} watched`, () => remove(watched)) : null,
      playlistId ? el('a', { class: 'moura-queue-chip', href: `/playlist?list=${playlistId}` }, 'Open playlist') : null);

    const list = el('div', { class: 'moura-queue-list' }, ...items.map(row));
    if (!items.length) {
      list.append(el('div', { class: 'moura-queue-empty' }, 'Middle-click a video anywhere on YouTube to add it here.'));
    }
    panel.replaceChildren(head, ...(view === 'paste' ? [pasteForm()] : [actions, list]));
    list.scrollTop = scroll;
  }

  // ---------------------------------------------------------------------------
  // YouTube's own playlist panel, next to the video, while it plays the queue
  // ---------------------------------------------------------------------------

  /** The panel, only when it shows the queue. */
  function nativePanel() {
    const { playlistId } = load();
    const found = W.document.querySelector('ytd-watch-flexy ytd-playlist-panel-renderer#playlist');
    return playlistId && location.pathname === '/watch' && found?.data?.playlistId === playlistId ? found : null;
  }

  function decorateNative() {
    const found = nativePanel();
    if (!found) {
      document.querySelectorAll('[moura-queue-native]').forEach((node) => node.removeAttribute('moura-queue-native'));
      return;
    }
    found.setAttribute('moura-queue-native', '');

    // "Queue 2 / 5" in place of YouTube's line with the privacy, your name and the count.
    const { data } = found;
    const heading = found.querySelector('#header-description h3');
    let counter = heading?.querySelector('.moura-queue-count');
    if (heading && !counter) heading.append(counter = el('span', { class: 'moura-queue-count' }));
    const place = `${(data.localCurrentIndex ?? data.currentIndex ?? 0) + 1} / ${data.contents?.length ?? 0}`;
    if (counter && counter.textContent !== place) counter.textContent = place;

    const buttons = found.querySelector('#playlist-action-menu #top-level-buttons-computed');
    if (buttons && !found.querySelector('.moura-queue-shorts')) {
      const shorts = el('button', { class: 'moura-queue-round moura-queue-shorts', type: 'button', 'aria-label': 'Move Shorts to the top',
        onclick: () => busyWith(shortsFirst) }, icon('shortsUp'));
      addTooltip(shorts);
      buttons.after(shorts);
    }

    for (const line of found.querySelectorAll('ytd-playlist-panel-video-renderer')) {
      const menu = line.querySelector('#menu');
      if (!menu || menu.querySelector('.moura-queue-cross')) continue;
      const cross = el('button', { class: 'moura-queue-round moura-queue-cross', type: 'button', 'aria-label': 'Remove from queue' }, icon('close'));
      // Presses must not start a drag or open the video. YouTube reuses rows, so look the video up on click.
      const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
      for (const type of ['pointerdown', 'mousedown', 'touchstart']) cross.addEventListener(type, swallow);
      cross.addEventListener('click', (e) => {
        swallow(e);
        const { playlistSetVideoId: setVideoId, videoId } = line.data ?? {};
        if (!setVideoId) return;
        line.setAttribute('moura-queue-leaving', '');
        remove([load().items.find((item) => item.setVideoId === setVideoId) ?? { videoId, setVideoId }])
          .then(() => line.removeAttribute('moura-queue-leaving'));
      });
      addTooltip(cross);
      menu.prepend(cross);
    }
  }

  // YouTube only reads the playlist when a video opens. After a change, get the same data again and
  // hand it to YouTube's playlist manager, which also decides what plays next.
  async function updateNative() {
    const found = nativePanel();
    const manager = W.document.querySelector('yt-playlist-manager');
    const videoId = playerVideoId();
    if (!found || !videoId || typeof manager?.setPlaylistData !== 'function') return;
    const rowOf = (entry) => entry.playlistPanelVideoRenderer;
    const old = found.data;
    const { playlistId, items } = load();
    const shown = old.contents.map((entry) => rowOf(entry)?.playlistSetVideoId).filter(Boolean);
    if (shown.join() === items.map((item) => item.setVideoId).join()) return;
    const result = (await request('/youtubei/v1/next', { watchEndpoint: { videoId, playlistId } })).contents?.twoColumnWatchNextResults;
    const fresh = result?.playlist?.playlist;
    if (!fresh?.contents || nativePanel()?.data !== old || playerVideoId() !== videoId) return;
    if (fresh.contents.some((entry) => rowOf(entry)?.videoId === videoId)) {
      if (result.autoplay?.autoplay) manager.setAutoplayRenderer?.(result.autoplay.autoplay);
    } else {
      // The video being watched has left the queue: keep its row until you move on.
      const oldIndex = old.contents.findIndex((entry) => rowOf(entry)?.videoId === videoId);
      if (oldIndex < 0) return;
      for (const entry of fresh.contents) if (rowOf(entry)) rowOf(entry).selected = false;
      const index = Math.min(oldIndex, fresh.contents.length);
      fresh.contents.splice(index, 0, old.contents[oldIndex]);
      fresh.currentIndex = index;
      fresh.localCurrentIndex = index;
    }
    manager.setPlaylistData(fresh);
  }

  let nativeTimer = 0;
  function updateNativeSoon() {
    clearTimeout(nativeTimer);
    nativeTimer = setTimeout(() => updateNative().catch((err) => warn('could not update the playlist panel', err)), 400);
  }

  function decoratePage() {
    decorateNative();
    const previews = setting('previewButton') && loggedIn();
    document.documentElement.toggleAttribute('moura-queue-previews', previews);
    if (previews) {
      decoratePreviews('moura-queue-preview', (videoId) => queueFromLink(videoId),
        (videoId) => load().items.some((item) => item.videoId === videoId));
    } else document.querySelectorAll('.moura-queue-preview').forEach((node) => node.remove());
  }

  document.addEventListener('pointerdown', (e) => {
    const path = e.composedPath();
    if (panel && !path.includes(panel) && !path.includes(button) && !path.some((node) => node.className === 'moura-queue-toast')) closePanel();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!panel) return;
    if (e.key === 'Escape') {
      closePanel();
      button.focus();
    }
    // Typing in the panel must not trigger the player's shortcuts.
    if (e.composedPath().includes(panel)) e.stopPropagation();
  }, true);
  document.addEventListener('yt-navigate-finish', closePanel);

  const style = el('style', { id: 'moura-queue-style' });
  style.textContent = `
    html {
      --mq-text: #0f0f0f; --mq-sub: #606060; --mq-menu: #fff; --mq-chip: rgba(0,0,0,.05); --mq-hover: rgba(0,0,0,.1);
      --mq-toast: #0f0f0f; --mq-toast-text: #f1f1f1; --mq-toast-action: #3ea6ff; --mq-page: #fff;
    }
    html[dark] {
      --mq-text: #f1f1f1; --mq-sub: #aaa; --mq-menu: #282828; --mq-chip: rgba(255,255,255,.1); --mq-hover: rgba(255,255,255,.2);
      --mq-toast: #f1f1f1; --mq-toast-text: #0f0f0f; --mq-toast-action: #065fd4; --mq-page: #0f0f0f;
    }
    html[moura-queue-quiet] snackbar-container { visibility: hidden; }
    .moura-queue-button {
      position: relative; flex: none; width: 40px; height: 40px; padding: 8px; margin: 0 8px 0 0; border: 0; border-radius: 50%;
      background: none; color: var(--mq-text); cursor: pointer;
    }
    .moura-queue-button:hover, .moura-queue-button[aria-expanded] { background: var(--mq-chip); }
    .moura-queue-button svg, .moura-queue-panel svg { display: block; fill: currentColor; pointer-events: none; }
    .moura-queue-badge {
      position: absolute; top: 1px; left: 21px; min-width: 8px; padding: 0 4px; border: 2px solid var(--mq-page); border-radius: 10px;
      background: var(--mq-text); color: var(--mq-page); font: 500 11px/15px Roboto, Arial, sans-serif; text-align: center;
    }
    .moura-queue-badge:empty { display: none; }
    .moura-queue-panel {
      position: fixed; top: 52px; right: 16px; z-index: 2300; box-sizing: border-box; width: min(420px, calc(100vw - 32px));
      max-height: calc(100vh - 72px); display: flex; flex-direction: column; overflow: hidden; border-radius: 12px;
      background: var(--mq-menu); color: var(--mq-text); font: 400 14px/20px Roboto, Arial, sans-serif;
      box-shadow: 0 4px 32px rgba(0,0,0,.2);
    }
    .moura-queue-head { display: flex; align-items: center; gap: 8px; padding: 14px 12px 10px 16px; }
    .moura-queue-summary { flex: 1; }
    .moura-queue-round {
      width: 40px; height: 40px; padding: 8px; border: 0; border-radius: 50%; background: none; color: var(--mq-text); cursor: pointer;
    }
    .moura-queue-round svg { display: block; fill: currentColor; pointer-events: none; }
    .moura-queue-round:hover { background: var(--mq-chip); }
    .moura-queue-round:first-child { margin-left: -8px; }
    .moura-queue-setting {
      display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 40px; padding: 6px 16px; cursor: pointer;
    }
    .moura-queue-setting:hover { background: var(--mq-chip); }
    .moura-queue-setting .moura-queue-sub { display: block; }
    .moura-queue-setting select {
      height: 32px; padding: 0 8px; border: 0; border-radius: 8px; background: var(--mq-chip); color: var(--mq-text); font: inherit; cursor: pointer;
    }
    .moura-queue-setting option { background: var(--mq-menu); color: var(--mq-text); }
    .moura-queue-setting input {
      appearance: none; position: relative; flex: none; width: 36px; height: 20px; margin: 0; border-radius: 10px;
      background: var(--mq-hover); cursor: pointer; transition: background .15s;
    }
    .moura-queue-setting input::after {
      content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%;
      background: var(--mq-sub); transition: transform .15s;
    }
    .moura-queue-setting input:checked { background: var(--mq-text); }
    .moura-queue-setting input:checked::after { background: var(--mq-page); transform: translateX(16px); }
    .moura-queue-setting input:focus-visible { outline: 2px solid var(--mq-toast-action); outline-offset: 2px; }
    .moura-queue-heading { font: 700 18px/26px "YouTube Sans", Roboto, Arial, sans-serif; }
    .moura-queue-sub { color: var(--mq-sub); font-size: 12px; line-height: 18px; }
    .moura-queue-play {
      display: flex; align-items: center; gap: 6px; height: 36px; padding: 0 16px 0 12px; border: 0; border-radius: 18px; cursor: pointer;
      background: var(--mq-text); color: var(--mq-page); font: 500 14px/36px Roboto, Arial, sans-serif;
    }
    .moura-queue-play:hover { opacity: .88; }
    .moura-queue-chips { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 16px 12px; }
    .moura-queue-chip {
      box-sizing: border-box; height: 32px; padding: 0 12px; border: 0; border-radius: 8px; cursor: pointer; text-decoration: none;
      background: var(--mq-chip); color: var(--mq-text); font: 500 14px/32px Roboto, Arial, sans-serif;
    }
    .moura-queue-chip:hover { background: var(--mq-hover); }
    .moura-queue-chip:disabled { opacity: .5; cursor: default; }
    .moura-queue-chip[data-main] { background: var(--mq-text); color: var(--mq-page); }
    .moura-queue-list { overflow-y: auto; padding-bottom: 8px; scrollbar-width: thin; }
    .moura-queue-empty { padding: 24px 32px 32px; color: var(--mq-sub); text-align: center; }
    .moura-queue-row { position: relative; }
    .moura-queue-row:hover, .moura-queue-row:focus-within, .moura-queue-row[data-current] { background: var(--mq-chip); }
    .moura-queue-row a { display: flex; gap: 10px; padding: 6px 48px 6px 16px; color: inherit; text-decoration: none; }
    .moura-queue-thumb { position: relative; flex: none; width: 112px; height: 63px; overflow: hidden; border-radius: 8px; background: var(--mq-chip); }
    .moura-queue-thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .moura-queue-time {
      position: absolute; right: 4px; bottom: 4px; padding: 0 4px; border-radius: 4px;
      background: rgba(0,0,0,.7); color: #fff; font: 500 12px/18px Roboto, Arial, sans-serif;
    }
    .moura-queue-progress { position: absolute; left: 0; bottom: 0; height: 3px; background: #f03; }
    .moura-queue-text { min-width: 0; }
    .moura-queue-title { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; font-weight: 500; }
    .moura-queue-remove {
      position: absolute; top: 50%; right: 8px; width: 36px; height: 36px; margin-top: -18px; padding: 8px; border: 0; border-radius: 50%;
      background: none; color: var(--mq-text); cursor: pointer; opacity: 0;
    }
    .moura-queue-row:hover .moura-queue-remove, .moura-queue-remove:focus-visible { opacity: 1; }
    .moura-queue-remove:hover { background: var(--mq-hover); }
    .moura-queue-paste textarea {
      box-sizing: border-box; display: block; width: calc(100% - 32px); margin: 0 16px 12px; padding: 10px 12px; resize: vertical;
      border: 1px solid var(--mq-hover); border-radius: 8px; background: none; color: inherit; font: inherit;
    }
    .moura-queue-toast {
      position: fixed; left: 12px; bottom: 24px; z-index: 2400; box-sizing: border-box; min-width: 209px; max-width: calc(100vw - 24px);
      min-height: 40px; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 0 12px; border-radius: 8px;
      background: var(--mq-toast); color: var(--mq-toast-text); font: 400 14px/20px Roboto, Arial, sans-serif;
      animation: moura-queue-in .2s ease-out;
    }
    .moura-queue-toast button {
      height: 32px; margin-right: -8px; padding: 0 8px; border: 0; border-radius: 16px; background: none; cursor: pointer;
      color: var(--mq-toast-action); font: 500 14px/32px Roboto, Arial, sans-serif; white-space: nowrap;
    }
    .moura-queue-toast button:hover { text-decoration: underline; }
    /* YouTube's playlist panel while it plays the queue */
    .moura-queue-count, .moura-queue-shorts, .moura-queue-cross { display: none; }
    [moura-queue-native] #publisher-container { display: none !important; }
    [moura-queue-native] #header-description h3 { display: flex; align-items: baseline; gap: 8px; }
    [moura-queue-native] .moura-queue-count { display: inline; color: var(--mq-sub); font: 400 14px/28px Roboto, Arial, sans-serif; white-space: nowrap; }
    [moura-queue-native] .moura-queue-shorts, [moura-queue-native] .moura-queue-cross { display: block; flex: none; }
    [moura-queue-native] ytd-playlist-panel-video-renderer #menu { flex-direction: row; align-items: center; }
    [moura-queue-native] .moura-queue-cross { margin: 0 -8px 0 0; opacity: 0; }
    [moura-queue-native] ytd-playlist-panel-video-renderer:hover .moura-queue-cross, .moura-queue-cross:focus-visible { opacity: 1; }
    [moura-queue-leaving] { opacity: .4; pointer-events: none; }
    /* Only one queue button on previews when YouTube Notification Queue is installed too. */
    html[moura-queue-previews] .moura-nq-preview { display: none !important; }
    @keyframes moura-queue-in { from { transform: translateY(16px); opacity: 0; } }
  `;
  document.head.append(style);

  // ---------------------------------------------------------------------------
  // Setup
  // ---------------------------------------------------------------------------

  GM_registerMenuCommand('Queue settings', () => {
    if (!button) return;
    if (!panel) openPanel();
    show('settings');
  });
  window.addEventListener('storage', (e) => {
    if (e.key !== storeKey()) return;
    render();
    updateNativeSoon();
  });
  document.addEventListener('visibilitychange', refreshIfStale);
  // YouTube rebuilds its top bar now and then; a light poll covers that without watching its busy DOM.
  setInterval(() => {
    ensureButton();
    flushFinished();
  }, 1000);
  ensureButton();
  watchPage(decoratePage);
  setTimeout(refreshIfStale, 3000);
})();
