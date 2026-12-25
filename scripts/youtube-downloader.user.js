// ==UserScript==
// @name         YouTube Downloader – download videos from YouTube's own Download button
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-25
// @description  Makes YouTube's Download button open a dialog for video, audio, clips, GIFs and subtitles, with SponsorBlock skipping. Downloads with yt-dlp through a small free helper you install on your computer, or with an online service that shows ads.
// @antifeature  ads The optional online service (savenow.to) opens ad tabs when you use its free button. Downloads on your computer have no ads.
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
  const HELPER_VERSION = '2026-12-24.4'; // the newest helper this script knows: VERSION in server.py
  const SEGMENTS = { // SponsorBlock's types, with a hint for the less obvious ones
    sponsor: ['Sponsors', 'Paid promotions'],
    selfpromo: ['Self-promotion', "The channel's own merch, memberships and shout-outs"],
    interaction: ['Reminders', 'Asking to like, subscribe or comment'],
    intro: ['Intros', 'Intro animations and pauses without content'],
    outro: ['Outros', 'End cards and credits'],
    preview: ['Previews', 'Recaps and "coming up" clips'],
    hook: ['Greetings', 'Hooks and greetings at the start'],
    filler: ['Tangents', "Jokes and side topics the video doesn't need"],
    music_offtopic: ['Non-music', 'Parts of a music video without music'],
  };
  const GIF_WIDTHS = { Small: 320, Medium: 480, Large: 640 };
  const GIF_MAX_SECONDS = 30; // the helper has the same limit
  const ONLINE_FORMATS = { 2160: 'mp44k', 1440: '1440', 1080: '1080', 720: '720', 480: '480', 360: '360' };
  // Makes the service's keyless button look like the dialog's own, passed through its "css" option.
  // It's another site's page, so it can't see YouTube's colours or font and needs them spelled out.
  const onlineButtonCss = (background, text) => `
    @import url("https://fonts.googleapis.com/css2?family=Roboto:wght@500&display=block");
    body, button { font-family: Roboto, Arial, sans-serif; }
    body { border-radius: 18px; }
    #downloadButton { display: block; text-decoration: none; }
    #downloadButton, .progress-button { height: 100vh; }
    #downloadButton:hover .progress-button { filter: none; }
    .progress-button { display: flex; align-items: center; justify-content: center; border-radius: 18px; box-shadow: none;
      background: ${background} !important; color: ${text} !important; font: 500 14px/20px Roboto, Arial, sans-serif; }
    #percentageText { position: static; transform: none; width: auto; margin: 0; padding: 0; font-size: 14px; white-space: nowrap; }
    #percentageText svg, #buttonTitle { display: none; }
    .header { position: absolute; z-index: 3; top: auto; bottom: 0; left: 0; width: 100%; height: 3px; background: transparent; pointer-events: none; }
    .progress-container { background: transparent; }
    .progress-bar { height: 3px; background: #f03; }`;
  // YouTube's Download entry in the "..." menu, and the button it uses when there's room.
  const NATIVE_DOWNLOAD = 'ytd-menu-service-item-download-renderer, ytd-download-button-renderer';
  const ROW_BUTTON_ID = 'moura-download-btn';
  const SHORTS_BUTTON_CLASS = 'moura-shorts-download';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SPONSOR_URL = 'https://github.com/sponsors/RMoura98';
  const ICONS = {
    back: 'M20 11H7.4l4.3-4.3a1 1 0 1 0-1.4-1.4l-6 6a1 1 0 0 0 0 1.4l6 6a1 1 0 0 0 1.4-1.4L7.4 13H20a1 1 0 1 0 0-2Z',
    connected: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.7 7.7-5.5 5.5a1 1 0 0 1-1.4 0l-2.5-2.5a1 1 0 1 1 1.4-1.4l1.8 1.8 4.8-4.8a1 1 0 0 1 1.4 1.4Z',
    subtitles: 'M4.5 4A2.5 2.5 0 0 0 2 6.5v11A2.5 2.5 0 0 0 4.5 20h15a2.5 2.5 0 0 0 2.5-2.5v-11A2.5 2.5 0 0 0 19.5 4h-15ZM6 11h4v1.6H6V11Zm5.5 0H18v1.6h-6.5V11ZM6 14.5h6.5v1.6H6v-1.6Zm8 0h4v1.6h-4v-1.6Z',
    warning: 'M10.27 3.5a2 2 0 0 1 3.46 0l8.25 14.25A2 2 0 0 1 20.25 20.75H3.75a2 2 0 0 1-1.73-3L10.27 3.5ZM12 8a1 1 0 0 0-1 1v5a1 1 0 1 0 2 0V9a1 1 0 0 0-1-1Zm0 8a1.25 1.25 0 1 0 0 2.5A1.25 1.25 0 0 0 12 16Z',
    heart: 'M12 20.7l-1.4-1.3C5.4 14.7 2 11.6 2 7.9 2 4.9 4.4 2.5 7.4 2.5c1.7 0 3.4.8 4.6 2.1 1.2-1.3 2.9-2.1 4.6-2.1 3 0 5.4 2.4 5.4 5.4 0 3.7-3.4 6.8-8.6 11.5L12 20.7Z',
    gif: 'M4.5 4A2.5 2.5 0 0 0 2 6.5v11A2.5 2.5 0 0 0 4.5 20h15a2.5 2.5 0 0 0 2.5-2.5v-11A2.5 2.5 0 0 0 19.5 4h-15ZM8.3 9c1 0 1.8.4 2.3 1.1l-1 .9c-.3-.4-.7-.6-1.3-.6-.9 0-1.5.6-1.5 1.6s.6 1.6 1.5 1.6c.4 0 .7-.1.9-.2v-.7H8.2v-1.2h2.5v2.6c-.6.5-1.4.9-2.4.9-1.8 0-3.1-1.2-3.1-3S6.5 9 8.3 9Zm3.7.1h1.6v5.8H12V9.1Zm2.9 0h4v1.4h-2.4v1h2.2v1.3h-2.2v2.1h-1.6V9.1Z',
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
    get rowButton() { return Boolean(GM_getValue('rowButton', true)); },
    get shortsButton() { return Boolean(GM_getValue('shortsButton', true)); },
    // What the dialog starts with: null for the last used choices, or fixed ones as { type, height, audio, withSubtitles, skipSponsors }.
    get startWith() { return GM_getValue('startWith', null); },
    get apiKey() { return String(GM_getValue('onlineApiKey', '')).trim(); },
  };
  // What "Reset to defaults" puts back. The token, port and API key stay: without them downloads stop working.
  const DEFAULTS = {
    tabs: 'both', engine: 'local', rowButton: true, shortsButton: true, startWith: null, type: 'video', height: 1080, audio: 'mp3', gifWidth: 480, subtitleFile: 'srt',
    withSubtitles: false, subtitleLanguage: 'en', audioLanguage: '', exactClip: true, skipSponsors: false, skipSegments: ['sponsor'],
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
  // Shorts have a player of their own; the normal one stays in the page, hidden.
  function getPlayer(videoId) {
    return ['movie_player', 'shorts-player'].map((id) => unsafeWindow.document.getElementById(id))
      .find((player) => player?.getPlayerResponse?.()?.videoDetails?.videoId === videoId) || null;
  }

  function getPlayerResponse(videoId) {
    return getPlayer(videoId)?.getPlayerResponse() || null;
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

  // The small frames YouTube shows over its progress bar: sheets of them, at several sizes.
  function readStoryboard(response) {
    const spec = response?.storyboards?.playerStoryboardSpecRenderer?.spec;
    if (!spec) return null;
    const [base, ...levels] = spec.split('|');
    const parsed = levels.map((level, index) => {
      const [width, height, count, columns, rows, interval, name, sigh] = level.split('#');
      return { index, width: +width, height: +height, count: +count, columns: +columns, rows: +rows, interval: +interval, name, sigh };
    }).filter((l) => l.count > 1 && l.width && l.height && l.sigh);
    const level = parsed.filter((l) => l.height <= 90 || l.width <= 90).pop() || parsed[0];
    if (!level) return null;
    const url = (sheet) => `${base.replace('$L', level.index).replace('$N', () => level.name).replace('$M', sheet)}&sigh=${level.sigh}`;
    return {
      ratio: level.width / level.height,
      // Shows the frame nearest to `time` as the element's background, `width` pixels wide.
      draw(node, time, duration, width) {
        const position = level.interval ? (time * 1000) / level.interval : (time / duration) * level.count;
        const frame = Math.max(0, Math.min(level.count - 1, Math.floor(position)));
        const perSheet = level.columns * level.rows;
        const cell = frame % perSheet;
        const height = width / this.ratio;
        node.style.backgroundImage = `url("${url(Math.floor(frame / perSheet))}")`;
        node.style.backgroundSize = `${width * level.columns}px auto`;
        node.style.backgroundPosition = `${-(cell % level.columns) * width}px ${-Math.floor(cell / level.columns) * height}px`;
      },
    };
  }

  function readChapters(videoId, seconds) {
    const player = unsafeWindow.document.getElementById('movie_player');
    const page = player?.getWatchNextResponse?.() || unsafeWindow.document.querySelector('ytd-watch-flexy')?.data;
    if (page?.currentVideoEndpoint?.watchEndpoint?.videoId !== videoId) return [];
    const bar = page.playerOverlays?.playerOverlayRenderer?.decoratedPlayerBarRenderer?.decoratedPlayerBarRenderer?.playerBar;
    const marked = (bar?.multiMarkersPlayerBarRenderer?.markersMap || []).find((m) => m.value?.chapters?.length > 1);
    const chapters = (marked?.value.chapters || []).map(({ chapterRenderer: c }) => ({
      title: c?.title?.simpleText || c?.title?.runs?.map((run) => run.text).join('') || 'Chapter',
      start: Number(c?.timeRangeStartMillis) / 1000,
    })).filter((c) => c.start >= 0 && c.start < seconds);
    return chapters.map((c, i) => ({ ...c, end: chapters[i + 1]?.start ?? seconds }));
  }

  // Dubbed videos: track ids look like "en.4" for the original and "pt.3" or "pt.10" for dubs.
  function readAudioTracks(response) {
    const tracks = new Map();
    for (const { audioTrack } of response?.streamingData?.adaptiveFormats || []) {
      const [code, kind] = audioTrack?.id?.split('.') || [];
      if (code) tracks.set(audioTrack.id, { code, name: audioTrack.displayName || code, original: kind === '4' });
    }
    const all = [...tracks.values()];
    return all.some((t) => t.original) && all.length > 1 ? all.sort((a, b) => b.original - a.original || a.name.localeCompare(b.name)) : [];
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
      chapters: readChapters(videoId, Number(response?.videoDetails?.lengthSeconds) || 0),
      audioTracks: readAudioTracks(response),
      storyboard: readStoryboard(response),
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

  // Versions look like "2026-12-24" or "2026-12-24.2".
  function isOlder(version, than) {
    const [a, b] = [version, than].map((v) => String(v || '').split(/[-.]/).map(Number));
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0);
    }
    return false;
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
  const cuts = new Map(); // video id -> { on, from, until, gif: { from, until } } as typed, kept while you go and find the moment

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
      ...(choice.gif ? { gif: choice.gif }
        : choice.subtitleFile ? { subtitleFile: choice.subtitleFile, subtitles: choice.subtitles }
        : choice.audio ? { audio: choice.audio } : { height: choice.height, subtitles: choice.subtitles || null }),
      ...(choice.exactCuts != null && { exactCuts: choice.exactCuts }),
      ...(choice.audioLanguage && { audioLanguage: choice.audioLanguage }),
      ...(choice.skipSegments && { skipSegments: choice.skipSegments, skipSponsors: true }),
      // the second is for older helpers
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

  /** 83.52 -> "1:23.5" */
  function formatMoment(seconds) {
    const tenths = Math.round(seconds * 10);
    return formatTime(Math.floor(tenths / 10)) + (tenths % 10 ? `.${tenths % 10}` : '');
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
    .small { gap: 6px; }
    .small .chip { min-height: 28px; padding: 4px 10px; font-size: 12px; }
    .chip:hover { background: var(--fill-hover); }
    .chip[aria-pressed=true] { background: var(--text); color: var(--text-inverse); }
    .chip small { margin-left: 6px; font-size: 12px; font-weight: 400; opacity: .7; }
    select, input { width: 100%; height: 36px; padding: 0 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--base); }
    .cut { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px; }
    .time { position: relative; display: flex; align-items: center; gap: 8px; }
    .time input { min-width: 0; padding-right: 48px; }
    .now { position: absolute; right: 4px; height: 28px; padding: 0 8px; border-radius: 6px; color: var(--link); font-weight: 500; font-size: 12px; }
    .now:hover { background: var(--fill-hover); }
    .timeline-box { margin-bottom: 12px; }
    .timeline { position: relative; height: 45px; margin: 0 6px; border-radius: 4px; background: var(--fill-hover); cursor: pointer; touch-action: none; user-select: none; }
    .strip { display: flex; height: 100%; border-radius: 4px; overflow: hidden; }
    .strip div { flex: none; height: 100%; background-repeat: no-repeat; }
    .marks i { position: absolute; top: 0; bottom: 0; width: 1px; background: rgba(255,255,255,.7); }
    .shade { position: absolute; top: 0; bottom: 0; background: var(--base); opacity: .75; }
    .range { position: absolute; top: 0; bottom: 0; box-shadow: inset 0 3px var(--link), inset 0 -3px var(--link); }
    .handle { position: absolute; top: -2px; bottom: -2px; width: 12px; margin-left: -6px; border-radius: 4px; background: var(--link); cursor: ew-resize; }
    .handle::after { content: ''; position: absolute; left: 5px; top: 15px; bottom: 15px; width: 2px; border-radius: 1px; background: var(--base); }
    .mouse .handle { outline: none; }
    .invalid .range, .invalid .handle { opacity: .4; }
    .preview { position: absolute; bottom: calc(100% + 8px); z-index: 2; border-radius: 8px; overflow: hidden; background: #000; color: #fff; box-shadow: 0 2px 12px rgba(0,0,0,.4); pointer-events: none; }
    .frame { background-repeat: no-repeat; }
    .at { min-width: 48px; text-align: center; font: 500 12px/20px Roboto, Arial, sans-serif; }
    .ends { display: flex; justify-content: space-between; margin: 4px 6px 0; }
    .field { display: block; margin-bottom: 16px; }
    .switch { display: flex; align-items: center; gap: 16px; margin-bottom: 16px; cursor: pointer; }
    .switch > div { flex: 1; }
    .body > .switch + :is(.field, .cut, .chips, p) { margin-top: -4px; }
    .switch .label { margin: 0; }
    .switch input { appearance: none; flex: none; position: relative; width: 36px; height: 20px; margin: 0; padding: 0; border: 0; border-radius: 10px; background: var(--fill-hover); cursor: pointer; transition: background .15s; }
    .switch input::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.4); transition: transform .15s; }
    .switch input:disabled { opacity: .5; cursor: default; }
    .switch input:checked { background: var(--link); }
    .switch input:checked::after { transform: translateX(16px); }
    .check { flex-direction: row-reverse; align-items: flex-start; gap: 8px; margin-top: -4px; }
    .check .label { font-weight: 400; }
    .check input { width: 18px; height: 18px; margin: 1px 0 0; border: 2px solid var(--muted); border-radius: 4px; background: none; }
    .check input::after { inset: 0; width: auto; height: auto; border-radius: 0; background: none; box-shadow: none; transition: none; }
    .check input:checked { border-color: var(--link); }
    /* A rotated corner; its visible part sits a little below its middle, so it's raised to look centred. */
    .check input:checked::after { left: 50%; top: 50%; right: auto; bottom: auto; width: 6px; height: 10px; box-sizing: border-box;
      border: solid #fff; border-width: 0 2px 2px 0; transform: translate(-50%, calc(-50% - 1.8px)) rotate(45deg); }
    .field > .muted { display: block; margin-top: 4px; }
    .label .muted { font-weight: 400; }
    p { margin: 0 0 12px; }
    .warning { display: flex; gap: 12px; margin-bottom: 16px; padding: 12px; border: 1px solid var(--yt-sys-color-baseline--icon-warning, #be8800); border-radius: 8px;
      background: var(--yt-sys-color-baseline--background-warning, #ffeacf); }
    .warning > svg { flex: none; width: 20px; height: 20px; fill: var(--yt-sys-color-baseline--icon-warning, #be8800); }
    .warning > div { flex: 1; min-width: 0; }
    .warning .label { margin-bottom: 2px; }
    .warning p { margin-bottom: 8px; }
    .warning .command { margin: 0; }
    .command { display: flex; align-items: center; gap: 8px; margin-bottom: 16px; padding: 4px 4px 4px 12px; border-radius: 8px; background: var(--fill); }
    .command code { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 12px/18px "Roboto Mono", Menlo, monospace; }
    a { color: var(--link); text-decoration: none; }
    footer { padding: 4px 24px 0; }
    footer:empty { padding-bottom: 8px; }
    footer p.muted { margin-bottom: 8px; text-align: center; }
    .back { margin-left: -12px; }
    .settings section { padding-bottom: 4px; margin-bottom: 16px; border-bottom: 1px solid var(--line); }
    h3 { margin: 0 0 12px; font-size: 16px; line-height: 22px; font-weight: 700; }
    .connected { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
    .connected svg { width: 20px; height: 20px; fill: var(--yt-sys-color-baseline--themed-green, #107516); }
    .connected .text { margin-left: auto; }
    details { margin-bottom: 12px; }
    summary { width: fit-content; margin-bottom: 8px; color: var(--muted); cursor: pointer; }
    .reset { display: block; margin: 0 auto; color: var(--muted); font-size: 12px; }
    .sponsor { display: flex; align-items: center; justify-content: center; gap: 6px; width: fit-content; margin: 0 auto 12px; padding: 4px 8px; border-radius: 6px; color: var(--muted); font-size: 12px; line-height: 18px; }
    .sponsor[hidden] { display: none; }
    .sponsor:hover { color: var(--text); }
    .sponsor svg { width: 14px; height: 14px; fill: #db61a2; }
    .actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-bottom: 8px; }
    .actions .muted { flex: 1; }
    .wide { display: flex; gap: 8px; margin-bottom: 8px; }
    .wide .pill { flex: 1; }
    .pill { height: 36px; padding: 0 16px; border-radius: 18px; background: var(--fill); font-weight: 500; white-space: nowrap; }
    .pill:hover { background: var(--fill-hover); }
    .pill.primary { background: var(--text); color: var(--text-inverse); }
    .pill.primary:hover { opacity: .85; }
    .bar { height: 4px; margin: 0 0 12px; border-radius: 2px; background: var(--fill-hover); overflow: hidden; }
    .bar div { height: 100%; border-radius: 2px; background: #f03; transition: width .4s; }
    .error { color: var(--error); }
    /* Looks like the service's button while that one loads, so switching options doesn't flicker. */
    .online { position: relative; height: 36px; margin-bottom: 8px; border-radius: 18px; background: var(--text); color: var(--text-inverse);
      font-weight: 500; line-height: 36px; text-align: center; overflow: hidden; }
    .online:hover { opacity: .85; }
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

  // YouTube's own warning colours. No close button: it goes away once the problem is fixed.
  const warning = (title, text, ...children) => el('div', { className: 'warning', role: 'note' }, icon('warning'),
    el('div', {}, el('div', { className: 'label' }, title), el('p', {}, text), children));

  const command = (text) => el('div', { className: 'command' }, el('code', { title: text }, text), copyButton(text));

  // ---------------------------------------------------------------------------
  // Dialog
  // ---------------------------------------------------------------------------

  let dialog = null;

  class DownloadDialog {
    constructor(video) {
      this.video = video;
      this.showSettings = false;
      this.helper = null; // null while checking, then { ok } or { problem }
      if (!cuts.has(video.id)) cuts.set(video.id, { on: false, from: '', until: '', gif: { from: '', until: '' } });
      this.readPreferences();

      const { host, root } = createHost();
      this.host = host;
      this.body = el('div');
      this.footer = el('footer');
      this.element = el('dialog', { 'aria-label': 'Download', tabIndex: -1, onclose: () => this.destroy() }, this.body, this.footer,
        this.sponsor = el('a', { className: 'sponsor', href: SPONSOR_URL, target: '_blank', rel: 'noopener' }, icon('heart'), 'Sponsor this project'));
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

    readPreferences() {
      const { video } = this;
      const start = (key, fallback) => setting.startWith?.[key] ?? GM_getValue(key, fallback);
      this.engine = setting.engine;
      this.type = start('type', 'video');
      this.audio = start('audio', 'mp3');
      this.withSubtitles = start('withSubtitles', false);
      const codes = video.subtitles.map((s) => s.code);
      const language = GM_getValue('subtitleLanguage', 'en');
      this.subtitles = codes.find((c) => c === language) || codes.find((c) => /^en\b/.test(c)) || codes[0] || '';
      this.subtitleFile = GM_getValue('subtitleFile', 'srt');
      this.gifWidth = GM_getValue('gifWidth', 480);
      this.skipping = start('skipSponsors', false);
      this.exactClip = GM_getValue('exactClip', true);
      this.segments = GM_getValue('skipSegments', ['sponsor']).filter((name) => SEGMENTS[name]);
      const dub = GM_getValue('audioLanguage', '');
      this.audioLanguage = video.audioTracks.some((t) => !t.original && t.code === dub) ? dub : '';
      const wanted = start('height', 1080);
      const heights = video.qualities.map((q) => q.height);
      this.height = heights.find((h) => h <= wanted) || heights[heights.length - 1];
    }

    destroy() {
      this.host.remove();
      if (dialog === this) dialog = null;
    }

    async checkHelper() {
      if (setting.tabs === 'online' || (this.engine !== 'local' && !this.showSettings)) return;
      const check = {};
      this.lastCheck = check;
      this.helper = null;
      this.updateHelperStatus();
      let result;
      if (!setting.token) result = { problem: 'setup' };
      else {
        try {
          const status = await callHelper('GET', '/status');
          result = status.missing.length ? { problem: 'missing', missing: status.missing }
            : { ok: true, version: status.version, features: status.features || [], outdated: isOlder(status.version, HELPER_VERSION) };
        } catch (err) {
          result = { problem: err.status === 401 ? 'token' : 'offline' };
        }
      }
      if (this.lastCheck !== check) return; // a newer check is on its way
      this.helper = result;
      if (this.showSettings) this.updateHelperStatus();
      else if (this.engine === 'local') this.render();
    }

    can(feature) {
      return this.engine === 'local' && Boolean(this.helper?.features?.includes(feature));
    }

    get canSaveSubtitles() {
      return this.can('subtitle-file') && this.video.subtitles.length > 0;
    }

    // Some kinds need the helper or a video with subtitles; elsewhere they count as video.
    get kind() {
      if (this.type === 'gif' && !this.can('gif')) return 'video';
      return this.type === 'subtitles' && !this.canSaveSubtitles ? 'video' : this.type;
    }

    // GIFs have their own times, so trying one doesn't change a longer cut.
    get times() {
      const cut = cuts.get(this.video.id);
      return this.kind === 'gif' ? cut.gif : cut;
    }

    get cutting() {
      return this.can('cut') && (this.kind === 'gif' || (this.kind !== 'subtitles' && cuts.get(this.video.id).on));
    }

    // Rough cuts would put subtitles out of step, and can't leave segments out of a clip.
    get exactNeeded() {
      return (this.withSubtitles && Boolean(this.subtitles)) || (this.cutting && this.skipping);
    }

    // { start, end } in seconds, null for the whole video, or a thrown message for the user.
    readCut() {
      if (!this.cutting) return null;
      const { from, until } = this.times;
      const { seconds } = this.video;
      let [start, end] = [parseTime(from), parseTime(until)];
      if (Number.isNaN(start) || Number.isNaN(end)) throw new Error('Write the cut times like 1:23 or 1:02:03.');
      if (seconds && start >= seconds) throw new Error(`The cut starts after the video ends (${formatTime(seconds)}).`);
      if (seconds && end >= seconds) end = null;
      if (!start) start = null;
      if (end !== null && end <= (start || 0)) throw new Error('The cut has to end after it starts.');
      if (this.kind === 'gif') {
        end ??= seconds || null;
        if (end === null || end - (start || 0) > GIF_MAX_SECONDS) throw new Error(`A GIF can be up to ${GIF_MAX_SECONDS} seconds long.`);
      }
      return start === null && end === null ? null : { start, end };
    }

    get choice() {
      if (this.kind === 'gif') return { gif: this.gifWidth };
      if (this.kind === 'subtitles') return { subtitleFile: this.subtitleFile, subtitles: this.subtitles };
      return {
        ...(this.kind === 'audio' ? { audio: this.audio } : { height: this.height, subtitles: this.withSubtitles ? this.subtitles : '' }),
        audioLanguage: this.can('audio-language') ? this.audioLanguage : '',
        skipSegments: this.skipping && this.can('sponsors') && (!this.cutting || this.can('cut-segments')) && (this.can('segments') ? this.segments : ['sponsor']),
        exactCuts: this.kind === 'video' && this.can('segments') ? this.exactNeeded || (this.cutting && this.exactClip) : null,
      };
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
          ...(this.showSettings ? [
            el('button', { className: 'icon back', type: 'button', title: 'Back', 'aria-label': 'Back', onclick: () => this.openSettings(false) }, icon('back')),
            el('h2', {}, 'Settings'),
          ] : [
            el('h2', {}, 'Download'),
            el('button', { className: 'icon', type: 'button', title: 'Settings', 'aria-label': 'Settings', onclick: () => this.openSettings(true) }, icon('settings')),
          ]),
          el('button', { className: 'icon', type: 'button', title: 'Close', 'aria-label': 'Close', onclick: () => this.element.close() }, icon('close'))),
        ...(this.showSettings ? [el('div', { className: 'body settings' }, this.settingsView())] : [
          el('div', { className: 'video' },
            el('div', { className: 'thumb' },
              el('img', { src: `https://i.ytimg.com/vi/${video.id}/mqdefault.jpg`, alt: '' }),
              video.seconds > 0 && el('span', {}, formatTime(video.seconds))),
            el('div', {}, el('div', { className: 'title' }, video.title || 'YouTube video'), el('div', { className: 'muted' }, video.channel))),
          setting.tabs === 'both' && el('div', { className: 'tabs', role: 'tablist' }, tab('local', 'On this computer'), tab('online', 'Online service')),
          el('div', { className: 'body' }, this.mainView()),
        ].filter(Boolean)));
      this.sponsor.hidden = this.showSettings;
      this.renderFooter();
    }

    openSettings(open) {
      this.showSettings = open;
      this.render();
      this.checkHelper();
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
      if (this.engine === 'local' && this.helper.outdated) {
        nodes.unshift(this.updateNotice());
      }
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
          chip('Video', this.kind === 'video', pick('type', 'video'), '', 'video'),
          chip('Audio', this.kind === 'audio', pick('type', 'audio'), '', 'audio'),
          this.can('gif') && chip('GIF', this.kind === 'gif', pick('type', 'gif'), '', 'gif'),
          this.canSaveSubtitles && chip('Subtitles', this.kind === 'subtitles', pick('type', 'subtitles'), '', 'subtitles')),
      ];
      if (this.kind === 'gif') {
        nodes.push(el('div', { className: 'label' }, 'Size'), el('div', { className: 'chips' }, Object.entries(GIF_WIDTHS).map(([name, width]) =>
          chip(name, width === this.gifWidth, pick('gifWidth', width), `${width}px`))),
        el('div', { className: 'label' }, 'Clip ', el('span', { className: 'muted' }, `up to ${GIF_MAX_SECONDS} seconds`)), ...this.cutEditor());
        return nodes;
      }
      if (this.kind === 'subtitles') {
        nodes.push(el('div', { className: 'label' }, 'Format'), el('div', { className: 'chips' },
          chip('SRT', this.subtitleFile === 'srt', pick('subtitleFile', 'srt'), 'with times, for video players'),
          chip('TXT', this.subtitleFile === 'txt', pick('subtitleFile', 'txt'), 'just the text')),
        el('div', { className: 'label' }, 'Language'), this.subtitleSelect());
        return nodes;
      }
      if (this.kind === 'audio') {
        // The helper makes MP3s at LAME's best variable quality, around 245 kbit/s.
        const mp3Size = this.engine === 'local' ? this.video.seconds * 245000 / 8 : 0;
        const m4aSize = this.engine === 'local' ? this.video.audioSize : 0;
        nodes.push(el('div', { className: 'label' }, 'Format'), el('div', { className: 'chips' },
          chip('MP3', this.audio === 'mp3', pick('audio', 'mp3'), mp3Size > 0 && this.sizeLabel(mp3Size, true)),
          chip('M4A', this.audio === 'm4a', pick('audio', 'm4a'), m4aSize > 0 && this.sizeLabel(m4aSize))), ...this.extraOptions());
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
          nodes.push(this.subtitleSelect());
        }
      }
      nodes.push(...this.extraOptions());
      return nodes;
    }

    // A labelled switch whose options only show while it's on.
    toggle(label, on, onchange, hint) {
      return el('label', { className: 'switch', 'data-name': label },
        el('div', {}, el('div', { className: 'label' }, label), hint && el('div', { className: 'muted' }, hint)),
        el('input', { type: 'checkbox', role: 'switch', checked: on, onchange: (e) => {
          const byKeyboard = e.target.matches(':focus-visible');
          onchange();
          // The view was rebuilt, so keep keyboard focus on the same switch.
          if (byKeyboard) this.body.querySelector(`.switch[data-name="${label}"] input`)?.focus();
        } }));
    }

    subtitleSelect() {
      return el('select', { className: 'field', 'aria-label': 'Subtitle language', onchange: (e) => {
        this.subtitles = e.target.value;
        GM_setValue('subtitleLanguage', this.subtitles);
      } }, this.video.subtitles.map((s) => el('option', { value: s.code, selected: s.code === this.subtitles }, s.name)));
    }

    exactToggle() {
      const needed = this.exactNeeded;
      const withSubtitles = this.withSubtitles && Boolean(this.subtitles);
      const reason = withSubtitles && this.skipping
        ? "Always on with Subtitles and Skip segments. A quick cut can't leave parts out or keep subtitles in sync."
        : withSubtitles ? "Always on with Subtitles. They wouldn't match the video after a quick cut."
          : "Always on with Skip segments. A quick cut can't leave parts out of the clip.";
      const node = this.toggle('Exact cuts', this.exactClip || needed, () => {
        this.exactClip = !this.exactClip;
        GM_setValue('exactClip', this.exactClip);
        this.render();
      }, needed ? `${reason} Takes longer.` : 'Takes longer. When off, it can start a few seconds early.');
      // A checkbox rather than a switch: it's a detail of the cut, not a feature of its own.
      node.classList.add('check');
      node.querySelector('input').removeAttribute('role');
      node.querySelector('input').disabled = needed;
      return node;
    }

    // What the helper can do beyond a plain download, for both video and audio.
    extraOptions() {
      if (this.engine !== 'local') return [];
      const nodes = [];
      if (this.can('audio-language') && this.video.audioTracks.length) {
        nodes.push(el('label', { className: 'field' }, el('div', { className: 'label' }, 'Audio language'),
          el('select', { onchange: (e) => {
            this.audioLanguage = e.target.value;
            GM_setValue('audioLanguage', this.audioLanguage);
          } }, this.video.audioTracks.map((t) => {
            const value = t.original ? '' : t.code;
            return el('option', { value, selected: value === this.audioLanguage }, t.name);
          }))));
      }
      if (this.can('cut')) {
        const cut = cuts.get(this.video.id);
        nodes.push(this.toggle('Cut', cut.on, () => {
          cut.on = !cut.on;
          this.cutError = '';
          this.render();
        }));
        if (cut.on) {
          nodes.push(...this.cutEditor());
          if (this.kind === 'video' && this.can('cut-segments')) nodes.push(this.exactToggle());
        }
      }
      if (this.can('sponsors') && (!this.cutting || this.can('cut-segments'))) {
        const setSkipping = (on) => {
          this.skipping = on;
          GM_setValue('skipSponsors', on);
          this.render();
        };
        const choosing = this.can('segments');
        nodes.push(this.toggle(choosing ? 'Skip segments' : 'Skip sponsors', this.skipping, () => setSkipping(!this.skipping)));
        if (choosing && this.skipping) {
          nodes.push(el('div', { className: 'chips small', role: 'group', 'aria-label': 'Segments to skip' }, Object.entries(SEGMENTS).map(([name, [title, hint]]) => {
            const on = this.segments.includes(name);
            return el('button', { className: 'chip', type: 'button', title: hint, 'data-segment': name, 'aria-pressed': String(on), onclick: (e) => {
              const left = on ? this.segments.filter((other) => other !== name) : [...this.segments, name];
              this.segments = left.length ? left : ['sponsor'];
              GM_setValue('skipSegments', this.segments);
              if (!left.length) return void setSkipping(false); // nothing left to skip
              this.render();
              if (!e.detail) this.body.querySelector(`[data-segment="${name}"]`)?.focus();
            } }, title);
          })));
        }
      }
      return nodes;
    }

    // The From and Until boxes, chapters and the timeline. They all edit the same two times.
    cutEditor() {
      const { video } = this;
      const { seconds } = video;
      const gif = this.kind === 'gif';
      const cut = this.times;
      const player = getPlayer(video.id);
      if (gif && !cut.from && !cut.until && seconds) {
        const now = Math.max(0, Math.min(player?.getCurrentTime?.() || 0, seconds - 5));
        cut.from = formatMoment(now);
        cut.until = formatMoment(Math.min(now + 5, seconds));
      }

      const inputs = {};
      const changed = (moved) => {
        for (const key of ['from', 'until']) if (inputs[key].value !== cut[key]) inputs[key].value = cut[key];
        timeline?.refresh(moved);
        if (chapterSelect) {
          chapterSelect.value = String(video.chapters.findIndex((c) => formatMoment(c.start) === (cut.from || '0:00')
            && formatMoment(c.end) === (cut.until || formatMoment(seconds))));
        }
        this.updateSizes();
        this.updateStartButton();
        this.clearCutError();
      };
      const field = (key, name, placeholder) => {
        inputs[key] = el('input', { type: 'text', value: cut[key], placeholder, autocomplete: 'off', 'aria-label': `Cut ${name.toLowerCase()}`,
          oninput: (e) => { cut[key] = e.target.value; changed(); } });
        return el('div', { className: 'time' }, el('span', { className: 'muted' }, name), inputs[key],
          player && el('button', { className: 'now', type: 'button', title: 'Use the time the player is at', onclick: () => {
            cut[key] = formatMoment(player.getCurrentTime());
            changed();
          } }, 'Now'));
      };
      const fields = el('div', { className: 'cut' }, field('from', 'From', '0:00'), field('until', 'Until', seconds ? formatTime(seconds) : 'end'));

      const chapterSelect = !gif && video.chapters.length > 0 && el('select', { className: 'field', 'aria-label': 'Chapter', onchange: (e) => {
        const chapter = video.chapters[e.target.value];
        if (!chapter) return;
        cut.from = formatMoment(chapter.start);
        cut.until = formatMoment(chapter.end);
        changed();
      } }, el('option', { value: '-1' }, 'Choose a chapter…'),
      video.chapters.map((c, i) => el('option', { value: String(i) }, `${formatTime(c.start)}  ${c.title}`)));

      const timeline = seconds > 1 && this.timeline(cut, gif, () => changed(true));
      changed();
      return [chapterSelect, timeline?.node, fields].filter(Boolean);
    }

    // A strip of preview frames with a handle at each end of the cut.
    timeline(cut, gif, onmove) {
      const { seconds, storyboard, chapters } = this.video;
      const step = seconds > 60 && !gif ? 1 : 0.1;
      const strip = el('div', { className: 'strip' });
      const marks = el('div', { className: 'marks' });
      const range = el('div', { className: 'range' });
      const before = el('div', { className: 'shade' });
      const after = el('div', { className: 'shade' });
      const image = el('div', { className: 'frame' });
      const time = el('div', { className: 'at' });
      const preview = el('div', { className: 'preview', hidden: true }, storyboard && image, time);
      const ends = [el('span'), el('span')];
      const bar = el('div', { className: 'timeline' }, strip, marks, before, after, range);
      let view = [0, seconds];
      let drawn = '';

      const read = () => {
        const start = parseTime(cut.from) || 0;
        const end = parseTime(cut.until) ?? seconds;
        return Number.isNaN(end) || end <= start || start >= seconds ? null : [start, Math.min(end, seconds)];
      };
      const place = (t) => Math.max(0, Math.min(100, ((t - view[0]) / (view[1] - view[0])) * 100));

      // A GIF is a sliver of a long video, so show only the two minutes around it.
      const chooseView = (times) => {
        const span = gif ? 120 : seconds;
        if (span >= seconds) return [0, seconds];
        if (times && times[0] >= view[0] && times[1] <= view[1] && view[1] - view[0] === span) return view;
        const middle = times ? (times[0] + Math.min(times[1], times[0] + span)) / 2 : 0;
        const start = Math.max(0, Math.min(middle - span / 2, seconds - span));
        return [start, start + span];
      };
      const drawStrip = () => {
        if (drawn === view.join()) return;
        drawn = view.join();
        ends[0].textContent = formatTime(view[0]);
        ends[1].textContent = formatTime(view[1]);
        marks.replaceChildren(...chapters.filter((c) => c.start > view[0] && c.start < view[1]).map((c) => {
          const mark = el('i');
          mark.style.left = `${place(c.start)}%`;
          return mark;
        }));
        if (!storyboard) return;
        const width = 45 * storyboard.ratio;
        const total = 432; // the dialog's inner width; anything past the edge is clipped
        strip.replaceChildren(...Array.from({ length: Math.ceil(total / width) }, (_, i) => {
          const cell = el('div');
          cell.style.width = `${width}px`;
          storyboard.draw(cell, view[0] + (((i + 0.5) * width) / total) * (view[1] - view[0]), seconds, width);
          return cell;
        }));
      };

      const handles = ['Start', 'End'].map((name, index) => el('div', {
        className: 'handle', role: 'slider', tabIndex: 0, 'aria-label': `${name} of the cut`, 'aria-valuemin': '0', 'aria-valuemax': String(seconds),
        onfocus: (e) => { if (e.target.matches(':focus-visible')) showPreview(index); },
        onblur: () => { preview.hidden = true; },
        onkeydown: (e) => {
          const times = read() || [0, seconds];
          const size = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
          const moves = { ArrowLeft: -size, ArrowDown: -size, ArrowRight: size, ArrowUp: size, Home: -seconds, End: seconds };
          if (!(e.key in moves)) return;
          e.preventDefault();
          bar.classList.remove('mouse');
          move(index, times[index] + moves[e.key]);
          showPreview(index);
        },
      }));
      bar.append(...handles, preview);

      const showPreview = (index) => {
        const times = read();
        if (!times) return;
        preview.hidden = false;
        time.textContent = formatMoment(times[index]);
        const width = storyboard ? Math.min(160, 90 * storyboard.ratio) : 48;
        if (storyboard) {
          image.style.width = `${width}px`;
          image.style.height = `${width / storyboard.ratio}px`;
          storyboard.draw(image, times[index], seconds, width);
        }
        const room = bar.clientWidth;
        preview.style.left = `${Math.max(0, Math.min(room - width, (place(times[index]) / 100) * room - width / 2))}px`;
      };

      const move = (index, to) => {
        const times = read() || [0, seconds];
        const gap = Math.min(1, seconds / 2);
        let value = Math.round(to / step) * step;
        value = index ? Math.max(times[0] + gap, Math.min(value, seconds)) : Math.max(0, Math.min(value, times[1] - gap));
        times[index] = value;
        // A GIF's other end follows once the clip would get too long.
        if (gif && times[1] - times[0] > GIF_MAX_SECONDS) times[1 - index] = index ? value - GIF_MAX_SECONDS : value + GIF_MAX_SECONDS;
        cut.from = times[0] > 0 ? formatMoment(times[0]) : '';
        cut.until = times[1] < seconds ? formatMoment(times[1]) : '';
        // Two empty boxes would mean "not chosen yet" for a GIF.
        if (gif && !cut.from && !cut.until) cut.until = formatMoment(seconds);
        onmove();
      };

      let dragged = null;
      const timeAt = (e) => {
        const box = bar.getBoundingClientRect();
        return view[0] + ((e.clientX - box.left) / box.width) * (view[1] - view[0]);
      };
      const drag = (e) => {
        move(dragged, timeAt(e));
        showPreview(dragged);
      };
      bar.addEventListener('pointerdown', (e) => {
        if (e.button) return;
        const times = read() || [0, seconds];
        const at = timeAt(e);
        const pressed = handles.indexOf(e.target);
        bar.classList.add('mouse');
        dragged = pressed >= 0 ? pressed : Math.abs(at - times[0]) <= Math.abs(at - times[1]) ? 0 : 1;
        bar.setPointerCapture(e.pointerId);
        handles[dragged].focus({ preventScroll: true });
        if (pressed < 0) drag(e);
        else showPreview(dragged);
        e.preventDefault();
      });
      bar.addEventListener('pointermove', (e) => { if (dragged !== null) drag(e); });
      for (const type of ['pointerup', 'pointercancel']) {
        bar.addEventListener(type, () => {
          dragged = null;
          preview.hidden = true;
        });
      }

      const refresh = (moved) => {
        const times = read();
        if (!moved) view = chooseView(times);
        drawStrip();
        bar.classList.toggle('invalid', !times);
        const [start, end] = times || [0, seconds];
        before.style.cssText = `left:0;width:${place(start)}%`;
        after.style.cssText = `left:${place(end)}%;right:0`;
        range.style.cssText = `left:${place(start)}%;right:${100 - place(end)}%`;
        [start, end].forEach((t, i) => {
          handles[i].style.left = `${place(t)}%`;
          handles[i].setAttribute('aria-valuenow', String(t));
          handles[i].setAttribute('aria-valuetext', formatMoment(t));
        });
      };
      return { node: el('div', { className: 'timeline-box' }, bar, el('div', { className: 'ends muted' }, ends)), refresh };
    }

    clearCutError() {
      if (!this.cutError) return;
      this.cutError = '';
      this.renderFooter();
    }

    // What's wrong with the helper, and the command that fixes it.
    problemView() {
      const { problem, missing } = this.helper;
      if (problem === 'setup') {
        return [
          el('p', {}, `Downloads run on your computer with yt-dlp. Set it up once: paste this into ${TERMINAL}, then paste the token it gives you below.`),
          command(INSTALL_COMMAND),
        ];
      }
      const [title, text] = {
        offline: ["The helper isn't running", `Run this in ${TERMINAL} to start it again:`],
        token: ["The token doesn't match the helper's", `Run this in ${TERMINAL} to copy the right one:`],
        missing: [`${(missing || []).join(' and ')} ${missing?.length > 1 ? 'are' : 'is'} missing`, `The helper is running, but needs this to download. Run this in ${TERMINAL} to install it:`],
      }[problem];
      return [warning(title, text, command(INSTALL_COMMAND))];
    }

    updateNotice() {
      return warning('Update available', `Update the helper to get the latest changes. Run this in ${TERMINAL}, then reopen this dialog:`, command(INSTALL_COMMAND));
    }

    setupView() {
      const { problem } = this.helper;
      return [
        ...this.problemView(),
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
      const { tabs } = setting;
      const section = (title, ...children) => el('section', {}, el('h3', {}, title), children);
      const sections = [section('General',
        el('label', { className: 'switch' },
          el('div', {}, el('div', { className: 'label' }, 'Show Download under the video'),
            el('div', { className: 'muted' }, 'Moves it out of the ... menu, next to Save.')),
          el('input', { type: 'checkbox', role: 'switch', checked: setting.rowButton,
            onchange: (e) => { GM_setValue('rowButton', e.target.checked); updateRowButton(); } })),
        el('label', { className: 'switch' },
          el('div', { className: 'label' }, 'Show Download on Shorts'),
          el('input', { type: 'checkbox', role: 'switch', checked: setting.shortsButton,
            onchange: (e) => { GM_setValue('shortsButton', e.target.checked); updateShortsButton(); } })),
        el('label', { className: 'field' }, el('div', { className: 'label' }, 'Download with'),
          el('select', { onchange: (e) => {
            GM_setValue('tabs', e.target.value);
            this.engine = setting.engine;
            this.cutError = '';
            this.openSettings(true);
          } }, [['both', 'This computer or the online service'], ['local', 'Only this computer'], ['online', 'Only the online service']]
            .map(([value, name]) => el('option', { value, selected: value === tabs }, name))))),
      section('New downloads', ...this.startFields())];

      this.statusBox = null;
      if (tabs !== 'online') {
        this.statusBox = el('div', { role: 'status' });
        this.updateHelperStatus();
        sections.push(section('This computer', this.statusBox,
          el('details', {}, el('summary', {}, 'Advanced'),
            el('label', { className: 'field' }, el('div', { className: 'label' }, 'Helper port'),
              el('input', { type: 'number', value: String(setting.port), autocomplete: 'off', onchange: (e) => {
                GM_setValue('helperPort', e.target.value.trim());
                this.checkHelper();
              } }),
              el('span', { className: 'muted' }, `Only change it if you changed it in the helper's config. Default: ${DEFAULT_PORT}.`)))));
      }
      if (tabs !== 'local') {
        sections.push(section('Online service',
          el('label', { className: 'field' }, el('div', { className: 'label' }, 'API key ', el('span', { className: 'muted' }, 'optional')),
            el('input', { type: 'password', value: setting.apiKey, autocomplete: 'off', onchange: (e) => { GM_setValue('onlineApiKey', e.target.value.trim()); } }),
            el('span', { className: 'muted' }, 'Downloads run in this dialog, without ads. Paid, from ',
              el('a', { href: 'https://video-download-api.com', target: '_blank', rel: 'noopener' }, 'video-download-api.com'), '.'))));
      }

      // Asks once more, in place, before putting everything back.
      const reset = el('button', { className: 'text reset', type: 'button', onclick: () => {
        if (!reset.dataset.sure) {
          reset.dataset.sure = 'yes';
          reset.textContent = 'Click again to reset. Your token and API key stay.';
          setTimeout(() => {
            delete reset.dataset.sure;
            reset.textContent = 'Reset to defaults';
          }, 4000);
          return;
        }
        for (const [key, value] of Object.entries(DEFAULTS)) GM_setValue(key, value);
        this.readPreferences();
        updateRowButton();
        updateShortsButton();
        this.openSettings(true);
      } }, 'Reset to defaults');
      return [...sections, reset];
    }

    // Whether the dialog opens with the last used choices or always with the same ones.
    startFields() {
      const { startWith } = setting;
      const save = (value) => {
        GM_setValue('startWith', value);
        this.readPreferences();
      };
      const choose = (label, options, value, onchange, hint) => el('label', { className: 'field' }, el('div', { className: 'label' }, label),
        el('select', { onchange: (e) => onchange(options[e.target.selectedIndex][0]) },
          options.map(([key, name]) => el('option', { value: String(key), selected: key === value }, name))),
        hint && el('span', { className: 'muted' }, hint));
      const field = (label, key, options, hint) => choose(label, options, startWith[key], (value) => save({ ...setting.startWith, [key]: value }), hint);
      const toggle = (label, key) => el('label', { className: 'switch' }, el('div', { className: 'label' }, label),
        el('input', { type: 'checkbox', role: 'switch', checked: startWith[key], onchange: (e) => save({ ...setting.startWith, [key]: e.target.checked }) }));
      const mode = choose('Start with', [['last', 'What I used last'], ['fixed', 'My defaults']], startWith ? 'fixed' : 'last', (value) => {
        // The defaults begin as what's in use now, so turning them on changes nothing by itself.
        save(value === 'last' ? null : {
          type: GM_getValue('type', 'video'), height: GM_getValue('height', 1080), audio: GM_getValue('audio', 'mp3'),
          withSubtitles: GM_getValue('withSubtitles', false), skipSponsors: GM_getValue('skipSponsors', false),
        });
        this.openSettings(true);
      }, startWith && 'Languages, GIF size and other details stay as you last set them.');
      if (!startWith) return [mode];
      return [mode,
        field('Type', 'type', [['video', 'Video'], ['audio', 'Audio'], ['gif', 'GIF'], ['subtitles', 'Subtitles']]),
        field('Video quality', 'height', HEIGHTS.map((h) => [h, `${h}p`]), 'Or the next one down that the video has.'),
        field('Audio format', 'audio', [['mp3', 'MP3'], ['m4a', 'M4A']]),
        toggle('Subtitles in the video', 'withSubtitles'), toggle('Skip segments', 'skipSponsors')];
    }

    // The helper's state in the settings, updated on its own so the other fields keep their focus.
    updateHelperStatus() {
      const box = this.statusBox;
      if (!box || !this.showSettings) return;
      const { helper } = this;
      if (!helper) {
        box.replaceChildren(el('p', { className: 'muted' }, 'Connecting to the helper…'));
        return;
      }
      if (helper.problem) {
        box.replaceChildren(...this.problemView(), ...(helper.problem === 'missing' ? [] : [this.tokenField()]));
        return;
      }
      const change = el('button', { className: 'text', type: 'button', onclick: () => {
        const field = this.tokenField();
        change.replaceWith();
        box.append(field);
        field.querySelector('input').focus();
      } }, 'Change token');
      box.replaceChildren(...(helper.outdated ? [this.updateNotice()] : []),
        el('div', { className: 'connected' }, icon('connected'), el('span', {}, 'Connected'), el('span', { className: 'muted' }, `Helper ${helper.version}`), change));
    }

    onlineEmbed() {
      const { audio, height } = this.choice;
      const format = audio || (height === 2160 ? '4k' : ONLINE_FORMATS[height]);
      const styles = getComputedStyle(this.footer);
      const color = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
      const query = new URLSearchParams({ url: `https://www.youtube.com/watch?v=${this.video.id}`, f: format,
        css: `data:text/css,${encodeURIComponent(onlineButtonCss(color('--text', '#0f0f0f'), color('--text-inverse', '#fff')))}` });
      return [
        el('div', { className: 'online' },
          el('span', { 'aria-hidden': 'true' }, `Download ${this.formatName}`),
          el('iframe', { src: `${ONLINE_HOST}/api/button/?${query}`, title: 'Online download service', referrerPolicy: 'no-referrer',
            onload: (e) => e.target.classList.add('loaded') })),
        el('div', { className: 'muted' },
          'savenow.to opens an ad tab when you click. Its button shows the progress; click it again at the end to save.',
          ...(setting.tabs === 'both' ? [' For no ads or new tabs, ',
            el('button', { className: 'text', type: 'button', onclick: () => this.setEngine('local') },
              setting.token ? 'download on this computer' : 'set up downloads on this computer'), '.'] : []))];
    }

    // "MP4 1080p", "MP3" or "GIF 480px"
    get formatName() {
      if (this.kind === 'gif') return `GIF ${this.gifWidth}px`;
      if (this.kind === 'subtitles') return this.subtitleFile.toUpperCase();
      if (this.kind === 'audio') return this.audio.toUpperCase();
      return `MP4 ${this.height === 2160 ? '4K' : `${this.height}p`}`;
    }

    // Also says how long the clip is, and follows the times while you change them.
    updateStartButton() {
      if (!this.startButton) return;
      let length = '';
      try {
        const cut = this.readCut();
        const end = cut?.end ?? this.video.seconds;
        if (cut && end) length = ` · ${formatMoment(end - (cut.start || 0))}`;
      } catch { /* not valid yet */ }
      this.startButton.textContent = `${this.startButton.dataset.verb} ${this.formatName}${length}`;
    }

    renderFooter() {
      this.startButton = null;
      const button = (label, onclick, primary) => el('button', { className: primary ? 'pill primary' : 'pill', type: 'button', onclick }, label);
      const wide = (...buttons) => el('div', { className: 'wide' }, buttons);
      const actions = (text, ...buttons) => el('div', { className: 'actions' }, el('div', { className: 'muted' }, text), buttons);
      if (this.showSettings) {
        this.footer.replaceChildren();
        return;
      }

      const job = jobs.get(this.video.id);
      const again = () => { jobs.delete(this.video.id); this.renderFooter(); };
      if (job && ['starting', 'downloading', 'cutting', 'converting', 'processing'].includes(job.state)) {
        const speed = job.speed ? ` · ${(job.speed / 1e6).toFixed(1)} MB/s` : '';
        const left = job.eta ? ` · ${formatTime(job.eta)} left` : '';
        const text = job.state === 'starting' ? `${job.step || 'Starting'}…`
          : job.state === 'processing' ? 'Finishing the file…' : `${{ cutting: 'Cutting · ', converting: 'Making the GIF · ' }[job.state] || ''}${Math.floor(job.percent)}%${speed}${left}`;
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
        this.footer.replaceChildren(el('p', { className: 'muted', role: 'status' },
          isLocal ? `Saved to ${job.folder}` : "Saving with your browser's downloads."),
        wide(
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
      const start = button('', () => {
        try {
          const cut = this.readCut();
          startJob(this.video, { ...this.choice, cut }, this.engine);
        } catch (err) {
          this.cutError = err.message;
          this.renderFooter();
        }
      }, true);
      start.dataset.verb = job?.state === 'error' ? 'Try again:' : 'Download';
      this.startButton = start;
      this.updateStartButton();
      const error = (this.engine === 'local' && this.cutError) || (job?.state === 'error' && job.error);
      this.footer.replaceChildren(
        ...(error ? [el('p', { className: 'error', role: 'alert' }, error)] : []),
        wide(start),
        ...(this.engine === 'online' ? [el('div', { className: 'muted' }, 'savenow.to sees the video you pick.')] : []));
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
    .${SHORTS_BUTTON_CLASS} { flex: none; }
    #${ROW_BUTTON_ID} svg, .${SHORTS_BUTTON_CLASS} svg { display: block; width: 24px; height: 24px; fill: currentColor; pointer-events: none; }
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

  // ---------------------------------------------------------------------------
  // Download button on Shorts, in the column with Like and Share
  // ---------------------------------------------------------------------------

  function buildShortsButton(reference) {
    const nativeButton = reference.querySelector('button');
    const nativeLabel = nativeButton.nextElementSibling;
    const button = el('button', {
      className: nativeButton.className, type: 'button', 'aria-label': 'Download',
      onclick: (e) => { if (e.detail) button.blur(); openDialog(getPageVideoId()); },
    }, el('div', { className: 'ytSpecButtonShapeNextIcon', 'aria-hidden': 'true' }, icon('download')));
    addTooltip(button);
    return el('div', { className: `${reference.className} ${SHORTS_BUTTON_CLASS}` },
      el('label', { className: nativeButton.parentElement.className }, button,
        el('div', { className: nativeLabel?.className || '' },
          el('span', { className: nativeLabel?.firstElementChild?.className || '' }, 'Download'))));
  }

  function updateShortsButton() {
    const show = setting.shortsButton && location.pathname.startsWith('/shorts/');
    if (!show) {
      for (const old of document.querySelectorAll(`.${SHORTS_BUTTON_CLASS}`)) old.remove();
      return;
    }
    for (const column of document.querySelectorAll('reel-action-bar-view-model')) {
      if (!column.getClientRects().length) continue;
      // YouTube's order is Like, Dislike, Comments, Save, Share, Remix. Save is a toggle and the ones
      // after Dislike are plain buttons, so Share is found by its place (its label depends on the language).
      const save = column.querySelector(':scope > toggle-button-view-model');
      const share = save ? column.querySelector(':scope > toggle-button-view-model ~ button-view-model')
        : column.querySelectorAll(':scope > button-view-model')[1];
      if (!share?.querySelector('label > button')) continue;
      const wrapper = column.querySelector(`.${SHORTS_BUTTON_CLASS}`) || buildShortsButton(share);
      if (share.previousElementSibling !== wrapper) share.before(wrapper);
      // In a very short window one more button would push Like out of view.
      wrapper.style.display = '';
      if (column.getBoundingClientRect().height > column.parentElement.clientHeight) wrapper.style.display = 'none';
    }
  }

  // YouTube swaps videos without reloading and fills the page in stages; a light poll covers both.
  setInterval(() => { updateRowButton(); updateShortsButton(); }, 1000);
  updateRowButton();
  updateShortsButton();

  // For videos where YouTube shows no Download button.
  GM_registerMenuCommand('Download this video', () => {
    const videoId = getPageVideoId();
    if (videoId) openDialog(videoId);
    else toast('Open a video first.');
  });
})();
