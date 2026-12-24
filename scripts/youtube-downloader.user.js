// ==UserScript==
// @name         YouTube Downloader – download videos from YouTube's own Download button
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-24.6
// @description  Makes YouTube's Download button open a dialog with quality, audio and subtitle options, then downloads with yt-dlp on your computer or an online service.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @noframes
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @connect      savenow.to
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-downloader.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-downloader.user.js
// ==/UserScript==

(function () {
  'use strict';

  const IS_WINDOWS = /^win/i.test(navigator.userAgentData?.platform || navigator.platform);
  const TERMINAL = IS_WINDOWS ? 'PowerShell' : 'Terminal';
  const HELPER_URL = 'https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/helpers/youtube-downloader';
  const INSTALL_COMMAND = IS_WINDOWS ? `irm ${HELPER_URL}/install.ps1 | iex` : `curl -fsSL ${HELPER_URL}/install.sh | bash`;
  const ONLINE_HOST = 'https://p.savenow.to';
  const DEFAULT_PORT = 47823;
  const HEIGHTS = [2160, 1440, 1080, 720, 480, 360, 240, 144];
  const ONLINE_FORMATS = { 2160: 'mp44k', 1440: '1440', 1080: '1080', 720: '720', 480: '480', 360: '360' };
  // Look of the service's keyless button, passed through its own "css" option.
  const ONLINE_BUTTON_CSS = `
    body, button { font-family: Arial, sans-serif; }
    #downloadButton { display: block; height: 100%; text-decoration: none; }
    .progress-button { display: flex; align-items: center; justify-content: center; border-radius: 18px; box-shadow: none; font: 500 14px/20px Arial, sans-serif; }
    #percentageText { position: static; transform: none; width: auto; margin: 0; padding: 0; font-size: 14px; white-space: nowrap; }
    #percentageText svg, #buttonTitle { display: none; }
    .header { position: absolute; z-index: 3; top: auto; bottom: 0; left: 0; width: 100%; height: 3px; background: transparent; pointer-events: none; }
    body { border-radius: 18px; }
    #downloadButton, .progress-button { height: 100vh; }
    .progress-container { background: transparent; }
    .progress-bar { height: 3px; background: #f03; }`;
  // YouTube's Download entry in the "..." menu, and the button it uses when there's room.
  const NATIVE_DOWNLOAD = 'ytd-menu-service-item-download-renderer, ytd-download-button-renderer';
  const ROW_BUTTON_ID = 'moura-download-btn';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    video: 'M4.5 5A2.5 2.5 0 0 0 2 7.5v9A2.5 2.5 0 0 0 4.5 19h9a2.5 2.5 0 0 0 2.5-2.5v-2.1l4.5 2.9a1 1 0 0 0 1.5-.8v-9a1 1 0 0 0-1.5-.8L16 9.6V7.5A2.5 2.5 0 0 0 13.5 5h-9Z',
    audio: 'M20 3.6a1 1 0 0 0-1.2-1l-10 2A1 1 0 0 0 8 5.6v9.1A3.5 3.5 0 1 0 10 17.9V9.4l8-1.6v4.9a3.5 3.5 0 1 0 2 3.2V3.6Z',
    download: 'M12 2a1 1 0 00-1 1v11.586l-4.293-4.293a1 1 0 10-1.414 1.414L12 18.414l6.707-6.707a1 1 0 10-1.414-1.414L13 14.586V3a1 1 0 00-1-1Zm7 18H5a1 1 0 000 2h14a1 1 0 000-2Z',
    close: 'M18.3 5.7a1 1 0 0 0-1.4 0L12 10.6 7.1 5.7a1 1 0 0 0-1.4 1.4l4.9 4.9-4.9 4.9a1 1 0 1 0 1.4 1.4l4.9-4.9 4.9 4.9a1 1 0 0 0 1.4-1.4L13.4 12l4.9-4.9a1 1 0 0 0 0-1.4Z',
    settings: 'M4 6h9.2a3 3 0 0 1 5.6 0H20a1 1 0 1 1 0 2h-1.2a3 3 0 0 1-5.6 0H4a1 1 0 0 1 0-2Zm12 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2ZM4 16h1.2a3 3 0 0 1 5.6 0H20a1 1 0 1 1 0 2h-9.2a3 3 0 0 1-5.6 0H4a1 1 0 1 1 0-2Zm4 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z',
  };

  const setting = {
    get tabs() { return GM_getValue('tabs', 'both'); }, // both, local or online
    get engine() { return this.tabs === 'both' ? GM_getValue('engine', 'local') : this.tabs; },
    get token() { return String(GM_getValue('helperToken', '')).trim(); },
    get port() { return Number(GM_getValue('helperPort', DEFAULT_PORT)) || DEFAULT_PORT; },
    get rowButton() { return Boolean(GM_getValue('rowButton', false)); },
    get apiKey() { return String(GM_getValue('onlineApiKey', '')).trim(); },
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ---------------------------------------------------------------------------
  // Video details
  // ---------------------------------------------------------------------------

  function getPageVideoId() {
    const shorts = location.pathname.match(/^\/shorts\/([\w-]{11})/);
    if (shorts) return shorts[1];
    return location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null;
  }

  // The player already knows the title, qualities, sizes and subtitles of the open video.
  function getPlayerResponse(videoId) {
    for (const id of ['movie_player', 'shorts-player']) {
      const response = unsafeWindow.document.getElementById(id)?.getPlayerResponse?.();
      if (response?.videoDetails?.videoId === videoId) return response;
    }
    return null;
  }

  function readQualities(response) {
    const formats = response?.streamingData?.adaptiveFormats || [];
    const audioSize = Math.max(0, ...formats
      .filter((f) => f.mimeType?.startsWith('audio/mp4')).map((f) => Number(f.contentLength) || 0));
    const byHeight = new Map();
    // Same codec order as the helper: H.264, then AV1, then whatever is left.
    const rank = (f) => (/avc1/.test(f.mimeType) ? 0 : /av01/.test(f.mimeType) ? 1 : 2);
    for (const format of formats) {
      const match = format.qualityLabel?.match(/^(\d+)p(\d*)/);
      if (!match) continue;
      const height = Number(match[1]);
      const known = byHeight.get(height);
      if (known && rank(known.format) <= rank(format)) continue;
      const size = Number(format.contentLength);
      byHeight.set(height, { height, fps: match[2], size: size ? size + audioSize : 0, format });
    }
    const found = HEIGHTS.filter((h) => byHeight.has(h)).map((h) => byHeight.get(h));
    return {
      audioSize,
      qualities: found.length ? found : [1080, 720, 480, 360].map((height) => ({ height, fps: '', size: 0 })),
    };
  }

  async function getVideo(videoId) {
    const response = getPlayerResponse(videoId);
    const captions = response?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const video = {
      id: videoId,
      title: response?.videoDetails?.title || '',
      channel: response?.videoDetails?.author || '',
      seconds: Number(response?.videoDetails?.lengthSeconds) || 0,
      live: Boolean(response?.videoDetails?.isLive),
      subtitles: captions.map((track) => ({
        code: track.languageCode,
        name: track.name?.simpleText || track.name?.runs?.map((r) => r.text).join('') || track.languageCode,
      })).filter((track, i, all) => all.findIndex((other) => other.code === track.code) === i),
      ...readQualities(response),
    };
    if (!video.title) {
      try {
        const url = encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`);
        const data = await (await fetch(`/oembed?format=json&url=${url}`)).json();
        video.title = data.title;
        video.channel = data.author_name;
      } catch { /* the dialog works without a title */ }
    }
    return video;
  }

  // ---------------------------------------------------------------------------
  // Requests
  // ---------------------------------------------------------------------------

  function request(method, url, { headers = {}, body, timeout = 20000 } = {}) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method, url, timeout, anonymous: true,
        headers: { Accept: 'application/json', ...headers },
        data: body,
        onload: (res) => {
          let data = {};
          try { data = JSON.parse(res.responseText) || {}; } catch { /* not JSON */ }
          resolve({ status: res.status, data });
        },
        onerror: () => reject(new Error('unreachable')),
        ontimeout: () => reject(new Error('unreachable')),
      });
    });
  }

  async function callHelper(method, path, body) {
    const { status, data } = await request(method, `http://127.0.0.1:${setting.port}${path}`, {
      headers: { Authorization: `Bearer ${setting.token}`, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      timeout: 6000,
    });
    if (status < 200 || status >= 300) {
      throw Object.assign(new Error(data.error || `The helper answered with an error (${status}).`), { status });
    }
    return data;
  }

  // ---------------------------------------------------------------------------
  // Downloads: they keep going when the dialog is closed or the video changes
  // ---------------------------------------------------------------------------

  const jobs = new Map(); // video id -> its latest download
  const cuts = new Map(); // video id -> { on, from, until } as typed, kept while you go and find the moment

  function updateJob(job, changes) {
    Object.assign(job, changes);
    if (dialog?.video.id === job.video.id) return dialog.renderFooter();
    if (job.state === 'done') toast(job.engine === 'local' ? `Downloaded “${job.video.title}”` : `Saving “${job.video.title}”`);
    if (job.state === 'error') toast(`Couldn't download “${job.video.title}”`);
  }

  function startJob(video, choice, engine) {
    const job = { video, choice, engine, state: 'starting', percent: 0 };
    jobs.set(video.id, job);
    updateJob(job, {});
    (engine === 'local' ? runLocal(job) : runOnline(job)).catch((err) => {
      if (job.state === 'cancelled') return;
      const lost = err.message === 'unreachable';
      const message = !lost ? err.message
        : engine === 'local' ? 'Lost contact with the helper on your computer.' : "The online service didn't answer.";
      updateJob(job, { state: 'error', error: message });
    });
  }

  async function runLocal(job) {
    const { choice, video } = job;
    let data = await callHelper('POST', '/jobs', {
      videoId: video.id,
      ...(choice.cut && { ...choice.cut, duration: video.seconds || null }),
      ...(choice.audio ? { audio: choice.audio } : { height: choice.height, subtitles: choice.subtitles || null }),
    });
    job.helperId = data.id;
    let misses = 0;
    while (!['done', 'error', 'cancelled'].includes(data.state)) {
      if (job.state === 'cancelled') return void (await callHelper('DELETE', `/jobs/${job.helperId}`));
      await sleep(700);
      try {
        data = await callHelper('GET', `/jobs/${job.helperId}`);
        misses = 0;
      } catch (err) {
        if (err.message !== 'unreachable' || ++misses >= 5) throw err;
        continue;
      }
      if (job.state !== 'cancelled') updateJob(job, data);
    }
  }

  async function runOnline(job) {
    const { choice, video } = job;
    const query = new URLSearchParams({
      format: choice.audio || ONLINE_FORMATS[choice.height],
      url: `https://www.youtube.com/watch?v=${video.id}`,
      apikey: setting.apiKey,
    });
    const created = await request('GET', `${ONLINE_HOST}/api/v2/download?${query}`);
    if (created.status === 401) throw new Error("The online service didn't accept your API key.");
    const progressUrl = created.data.progress_url && new URL(created.data.progress_url, ONLINE_HOST);
    if (!progressUrl) throw new Error(created.data.message || created.data.text || "The online service couldn't start this download.");
    if (progressUrl.protocol !== 'https:' || !/(^|\.)savenow\.to$/.test(progressUrl.hostname)) {
      throw new Error('The online service sent an unexpected address.');
    }
    const deadline = Date.now() + 45 * 60000;
    let misses = 0;
    for (let polls = 0; Date.now() < deadline; polls++) {
      await sleep(polls ? 3000 : 1000);
      if (job.state === 'cancelled') return;
      let data;
      try {
        ({ data } = await request('GET', progressUrl.href));
        misses = 0;
      } catch (err) {
        if (++misses >= 5) throw err;
        continue;
      }
      if (job.state === 'cancelled') return;
      const progress = Math.min(Number(data.progress) || 0, 1000);
      if (progress < 1000) {
        updateJob(job, { state: 'downloading', percent: Math.max(job.percent, progress / 10) });
        continue;
      }
      if (!/^https:\/\//.test(data.download_url || '')) {
        throw new Error(data.message || data.text || "The online service couldn't download this video.");
      }
      saveInBrowser(data.download_url);
      return updateJob(job, { state: 'done', percent: 100, url: data.download_url });
    }
    throw new Error('The online service took too long.');
  }

  // A hidden frame hands the file to the browser's downloads without leaving the page.
  function saveInBrowser(url) {
    const frame = el('iframe', { src: url, hidden: true, referrerPolicy: 'no-referrer' });
    document.body.append(frame);
    setTimeout(() => frame.remove(), 5 * 60000);
  }

  function cancelJob(job) {
    updateJob(job, { state: 'cancelled' });
    if (job.helperId) callHelper('DELETE', `/jobs/${job.helperId}`).catch(() => {});
  }

  // ---------------------------------------------------------------------------
  // UI helpers. Built node by node: YouTube's Trusted Types policy blocks innerHTML.
  // ---------------------------------------------------------------------------

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key in node && key !== 'role') node[key] = value;
      else node.setAttribute(key, value);
    }
    node.append(...children.flat().filter((child) => child != null && child !== false));
    return node;
  }

  function icon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  }

  function formatSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
    return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
  }

  /** Seconds from "83", "1:23", "1:23.5" or "1:02:03"; null when empty, NaN when it isn't a time. */
  function parseTime(text) {
    const value = text.trim().replace(',', '.');
    if (!value) return null;
    if (!/^(\d+:){0,2}\d+(\.\d+)?$/.test(value)) return NaN;
    const parts = value.split(':').map(Number);
    if (parts.slice(1).some((n) => n >= 60)) return NaN;
    return parts.reduce((total, n) => total * 60 + n, 0);
  }

  function formatTime(total) {
    const s = Math.round(total);
    const parts = s >= 3600 ? [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60] : [Math.floor(s / 60), s % 60];
    return parts.map((n, i) => (i ? String(n).padStart(2, '0') : n)).join(':');
  }

  // YouTube's own colours, so the dialog follows its light and dark themes.
  const CSS = `
    :host {
      --base: var(--yt-sys-color-baseline--menu-background, #fff);
      --text: var(--yt-sys-color-baseline--text-primary, #0f0f0f);
      --text-inverse: var(--yt-sys-color-baseline--text-primary-inverse, #fff);
      --muted: var(--yt-sys-color-baseline--text-secondary, #606060);
      --fill: var(--yt-sys-color-baseline--additive-background, rgba(0,0,0,.05));
      --fill-hover: var(--yt-sys-color-baseline--button-chip-background-hover, rgba(0,0,0,.1));
      --line: var(--yt-sys-color-baseline--outline, rgba(0,0,0,.1));
      --link: var(--yt-sys-color-baseline--call-to-action, #065fd4);
      --error: var(--yt-sys-color-baseline--error-indicator, #c30027);
    }
    * { box-sizing: border-box; }
    dialog {
      width: min(480px, calc(100vw - 32px)); max-height: calc(100vh - 48px); padding: 0; border: 0;
      border-radius: 12px; overflow: auto; background: var(--base); color: var(--text);
      font: 400 14px/20px Roboto, Arial, sans-serif; box-shadow: 0 4px 32px rgba(0,0,0,.25);
    }
    dialog:focus { outline: none; }
    dialog::backdrop { background: rgba(0,0,0,.5); }
    header { display: flex; align-items: center; padding: 12px 12px 4px 24px; }
    h2 { flex: 1; margin: 0; font-size: 20px; line-height: 28px; font-weight: 700; }
    button, select, input { font: inherit; color: inherit; }
    button { border: 0; background: none; cursor: pointer; }
    :focus-visible { outline: 2px solid var(--link); outline-offset: 2px; }
    .icon { width: 40px; height: 40px; padding: 8px; border-radius: 50%; }
    .icon:hover { background: var(--fill-hover); }
    svg { display: block; width: 24px; height: 24px; fill: currentColor; }
    .video { display: flex; gap: 12px; padding: 8px 24px 16px; }
    .thumb { position: relative; flex: none; width: 128px; height: 72px; border-radius: 8px; overflow: hidden; background: var(--fill); }
    .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .thumb span { position: absolute; right: 4px; bottom: 4px; padding: 0 4px; border-radius: 4px; background: rgba(0,0,0,.6); color: #fff; font: 500 12px/18px Roboto, Arial, sans-serif; }
    .title { font-weight: 500; font-size: 14px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .muted { color: var(--muted); font-size: 12px; line-height: 18px; }
    .tabs { display: flex; padding: 0 24px; border-bottom: 1px solid var(--line); }
    .tabs button { flex: 1; padding: 12px 0 10px; border-bottom: 2px solid transparent; color: var(--muted); font-weight: 500; }
    .tabs [aria-selected=true] { color: var(--text); border-color: var(--text); }
    .body { padding: 16px 24px 0; }
    .label { margin: 0 0 8px; font-weight: 500; }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
    .chip { min-height: 32px; padding: 6px 12px; border-radius: 8px; background: var(--fill); font-weight: 500; }
    .chip svg { width: 18px; height: 18px; margin: 0 6px 0 -2px; display: inline-block; vertical-align: -4px; }
    .chip:hover { background: var(--fill-hover); }
    .chip[aria-pressed=true] { background: var(--text); color: var(--text-inverse); }
    .chip small { margin-left: 6px; font-size: 12px; font-weight: 400; opacity: .7; }
    select, input { width: 100%; height: 36px; padding: 0 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--base); }
    .cut { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px; }
    .time { position: relative; display: flex; align-items: center; gap: 8px; }
    .time input { min-width: 0; padding-right: 48px; }
    .now { position: absolute; right: 4px; height: 28px; padding: 0 8px; border-radius: 6px; color: var(--link); font-weight: 500; font-size: 12px; }
    .now:hover { background: var(--fill-hover); }
    .field { display: block; margin-bottom: 16px; }
    .switch { display: flex; align-items: center; gap: 16px; margin-bottom: 16px; cursor: pointer; }
    .switch > div { flex: 1; }
    .body > .switch + :is(.field, .cut, p) { margin-top: -4px; }
    .switch .label { margin: 0; }
    .switch input { appearance: none; flex: none; position: relative; width: 36px; height: 20px; margin: 0; padding: 0; border: 0; border-radius: 10px; background: var(--fill-hover); cursor: pointer; transition: background .15s; }
    .switch input::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.4); transition: transform .15s; }
    .switch input:checked { background: var(--link); }
    .switch input:checked::after { transform: translateX(16px); }
    .field .muted { display: block; margin-top: 4px; }
    p { margin: 0 0 12px; }
    .command { display: flex; align-items: center; gap: 8px; margin-bottom: 16px; padding: 4px 4px 4px 12px; border-radius: 8px; background: var(--fill); }
    .command code { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 12px/18px "Roboto Mono", Menlo, monospace; }
    a { color: var(--link); text-decoration: none; }
    footer { padding: 4px 24px 20px; }
    .actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
    .actions .muted { flex: 1; }
    .pill { height: 36px; padding: 0 16px; border-radius: 18px; background: var(--fill); font-weight: 500; white-space: nowrap; }
    .pill:hover { background: var(--fill-hover); }
    .pill.primary { background: var(--text); color: var(--text-inverse); }
    .pill.primary:hover { opacity: .85; }
    .bar { height: 4px; margin: 0 0 12px; border-radius: 2px; background: var(--fill-hover); overflow: hidden; }
    .bar div { height: 100%; border-radius: 2px; background: #f03; transition: width .4s; }
    .error { color: var(--error); }
    /* Looks like the service's button while that one loads, so switching options doesn't flicker. */
    .online { position: relative; height: 36px; margin-bottom: 8px; border-radius: 18px; background: #0f0f0f; color: #fff;
      font: 500 14px/36px Arial, sans-serif; text-align: center; overflow: hidden; }
    .online iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; opacity: 0; pointer-events: none; transition: opacity .15s; }
    .online iframe.loaded { opacity: 1; pointer-events: auto; }
    .bar.waiting div { width: 40%; transition: none; animation: waiting 1.4s ease-in-out infinite; }
    @keyframes waiting { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
    .text { padding: 0; color: var(--link); }
    .toast { position: fixed; left: 24px; bottom: 24px; max-width: 400px; margin: 0; padding: 12px 16px; border: 0; border-radius: 8px;
      background: var(--text); color: var(--text-inverse); font: 400 14px/20px Roboto, Arial, sans-serif; }
  `;

  // A shadow root keeps YouTube's styles out of the dialog and the dialog's out of YouTube.
  function createHost() {
    const host = el('div');
    const root = host.attachShadow({ mode: 'closed' });
    root.append(el('style', { textContent: CSS }));
    // Typing here must not trigger YouTube's keyboard shortcuts.
    for (const type of ['keydown', 'keypress', 'keyup']) host.addEventListener(type, (e) => e.stopPropagation());
    document.body.append(host);
    return { host, root };
  }

  function toast(text) {
    const { host, root } = createHost();
    root.append(el('div', { className: 'toast', role: 'status' }, text));
    host.style.cssText = 'position:relative;z-index:9999';
    setTimeout(() => host.remove(), 5000);
  }

  function copyButton(text) {
    const button = el('button', { className: 'pill', type: 'button', onclick: () => {
      GM_setClipboard(text, 'text');
      button.textContent = 'Copied';
      setTimeout(() => { button.textContent = 'Copy'; }, 1500);
    } }, 'Copy');
    return button;
  }

  const command = (text) => el('div', { className: 'command' }, el('code', { title: text }, text), copyButton(text));

  // ---------------------------------------------------------------------------
  // Dialog
  // ---------------------------------------------------------------------------

  let dialog = null;

  class DownloadDialog {
    constructor(video) {
      this.video = video;
      this.engine = setting.engine;
      this.showSettings = false;
      this.helper = null; // null while checking, then { ok } or { problem }
      this.type = GM_getValue('type', 'video');
      this.audio = GM_getValue('audio', 'mp3');
      this.withSubtitles = GM_getValue('withSubtitles', false);
      const codes = video.subtitles.map((s) => s.code);
      const language = GM_getValue('subtitleLanguage', 'en');
      this.subtitles = codes.find((c) => c === language) || codes.find((c) => /^en\b/.test(c)) || codes[0] || '';
      if (!cuts.has(video.id)) cuts.set(video.id, { on: false, from: '', until: '' });
      const wanted = GM_getValue('height', 1080);
      const heights = video.qualities.map((q) => q.height);
      this.height = heights.find((h) => h <= wanted) || heights[heights.length - 1];

      const { host, root } = createHost();
      this.host = host;
      this.body = el('div');
      this.footer = el('footer');
      this.element = el('dialog', { 'aria-label': 'Download', tabIndex: -1, onclose: () => this.destroy() }, this.body, this.footer);
      // A press that starts and ends on the backdrop closes it, like YouTube's own dialogs.
      let pressedOutside = false;
      this.element.addEventListener('pointerdown', (e) => { pressedOutside = e.target === this.element; });
      this.element.addEventListener('click', (e) => { if (pressedOutside && e.target === this.element) this.element.close(); });
      root.append(this.element);
      this.render();
      this.element.showModal();
      this.element.focus(); // otherwise the settings icon gets the focus ring
      this.checkHelper();
    }

    destroy() {
      this.host.remove();
      if (dialog === this) dialog = null;
    }

    async checkHelper() {
      if (this.engine !== 'local') return;
      this.helper = null;
      let result;
      if (!setting.token) result = { problem: 'setup' };
      else {
        try {
          const status = await callHelper('GET', '/status');
          result = status.missing.length ? { problem: 'missing', missing: status.missing }
            : { ok: true, canCut: Boolean(status.features?.includes('cut')) };
        } catch (err) {
          result = { problem: err.status === 401 ? 'token' : 'offline' };
        }
      }
      this.helper = result;
      if (this.engine === 'local' && !this.showSettings) this.render();
    }

    // { start, end } in seconds, null for the whole video, or a thrown message for the user.
    readCut() {
      const { on, from, until } = cuts.get(this.video.id);
      if (this.engine !== 'local' || !on) return null;
      if (!this.helper.canCut) throw new Error('Update the helper to cut videos, or turn Cut off.');
      let [start, end] = [parseTime(from), parseTime(until)];
      if (Number.isNaN(start) || Number.isNaN(end)) throw new Error('Write the cut times like 1:23 or 1:02:03.');
      const { seconds } = this.video;
      if (seconds && start >= seconds) throw new Error(`The cut starts after the video ends (${formatTime(seconds)}).`);
      if (seconds && end >= seconds) end = null;
      if (!start) start = null;
      if (end !== null && end <= (start || 0)) throw new Error('The cut has to end after it starts.');
      return start === null && end === null ? null : { start, end };
    }

    get choice() {
      return this.type === 'audio' ? { audio: this.audio } : { height: this.height, subtitles: this.withSubtitles ? this.subtitles : '' };
    }

    setEngine(engine) {
      if (engine === this.engine && !this.showSettings) return;
      this.engine = engine;
      this.showSettings = false;
      GM_setValue('engine', engine);
      this.render();
      this.checkHelper();
    }

    render() {
      const { video } = this;
      const tab = (engine, label) => el('button', {
        type: 'button', role: 'tab', 'aria-selected': String(this.engine === engine), onclick: () => this.setEngine(engine),
      }, label);
      this.body.replaceChildren(
        el('header', {},
          el('h2', {}, this.showSettings ? 'Download settings' : 'Download'),
          el('button', { className: 'icon', type: 'button', title: 'Settings', 'aria-label': 'Settings', 'aria-pressed': String(this.showSettings),
            onclick: () => { this.showSettings = !this.showSettings; this.render(); } }, icon('settings')),
          el('button', { className: 'icon', type: 'button', title: 'Close', 'aria-label': 'Close', onclick: () => this.element.close() }, icon('close'))),
        ...(this.showSettings ? [el('div', { className: 'body' }, this.settingsView())] : [
          el('div', { className: 'video' },
            el('div', { className: 'thumb' },
              el('img', { src: `https://i.ytimg.com/vi/${video.id}/mqdefault.jpg`, alt: '' }),
              video.seconds > 0 && el('span', {}, formatTime(video.seconds))),
            el('div', {}, el('div', { className: 'title' }, video.title || 'YouTube video'), el('div', { className: 'muted' }, video.channel))),
          setting.tabs === 'both' && el('div', { className: 'tabs', role: 'tablist' }, tab('local', 'On this computer'), tab('online', 'Online service')),
          el('div', { className: 'body' }, this.mainView()),
        ].filter(Boolean)));
      this.renderFooter();
    }

    mainView() {
      if (this.video.live) return el('p', {}, "This video is live. You can download it once the stream has ended.");
      if (this.engine === 'local') {
        if (!this.helper) return el('p', { className: 'muted' }, 'Connecting to the helper…');
        if (this.helper.problem) return this.setupView();
      }
      return this.optionsView();
    }

    // Shows a size that follows the cut while you type. "~" marks an estimate.
    sizeLabel(bytes, estimate = false) {
      const node = el('span');
      this.sizes.push({ node, bytes, estimate });
      return node;
    }

    updateSizes() {
      const { seconds } = this.video;
      let share = 1;
      try {
        const cut = seconds && this.readCut();
        if (cut) share = ((cut.end ?? seconds) - (cut.start ?? 0)) / seconds;
      } catch { /* times still being typed: keep showing the full size */ }
      for (const { node, bytes, estimate } of this.sizes) {
        node.textContent = bytes ? `${estimate || share < 1 ? '~' : ''}${formatSize(bytes * share)}` : '';
      }
    }

    optionsView() {
      this.sizes = [];
      const nodes = this.optionNodes();
      this.updateSizes();
      return nodes;
    }

    optionNodes() {
      const chip = (label, pressed, onclick, detail, iconName) => el('button', {
        className: 'chip', type: 'button', 'aria-pressed': String(pressed), onclick,
      }, iconName && icon(iconName), label, detail && el('small', {}, detail));
      const pick = (key, value) => () => {
        this[key] = value;
        GM_setValue(key, value);
        this.render();
      };
      const nodes = [
        el('div', { className: 'chips' },
          chip('Video', this.type === 'video', pick('type', 'video'), '', 'video'),
          chip('Audio only', this.type === 'audio', pick('type', 'audio'), '', 'audio')),
      ];
      if (this.type === 'audio') {
        // The helper makes MP3s at LAME's best variable quality, around 245 kbit/s.
        const mp3Size = this.engine === 'local' ? this.video.seconds * 245000 / 8 : 0;
        const m4aSize = this.engine === 'local' ? this.video.audioSize : 0;
        nodes.push(el('div', { className: 'label' }, 'Format'), el('div', { className: 'chips' },
          chip('MP3', this.audio === 'mp3', pick('audio', 'mp3'), mp3Size ? ['plays anywhere · ', this.sizeLabel(mp3Size, true)] : 'plays anywhere'),
          chip('M4A', this.audio === 'm4a', pick('audio', 'm4a'), m4aSize ? ["YouTube's original · ", this.sizeLabel(m4aSize)] : "YouTube's original")), ...this.cutView());
        return nodes;
      }
      const qualities = this.video.qualities.filter((q) => this.engine === 'local'
        // The service's keyless button quietly turns 1440p into 720p, so don't offer it there.
        || (ONLINE_FORMATS[q.height] && (setting.apiKey || q.height !== 1440)));
      if (qualities.length && !qualities.some((q) => q.height === this.height)) this.height = qualities[qualities.length - 1].height;
      nodes.push(el('div', { className: 'label' }, 'Quality'), el('div', { className: 'chips' }, qualities.map((q) =>
        chip(`${q.height}p${q.fps}`, q.height === this.height, pick('height', q.height), q.size && this.sizeLabel(q.size)))));
      if (this.engine === 'local' && this.video.subtitles.length) {
        nodes.push(this.toggle('Subtitles', this.withSubtitles, pick('withSubtitles', !this.withSubtitles)));
        if (this.withSubtitles) {
          nodes.push(el('select', { className: 'field', 'aria-label': 'Subtitle language', onchange: (e) => {
            this.subtitles = e.target.value;
            GM_setValue('subtitleLanguage', this.subtitles);
          } }, this.video.subtitles.map((s) => el('option', { value: s.code, selected: s.code === this.subtitles }, s.name))));
        }
      }
      nodes.push(...this.cutView());
      return nodes;
    }

    // A labelled switch whose options only show while it's on.
    toggle(label, on, onchange) {
      return el('label', { className: 'switch' }, el('div', { className: 'label' }, label),
        el('input', { type: 'checkbox', role: 'switch', checked: on, onchange: () => {
          onchange();
          // The view was rebuilt, so keep keyboard focus on the same switch.
          [...this.body.querySelectorAll('.switch')].find((s) => s.textContent === label)?.querySelector('input').focus();
        } }));
    }

    cutView() {
      if (this.engine !== 'local') return [];
      const cut = cuts.get(this.video.id);
      const label = this.toggle('Cut', cut.on, () => {
        cut.on = !cut.on;
        this.cutError = '';
        this.render();
      });
      if (!cut.on) return [label];
      if (!this.helper.canCut) {
        return [label, el('p', { className: 'muted' }, `Update the helper to cut videos: run this in ${TERMINAL}, then reopen this dialog.`), command(INSTALL_COMMAND)];
      }
      const field = (key, name, placeholder) => {
        const input = el('input', { type: 'text', value: cut[key], placeholder, autocomplete: 'off', 'aria-label': `Cut ${name.toLowerCase()}`,
          oninput: () => { cut[key] = input.value; this.updateSizes(); this.clearCutError(); } });
        const now = el('button', { className: 'now', type: 'button', title: 'Use the time the player is at', onclick: () => {
          const player = unsafeWindow.document.getElementById('movie_player');
          const tenths = Math.floor(player.getCurrentTime() * 10);
          input.value = cut[key] = formatTime(Math.floor(tenths / 10)) + (tenths % 10 ? `.${tenths % 10}` : '');
          this.updateSizes();
          this.clearCutError();
        } }, 'Now');
        return el('div', { className: 'time' }, el('span', { className: 'muted' }, name), input, getPlayerResponse(this.video.id) && now);
      };
      return [label, el('div', { className: 'cut' },
        field('from', 'From', '0:00'), field('until', 'Until', this.video.seconds ? formatTime(this.video.seconds) : 'end'))];
    }

    clearCutError() {
      if (!this.cutError) return;
      this.cutError = '';
      this.renderFooter();
    }

    setupView() {
      const { problem, missing } = this.helper;
      const intro = {
        setup: `Downloads run on your computer with yt-dlp. Set it up once: paste this into ${TERMINAL}, then paste the token it gives you below.`,
        offline: `The helper isn't running. Run this in ${TERMINAL} to start it again:`,
        token: `That token doesn't match the helper's. Run this in ${TERMINAL} to copy the right one:`,
        missing: `The helper is running, but ${(missing || []).join(' and ')} is missing. Run this in ${TERMINAL} to install it:`,
      }[problem];
      return [
        el('p', {}, intro), command(INSTALL_COMMAND),
        problem === 'missing' ? null : this.tokenField(),
        el('p', { className: 'muted' }, `Or, if you have yt-dlp, download just this video from ${TERMINAL}:`), command(this.manualCommand()),
      ].filter(Boolean);
    }

    manualCommand() {
      const url = `'https://www.youtube.com/watch?v=${this.video.id}'`;
      return this.type === 'audio'
        ? `yt-dlp -x --audio-format ${this.audio} ${url}`
        : `yt-dlp -S res:${this.height} --merge-output-format mp4 ${url}`;
    }

    tokenField() {
      const input = el('input', { type: 'password', value: setting.token, autocomplete: 'off', 'aria-label': 'Helper token', placeholder: 'Paste the token' });
      input.addEventListener('change', () => {
        GM_setValue('helperToken', input.value.trim());
        this.helper = null;
        this.checkHelper();
      });
      return el('label', { className: 'field' }, el('div', { className: 'label' }, 'Helper token'), input);
    }

    settingsView() {
      const field = (label, key, value, type, hint) => el('label', { className: 'field' },
        el('div', { className: 'label' }, label),
        el('input', { type, value, autocomplete: 'off', onchange: (e) => { GM_setValue(key, e.target.value.trim()); } }),
        el('span', { className: 'muted' }, hint));
      return [
        el('label', { className: 'switch' },
          el('div', {}, el('div', { className: 'label' }, 'Show Download under the video'),
            el('div', { className: 'muted' }, 'Moves it out of the ... menu, next to Save.')),
          el('input', { type: 'checkbox', role: 'switch', checked: setting.rowButton,
            onchange: (e) => { GM_setValue('rowButton', e.target.checked); updateRowButton(); } })),
        el('label', { className: 'field' }, el('div', { className: 'label' }, 'Download with'),
          el('select', { onchange: (e) => {
            GM_setValue('tabs', e.target.value);
            this.engine = setting.engine;
            this.cutError = '';
          } }, [['both', 'Show both tabs'], ['local', 'Only this computer'], ['online', 'Only the online service']]
            .map(([value, name]) => el('option', { value, selected: value === setting.tabs }, name)))),
        field('Helper token', 'helperToken', setting.token, 'password', 'Shown and copied by the helper installer.'),
        field('Helper port', 'helperPort', String(setting.port), 'number', `Only change it if you changed it in the helper's config. Default: ${DEFAULT_PORT}.`),
        field('Online service API key (optional)', 'onlineApiKey', setting.apiKey, 'password',
          'From video-download-api.com. With a key, online downloads run in this dialog, with no ads or new tabs. It’s a paid service.'),
      ];
    }

    onlineEmbed() {
      const { audio, height } = this.choice;
      const format = audio || (height === 2160 ? '4k' : ONLINE_FORMATS[height]);
      const query = new URLSearchParams({ url: `https://www.youtube.com/watch?v=${this.video.id}`, f: format, color: '0f0f0f',
        css: `data:text/css,${encodeURIComponent(ONLINE_BUTTON_CSS)}` });
      return [
        el('div', { className: 'online' },
          el('span', { 'aria-hidden': 'true' }, `Download ${audio ? audio.toUpperCase() : `MP4 ${height === 2160 ? '4K' : `${height}p`}`}`),
          el('iframe', { src: `${ONLINE_HOST}/api/button/?${query}`, title: 'Online download service', referrerPolicy: 'no-referrer',
            onload: (e) => e.target.classList.add('loaded') })),
        el('div', { className: 'muted' },
          'savenow.to opens an ad tab when you click. Its button shows the progress; click it again at the end to save.',
          ...(setting.tabs === 'both' ? [' For no ads or new tabs, ',
            el('button', { className: 'text', type: 'button', onclick: () => this.setEngine('local') },
              setting.token ? 'download on this computer' : 'set up downloads on this computer'), '.'] : []))];
    }

    renderFooter() {
      const button = (label, onclick, primary) => el('button', { className: primary ? 'pill primary' : 'pill', type: 'button', onclick }, label);
      const actions = (text, ...buttons) => el('div', { className: 'actions' }, el('div', { className: 'muted' }, text), buttons);
      if (this.showSettings) {
        this.footer.replaceChildren(actions('', button('Done', () => {
          this.showSettings = false;
          this.render();
          this.checkHelper();
        }, true)));
        return;
      }

      const job = jobs.get(this.video.id);
      const again = () => { jobs.delete(this.video.id); this.renderFooter(); };
      if (job && ['starting', 'downloading', 'cutting', 'processing'].includes(job.state)) {
        const speed = job.speed ? ` · ${(job.speed / 1e6).toFixed(1)} MB/s` : '';
        const left = job.eta ? ` · ${formatTime(job.eta)} left` : '';
        const text = job.state === 'starting' ? `${job.step || 'Starting'}…`
          : job.state === 'processing' ? 'Finishing the file…' : `${job.state === 'cutting' ? 'Cutting · ' : ''}${Math.floor(job.percent)}%${speed}${left}`;
        // Updated in place: rebuilding it on every progress check would restart the animation.
        if (this.progress?.job !== job || !this.progress.bar.isConnected) {
          const fill = el('div');
          const bar = el('div', { className: 'bar' }, fill);
          const status = el('div', { className: 'muted' });
          this.progress = { job, bar, fill, status };
          this.footer.replaceChildren(bar, el('div', { className: 'actions' }, status, button('Cancel', () => cancelJob(job))));
        }
        const { bar, fill, status } = this.progress;
        const waiting = !job.percent && job.state !== 'processing';
        bar.classList.toggle('waiting', waiting);
        fill.style.width = waiting ? '' : `${job.percent}%`;
        status.textContent = text;
        return;
      }
      if (job?.state === 'done') {
        const isLocal = job.engine === 'local';
        this.footer.replaceChildren(actions(
          isLocal ? `Saved to ${job.folder}` : "Saving with your browser's downloads.",
          button('Download again', again),
          isLocal
            ? button('Show file', () => callHelper('POST', `/jobs/${job.helperId}/reveal`).catch((err) => {
              updateJob(job, { state: 'error', error: err.status ? err.message : 'Lost contact with the helper on your computer.' });
            }), true)
            : button('Save again', () => saveInBrowser(job.url), true)));
        return;
      }
      if (this.video.live || (this.engine === 'local' && !this.helper?.ok)) {
        this.footer.replaceChildren();
        return;
      }
      if (this.engine === 'online' && !setting.apiKey) {
        this.footer.replaceChildren(...this.onlineEmbed());
        return;
      }
      const start = button(job?.state === 'error' ? 'Try again' : 'Download', () => {
        try {
          const cut = this.readCut();
          startJob(this.video, { ...this.choice, cut }, this.engine);
        } catch (err) {
          this.cutError = err.message;
          this.renderFooter();
        }
      }, true);
      const error = (this.engine === 'local' && this.cutError) || (job?.state === 'error' && job.error);
      this.footer.replaceChildren(
        ...(error ? [el('p', { className: 'error', role: 'alert' }, error)] : []),
        actions(this.engine === 'online' ? 'savenow.to sees the video you pick.' : '', start));
    }
  }

  async function openDialog(videoId) {
    if (!videoId || dialog) return;
    const video = await getVideo(videoId);
    if (!dialog) dialog = new DownloadDialog(video);
  }

  // ---------------------------------------------------------------------------
  // YouTube's Download button
  // ---------------------------------------------------------------------------

  // Runs before YouTube's own handler, which would offer Premium instead.
  function onNativeDownload(event) {
    if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
    const item = event.target.closest?.(NATIVE_DOWNLOAD);
    if (!item) return;
    const data = item.data || item.wrappedJSObject?.data;
    const videoId = data?.serviceEndpoint?.offlineVideoEndpoint?.videoId || getPageVideoId();
    if (!videoId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    item.closest('tp-yt-iron-dropdown')?.close?.();
    openDialog(videoId);
  }
  window.addEventListener('click', onNativeDownload, true);
  window.addEventListener('keydown', onNativeDownload, true);

  // Drops the "Try Premium" line, since the button no longer leads there, and YouTube's own
  // Download entry while ours is in the row (only for the open video, not for feed menus).
  document.head.append(el('style', { textContent: `
    ytd-menu-service-item-download-renderer basic-content-view-model,
    html.moura-download-in-row ytd-watch-metadata ytd-download-button-renderer,
    html.moura-download-in-row.moura-video-menu ytd-menu-service-item-download-renderer { display: none !important; }
    #${ROW_BUTTON_ID} { flex: none; margin-left: 8px; }
    #${ROW_BUTTON_ID} svg { display: block; width: 24px; height: 24px; fill: currentColor; pointer-events: none; }
  ` }));

  // YouTube reuses one popup for every "..." menu, so remember which one was opened last.
  window.addEventListener('click', (event) => {
    if (event.target.closest?.('ytd-popup-container')) return;
    document.documentElement.classList.toggle('moura-video-menu', Boolean(event.target.closest?.('ytd-watch-metadata')));
  }, true);

  // ---------------------------------------------------------------------------
  // Optional Download button in the row under the video
  // ---------------------------------------------------------------------------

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

  function buildRowButton(reference) {
    const button = el('button', {
      // Same classes as the native button next to it, in its icon-only form.
      className: reference.className.replace('ytSpecButtonShapeNextIconLeading', 'ytSpecButtonShapeNextIconButton'),
      type: 'button', 'aria-label': 'Download',
      // Opened with the mouse, focus shouldn't come back to the button as a blue ring.
      onclick: (e) => { if (e.detail) button.blur(); openDialog(getPageVideoId()); },
    }, el('div', { className: 'ytSpecButtonShapeNextIcon', 'aria-hidden': 'true' }, icon('download')));
    addTooltip(button);
    return el('div', { id: ROW_BUTTON_ID }, button);
  }

  function updateRowButton() {
    let wrapper = document.getElementById(ROW_BUTTON_ID);
    const list = document.querySelector('ytd-watch-metadata #actions ytd-menu-renderer > #flexible-item-buttons');
    const reference = list?.parentElement.querySelector('yt-button-view-model button.ytSpecButtonShapeNextTonal');
    const show = setting.rowButton && location.pathname === '/watch' && Boolean(wrapper || reference);
    // YouTube's own entry only goes away once ours is really there.
    document.documentElement.classList.toggle('moura-download-in-row', show);
    if (!show) return void wrapper?.remove();
    wrapper ||= buildRowButton(reference);
    // After YouTube's button list, not inside it, so its re-renders leave it alone. The Watch
    // Later button userscript wants that same spot, so go after it when it's there.
    const previous = document.getElementById('moura-watch-later-btn') || list;
    if (previous && previous.nextElementSibling !== wrapper) previous.after(wrapper);
  }

  // YouTube swaps videos without reloading and fills the page in stages; a light poll covers both.
  setInterval(updateRowButton, 1000);
  updateRowButton();

  // For Shorts and videos where YouTube shows no Download button.
  GM_registerMenuCommand('Download this video', () => {
    const videoId = getPageVideoId();
    if (videoId) openDialog(videoId);
    else toast('Open a video first.');
  });
})();
