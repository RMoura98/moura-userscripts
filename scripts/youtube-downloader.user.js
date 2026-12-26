// ==UserScript==
// @name         YouTube Downloader – download videos from YouTube's own Download button
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-26.2
// @description  Makes YouTube's Download button open a dialog for video, audio, clips, GIFs and subtitles, with SponsorBlock skipping. Downloads with yt-dlp through a small free helper you install on your computer, or with an online service that shows ads.
// @antifeature  ads The optional online service (savenow.to) opens ad tabs when you use its free button. Downloads on your computer have no ads.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @noframes
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/dom.js#sha256=CbkWQmvNSp3Dg/5//xp0xRbqwYgx1Qj7xrcoi05dO5s=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/e0824ee824cf68bad5e71205556472c418c4b627/lib/format.js#sha256=L9x7+0V60x6xAwVHWRW131H82zmJwAe1ZuyQDVpP6Y0=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/net.js#sha256=o0xEUh3ciHBwCvaUD7vCBkWX4z65Cbqw4/ct2+VKU/g=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/youtube-tooltip.js#sha256=YZjI6MwDxzPu0bn+gZbQsfC8Pq3gWj8ATiZp+6oRDxQ=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/youtube-row-button.js#sha256=IDfKdUWGn+3DQnZHjROKiidCitvZxfQXObZshNQGkDo=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/2d2e8e1e4943055bdfdb523fb35d164ca6afcee2/lib/download-helper.js#sha256=2bAzj8Jp+dyHxbFEqnfQE+As0nbOU726hcA5j+2C+Io=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/2d2e8e1e4943055bdfdb523fb35d164ca6afcee2/lib/download-dialog.js#sha256=SGmZYGm26KpKrYo6ImCMGXdgJ/yd1+W1q/HZovc/FVw=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/cut-editor.js#sha256=199uaaXxNErTocxDvvpiWes8C3GVFj2EKjc7QHcZSKk=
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

  const { el, svgIcon } = MouraDom;
  const { formatTime, formatMoment, formatSize } = MouraFormat;
  const { request } = MouraNet;
  const { addTooltip } = MouraYouTubeTooltip;
  const { findRow, buildRowButton } = MouraYouTubeRow;
  const { TERMINAL, DEFAULT_PORT, createHelper } = MouraHelper;
  const { RUNNING, createUi, chip, tokenField, drawProgress, setSkeleton, sponsorLink } = MouraDialog;
  const { GIF_MAX_SECONDS, readCut, cutEditor } = MouraCut;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const ONLINE_HOST = 'https://p.savenow.to';
  const HEIGHTS = [2160, 1440, 1080, 720, 480, 360, 240, 144];
  const HELPER_VERSION = '2026-12-25.3'; // the oldest helper with everything this script uses: VERSION in server.py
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
  const ICONS = {
    ...MouraDialog.ICONS,
    back: 'M20 11H7.4l4.3-4.3a1 1 0 1 0-1.4-1.4l-6 6a1 1 0 0 0 0 1.4l6 6a1 1 0 0 0 1.4-1.4L7.4 13H20a1 1 0 1 0 0-2Z',
    connected: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.7 7.7-5.5 5.5a1 1 0 0 1-1.4 0l-2.5-2.5a1 1 0 1 1 1.4-1.4l1.8 1.8 4.8-4.8a1 1 0 0 1 1.4 1.4Z',
    subtitles: 'M4.5 4A2.5 2.5 0 0 0 2 6.5v11A2.5 2.5 0 0 0 4.5 20h15a2.5 2.5 0 0 0 2.5-2.5v-11A2.5 2.5 0 0 0 19.5 4h-15ZM6 11h4v1.6H6V11Zm5.5 0H18v1.6h-6.5V11ZM6 14.5h6.5v1.6H6v-1.6Zm8 0h4v1.6h-4v-1.6Z',
    settings: 'M4 6h9.2a3 3 0 0 1 5.6 0H20a1 1 0 1 1 0 2h-1.2a3 3 0 0 1-5.6 0H4a1 1 0 0 1 0-2Zm12 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2ZM4 16h1.2a3 3 0 0 1 5.6 0H20a1 1 0 1 1 0 2h-9.2a3 3 0 0 1-5.6 0H4a1 1 0 1 1 0-2Zm4 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z',
    download: 'M12 2a1 1 0 00-1 1v11.586l-4.293-4.293a1 1 0 10-1.414 1.414L12 18.414l6.707-6.707a1 1 0 10-1.414-1.414L13 14.586V3a1 1 0 00-1-1Zm7 18H5a1 1 0 000 2h14a1 1 0 000-2Z',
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

  const localHelper = createHelper('YouTube Downloader', setting, HELPER_VERSION);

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
  // Downloads: they keep going when the dialog is closed or the video changes
  // ---------------------------------------------------------------------------

  const jobs = new Map(); // video id -> its latest download
  const cuts = new Map(); // video id -> { on, from, until, gif: { from, until } } as typed, kept while you go and find the moment

  function updateJob(job, changes) {
    Object.assign(job, changes);
    if (dialog?.video.id === job.video.id) return dialog.renderFooter();
    if (job.state === 'done' && !job.browser) toast(job.engine === 'local' ? `Downloaded “${job.video.title}”` : `Saving “${job.video.title}”`);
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
    await localHelper.run(job, {
      videoId: video.id,
      ...(choice.cut && { ...choice.cut, duration: video.seconds || null }),
      ...(choice.gif ? { gif: choice.gif }
        : choice.subtitleFile ? { subtitleFile: choice.subtitleFile, subtitles: choice.subtitles }
        : choice.audio ? { audio: choice.audio } : { height: choice.height, subtitles: choice.subtitles || null }),
      ...(choice.exactCuts != null && { exactCuts: choice.exactCuts }),
      ...(choice.audioLanguage && { audioLanguage: choice.audioLanguage }),
      // skipSponsors is for older helpers
      ...(choice.skipSegments && { skipSegments: choice.skipSegments, skipSponsors: true }),
    }, (changes) => updateJob(job, changes));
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
    if (job.helperId) localHelper.call('DELETE', `/jobs/${job.helperId}`).catch(() => {});
  }

  // ---------------------------------------------------------------------------
  // Look of the dialog
  // ---------------------------------------------------------------------------

  const icon = (name) => svgIcon(ICONS[name]);

  // YouTube's own colours, so the dialog follows its light and dark themes.
  const { createHost, toast, command, problemView, updateNotice } = createUi(`${MouraCut.css}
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
      --warning: var(--yt-sys-color-baseline--icon-warning, #be8800);
      --warning-fill: var(--yt-sys-color-baseline--background-warning, #ffeacf);
      --good: var(--yt-sys-color-baseline--themed-green, #107516);
      --primary: var(--text);
      --primary-text: var(--text-inverse);
      --progress: #f03;
      --font: Roboto, Arial, sans-serif;
    }
    /* Looks like the service's button while that one loads, so switching options doesn't flicker. */
    .online { position: relative; height: 36px; margin-bottom: 8px; border-radius: 18px; background: var(--text); color: var(--text-inverse);
      font-weight: 500; line-height: 36px; text-align: center; overflow: hidden; }
    .online:hover { opacity: .85; }
    .online iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; opacity: 0; pointer-events: none; transition: opacity .15s; }
    .online iframe.loaded { opacity: 1; pointer-events: auto; }
  `);

  // ---------------------------------------------------------------------------
  // Dialog
  // ---------------------------------------------------------------------------

  let dialog = null;

  class DownloadDialog {
    constructor(video) {
      this.video = video;
      this.showSettings = false;
      const { state, known } = localHelper.expect();
      this.helper = state; // { ok } or { problem }: the expected one until the helper answers
      this.loading = !known; // shows a skeleton of that view
      if (!cuts.has(video.id)) cuts.set(video.id, { on: false, from: '', until: '', gif: { from: '', until: '' } });
      this.readPreferences();

      const { host, root } = createHost();
      this.host = host;
      this.body = el('div');
      this.footer = el('footer');
      this.element = el('dialog', { 'aria-label': 'Download', tabIndex: -1, onclose: () => this.destroy() }, this.body, this.footer,
        this.sponsor = sponsorLink());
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
      this.stopWatching?.();
      this.host.remove();
      if (dialog === this) dialog = null;
    }

    async checkHelper() {
      if (setting.tabs === 'online' || (this.engine !== 'local' && !this.showSettings)) return;
      const check = {};
      this.lastCheck = check;
      const result = await localHelper.check();
      if (this.lastCheck !== check) return; // a newer check is on its way
      this.stopWatching?.();
      if (!result.ok || result.outdated) this.stopWatching = localHelper.whenChanged(result, () => this.checkHelper());
      const same = !this.loading && JSON.stringify(result) === JSON.stringify(this.helper);
      this.helper = result;
      this.loading = false;
      if (same) return; // drawing it again would take the focus from a field
      if (this.showSettings) this.updateHelperStatus();
      else if (this.engine === 'local') this.render();
    }

    // After a change the user made, so it shows that something is happening.
    recheckHelper() {
      this.loading = true;
      if (this.showSettings) this.updateHelperStatus();
      else this.render();
      this.checkHelper();
    }

    can(feature) {
      return this.engine === 'local' && Boolean(this.helper.features?.includes(feature));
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
      return readCut(this.times, this.video.seconds, this.kind === 'gif');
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
      const main = !this.showSettings && el('div', { className: 'body' }, this.mainView());
      if (main) setSkeleton(main, this.waiting);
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
          main,
        ].filter(Boolean)));
      this.sponsor.hidden = this.showSettings;
      this.renderFooter();
    }

    openSettings(open) {
      this.showSettings = open;
      this.render();
      this.checkHelper();
    }

    get waiting() {
      return this.loading && this.engine === 'local' && !this.showSettings && !this.video.live;
    }

    mainView() {
      if (this.video.live) return el('p', {}, "This video is live. You can download it once the stream has ended.");
      if (this.engine === 'local' && this.helper.problem) return this.setupView();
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
        nodes.unshift(updateNotice());
      }
      this.updateSizes();
      return nodes;
    }

    optionNodes() {
      const pick = (key, value) => () => {
        this[key] = value;
        GM_setValue(key, value);
        this.render();
      };
      const nodes = [
        el('div', { className: 'chips' },
          chip('Video', this.kind === 'video', pick('type', 'video'), '', ICONS.video),
          chip('Audio', this.kind === 'audio', pick('type', 'audio'), '', ICONS.audio),
          this.can('gif') && chip('GIF', this.kind === 'gif', pick('type', 'gif'), '', ICONS.gif),
          this.canSaveSubtitles && chip('Subtitles', this.kind === 'subtitles', pick('type', 'subtitles'), '', ICONS.subtitles)),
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

    cutEditor() {
      const player = getPlayer(this.video.id);
      return cutEditor({
        video: this.video,
        cut: this.times,
        gif: this.kind === 'gif',
        now: player && (() => player.getCurrentTime?.() || 0),
        onchange: () => {
          this.updateSizes();
          this.updateStartButton();
          this.clearCutError();
        },
      });
    }

    clearCutError() {
      if (!this.cutError) return;
      this.cutError = '';
      this.renderFooter();
    }

    tokenField() {
      return tokenField(setting, () => this.recheckHelper());
    }

    problemView() {
      return problemView(this.helper, {
        first: 'Downloads run on your computer with yt-dlp, through a small free helper.',
        connect: localHelper.connect, done: () => this.recheckHelper(), setting,
      });
    }

    setupView() {
      return [
        ...this.problemView(),
        el('p', { className: 'muted' }, `Or, if you have yt-dlp, download just this video from ${TERMINAL}:`), command(this.manualCommand()),
      ].filter(Boolean);
    }

    manualCommand() {
      const url = `'https://www.youtube.com/watch?v=${this.video.id}'`;
      return this.type === 'audio'
        ? `yt-dlp -x --audio-format ${this.audio} ${url}`
        : `yt-dlp -S res:${this.height} --merge-output-format mp4 ${url}`;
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
                this.recheckHelper();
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
      if (this.loading) {
        box.replaceChildren(el('p', { className: 'muted' }, 'Connecting to the helper…'));
        return;
      }
      if (helper.problem) {
        box.replaceChildren(...this.problemView());
        return;
      }
      const change = el('button', { className: 'text', type: 'button', onclick: () => {
        const field = this.tokenField();
        change.replaceWith();
        box.append(field);
        field.querySelector('input').focus();
      } }, 'Change token');
      box.replaceChildren(...(helper.outdated ? [updateNotice()] : []),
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
      const job = jobs.get(this.video.id);
      setSkeleton(this.footer, this.waiting && !job);
      if (this.showSettings) {
        this.footer.replaceChildren();
        return;
      }

      const again = () => { jobs.delete(this.video.id); this.renderFooter(); };
      if (job && RUNNING.includes(job.state)) {
        this.progress = drawProgress(this.footer, this.progress, job, button('Cancel', () => cancelJob(job)));
        return;
      }
      if (job?.state === 'done') {
        const isLocal = job.engine === 'local';
        this.footer.replaceChildren(el('p', { className: 'muted', role: 'status' },
          job.browser ? "Saved with your browser's downloads." : isLocal ? `Saved to ${job.folder}` : "Saving with your browser's downloads."),
        wide(
          button('Download again', again),
          job.browser ? null : isLocal
            ? button('Show file', () => localHelper.call('POST', `/jobs/${job.helperId}/reveal`).catch((err) => {
              updateJob(job, { state: 'error', error: err.status ? err.message : 'Lost contact with the helper on your computer.' });
            }), true)
            : button('Save again', () => saveInBrowser(job.url), true)));
        return;
      }
      if (this.video.live || (this.engine === 'local' && !this.helper.ok)) {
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
    .${SHORTS_BUTTON_CLASS} { flex: none; }
    #${ROW_BUTTON_ID} svg { fill: currentColor; }
    .${SHORTS_BUTTON_CLASS} svg { display: block; width: 24px; height: 24px; fill: currentColor; pointer-events: none; }
  ` }));

  // YouTube reuses one popup for every "..." menu, so remember which one was opened last.
  window.addEventListener('click', (event) => {
    if (event.target.closest?.('ytd-popup-container')) return;
    document.documentElement.classList.toggle('moura-video-menu', Boolean(event.target.closest?.('ytd-watch-metadata')));
  }, true);

  // ---------------------------------------------------------------------------
  // Optional Download button in the row under the video
  // ---------------------------------------------------------------------------

  function updateRowButton() {
    let wrapper = document.getElementById(ROW_BUTTON_ID);
    const { list, reference } = findRow();
    const show = setting.rowButton && location.pathname === '/watch' && Boolean(wrapper || reference);
    // YouTube's own entry only goes away once ours is really there.
    document.documentElement.classList.toggle('moura-download-in-row', show);
    if (!show) return void wrapper?.remove();
    wrapper ||= buildRowButton({
      id: ROW_BUTTON_ID, label: 'Download', icon: icon('download'), reference,
      // Opened with the mouse, focus shouldn't come back to the button as a blue ring.
      onclick: (e) => { if (e.detail) e.currentTarget.blur(); openDialog(getPageVideoId()); },
    });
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
