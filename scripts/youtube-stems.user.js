// ==UserScript==
// @name         YouTube Stems – split a song into vocals, drums, bass and music
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2027-01-01.4
// @description  Adds a mixer under YouTube videos with a volume slider and waveform for the vocals, drums, bass and music, plus key and BPM. Splits songs on your own computer through a small free helper, or uses stems you already have, and remembers them per video.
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
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-stems.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/youtube-stems.user.js
// ==/UserScript==

(function () {
  'use strict';

  const { el, svgIcon } = MouraDom;
  const { formatMoment, formatTime } = MouraFormat;
  const { request } = MouraNet;
  const { addTooltip } = MouraYouTubeTooltip;
  const { findRow, buildRowButton } = MouraYouTubeRow;
  const { DEFAULT_PORT, createHelper } = MouraHelper;
  const { createUi, drawProgress, setSkeleton, sponsorLink } = MouraDialog;

  const HELPER_VERSION = '2027-01-01'; // the oldest helper with everything this script uses: VERSION in server.py
  const BUTTON_ID = 'moura-stems-btn';
  const PART_BYTES = 1 << 20; // of the saved file, per request
  const MAX_SECONDS = 1200; // STEMS_MAX_SECONDS in server.py
  const VOCAL_REMOVER = 'https://vocalremover.org/splitter-ai';
  // In the order they're shown. words: how other tools name their files.
  const STEMS = {
    music: { name: 'Music', color: '#2ba67a', words: /music|other|instrument|accompan|karaoke|no.?vocals/i },
    vocals: { name: 'Vocals', color: '#7d6bf2', words: /vocal|voice|acapella/i },
    bass: { name: 'Bass', color: '#b58100', words: /bass/i },
    drums: { name: 'Drums', color: '#e0476a', words: /drum/i },
  };
  const ICONS = {
    stems: 'M3 5a1 1 0 0 1 1-1h8.2a3 3 0 0 1 5.6 0H20a1 1 0 1 1 0 2h-2.2a3 3 0 0 1-5.6 0H4a1 1 0 0 1-1-1Zm0 7a1 1 0 0 1 1-1h2.2a3 3 0 0 1 5.6 0H20a1 1 0 1 1 0 2h-8.2a3 3 0 0 1-5.6 0H4a1 1 0 0 1-1-1Zm0 7a1 1 0 0 1 1-1h8.2a3 3 0 0 1 5.6 0H20a1 1 0 1 1 0 2h-2.2a3 3 0 0 1-5.6 0H4a1 1 0 0 1-1-1Z',
    download: 'M12 2a1 1 0 0 0-1 1v11.586l-4.293-4.293a1 1 0 1 0-1.414 1.414L12 18.414l6.707-6.707a1 1 0 1 0-1.414-1.414L13 14.586V3a1 1 0 0 0-1-1Zm7 18H5a1 1 0 0 0 0 2h14a1 1 0 0 0 0-2Z',
    close: MouraDialog.ICONS.close,
  };
  const icon = (name) => svgIcon(ICONS[name]);

  const setting = {
    get token() { return String(GM_getValue('helperToken', '')).trim(); },
    get port() { return Number(GM_getValue('helperPort', DEFAULT_PORT)) || DEFAULT_PORT; },
  };
  const helper = createHelper('YouTube Stems', setting, HELPER_VERSION);

  /** The helper's state, where one that can't split songs yet counts as old, even before connecting. */
  async function helperState() {
    const state = await helper.check();
    const old = { problem: 'setup', found: 'old' };
    if (state.ok) return state.features.includes('stems') ? state : old;
    if (state.found !== 'ready') return state;
    const { data } = await request('GET', `http://127.0.0.1:${setting.port}/hello`, { headers: { 'X-Moura-Helper': '1' }, timeout: 3000 }).catch(() => ({ data: {} }));
    return data.version < HELPER_VERSION ? old : state;
  }

  // What's remembered per video: { open, mix: { stem: { volume, mute, solo } }, analysis }.
  const memory = {
    get: (id) => GM_getValue(`video:${id}`, null) || {},
    set: (id, changes) => GM_setValue(`video:${id}`, { ...memory.get(id), ...changes }),
    forget: (id) => GM_deleteValue(`video:${id}`),
  };

  const getVideoId = () => (location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null);
  const getPlayer = () => document.getElementById('movie_player');
  const adShowing = () => Boolean(getPlayer()?.matches('.ad-showing, .ad-interrupting'));
  const getTitle = () => unsafeWindow.document.getElementById('movie_player')?.getPlayerResponse?.()?.videoDetails?.title
    || document.title.replace(/^\(\d+\) /, '').replace(/ - YouTube$/, '');

  // YouTube's categories besides Music. Only these count, so a name that's new or translated says nothing.
  const OTHER_CATEGORIES = ['Autos & Vehicles', 'Comedy', 'Education', 'Entertainment', 'Film & Animation', 'Gaming', 'Howto & Style',
    'News & Politics', 'Nonprofits & Activism', 'People & Blogs', 'Pets & Animals', 'Science & Technology', 'Sports', 'Travel & Events'];

  /** Whether nothing on the page says that this video is music. False too when the page can't tell. */
  function seemsNotMusic(videoId) {
    try {
      const player = unsafeWindow.document.getElementById('movie_player');
      const response = player?.getPlayerResponse?.();
      const page = player?.getWatchNextResponse?.() || unsafeWindow.document.querySelector('ytd-watch-flexy')?.data;
      // While YouTube switches videos, these can still be about the one before.
      if (response?.videoDetails?.videoId !== videoId || page?.currentVideoEndpoint?.watchEndpoint?.videoId !== videoId) return false;
      if (!OTHER_CATEGORIES.includes(response.microformat?.playerMicroformatRenderer?.category)) return false;
      if (/ - Topic$/.test(response.videoDetails.author || '')) return false;
      const parts = page.contents?.twoColumnWatchNextResults?.results?.results?.contents;
      const owner = parts?.find((part) => part.videoSecondaryInfoRenderer)?.videoSecondaryInfoRenderer.owner;
      if (!owner || !page.engagementPanels) return false;
      // The artist's music note next to the channel, and the song cards in the description.
      return !/VERIFIED_ARTIST|OFFICIAL_ARTIST_BADGE|AUDIO_BADGE/.test(JSON.stringify(owner))
        && !/videoAttributeViewModel|videoDescriptionMusicSectionRenderer/.test(JSON.stringify(page.engagementPanels));
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Key, tempo and waveforms, worked out from the stems themselves
  // ---------------------------------------------------------------------------

  const RATE = 8000; // plenty for all three, and keeps a long song small in memory
  const PEAKS = 1200;

  /** In-place FFT of a power-of-two length. */
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size / 2;
      for (let k = 0; k < half; k++) {
        const wr = Math.cos((-2 * Math.PI * k) / size);
        const wi = Math.sin((-2 * Math.PI * k) / size);
        for (let i = k; i < n; i += size) {
          const j = i + half;
          const tr = re[j] * wr - im[j] * wi;
          const ti = re[j] * wi + im[j] * wr;
          re[j] = re[i] - tr; im[j] = im[i] - ti;
          re[i] += tr; im[i] += ti;
        }
      }
    }
  }

  /** The key whose usual mix of notes is closest to the song's (Krumhansl and Kessler's profiles). */
  function findKey(samples) {
    const size = 4096;
    const notes = new Float64Array(12);
    for (let start = 0; start + size <= samples.length; start += size) {
      const re = new Float64Array(size);
      const im = new Float64Array(size);
      for (let i = 0; i < size; i++) re[i] = samples[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
      fft(re, im);
      const level = (bin) => Math.hypot(re[bin], im[bin]);
      const frame = new Float64Array(12);
      for (let bin = Math.ceil((60 * size) / RATE); bin < (2000 * size) / RATE; bin++) {
        const here = level(bin);
        if (here <= level(bin - 1) || here < level(bin + 1)) continue; // only the peaks are notes
        const note = Math.round(69 + 12 * Math.log2((bin * RATE) / size / 440));
        frame[note % 12] += Math.sqrt(here);
      }
      const total = frame.reduce((a, b) => a + b, 0);
      if (total > 1) frame.forEach((value, i) => { notes[i] += value / total; });
    }
    if (!notes.some(Boolean)) return '';
    const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
    const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
    const match = (profile, root) => {
      const average = (list) => list.reduce((a, b) => a + b, 0) / 12;
      const [a, b] = [average(notes), average(profile)];
      let both = 0; let one = 0; let other = 0;
      for (let i = 0; i < 12; i++) {
        const x = notes[(root + i) % 12] - a;
        const y = profile[i] - b;
        both += x * y; one += x * x; other += y * y;
      }
      return both / Math.sqrt(one * other || 1);
    };
    const names = { major: ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'], minor: ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'] };
    const keys = names.major.flatMap((_, root) => [[match(MAJOR, root), root, 'major'], [match(MINOR, root), root, 'minor']]);
    const [, root, mode] = keys.reduce((best, key) => (key[0] > best[0] ? key : best));
    return `${names[mode][root]} ${mode}`;
  }

  /** Beats per minute: how far apart the sudden rises in loudness repeat. tracks: [[samples, weight]]. */
  function findTempo(tracks) {
    const hop = RATE / 100;
    const length = Math.floor(tracks[0][0].length / hop);
    const rises = new Float64Array(length);
    for (const [samples, weight] of tracks) {
      let before = 0;
      for (let i = 0; i < length; i++) {
        let energy = 0;
        // The difference between neighbours favours high sounds, where hits are clearest.
        for (let k = Math.max(1, i * hop); k < (i + 1) * hop; k++) energy += (samples[k] - samples[k - 1]) ** 2;
        const loudness = Math.log1p(1000 * Math.sqrt(energy / hop));
        rises[i] += weight * Math.max(0, loudness - before);
        before = loudness;
      }
    }
    const mean = rises.reduce((a, b) => a + b, 0) / length;
    if (!mean) return 0;
    for (let i = 0; i < length; i++) rises[i] -= mean;
    const repeats = new Map();
    const repeat = (lag) => {
      if (!repeats.has(lag)) {
        let sum = 0;
        for (let i = lag; i < length; i++) sum += rises[i] * rises[i - lag];
        repeats.set(lag, sum / (length - lag));
      }
      return repeats.get(lag);
    };
    const at = (lag) => { const low = Math.floor(lag); return repeat(low) + (repeat(low + 1) - repeat(low)) * (lag - low); };
    // Several beats apart, a small error adds up, which is what makes the result exact.
    const score = (bpm, beats) => {
      let sum = 0;
      for (const n of beats) if ((6000 / bpm) * n < length / 2) sum += at((6000 / bpm) * n);
      return sum;
    };
    let best = [-Infinity, 0];
    for (let bpm = 60; bpm <= 200; bpm += 0.5) {
      const usual = Math.exp(-0.5 * (Math.log2(bpm / 115) / 0.7) ** 2); // half and double speed fit as well, so prefer the usual ones
      best = [score(bpm, [1, 2, 3, 4]) * usual, bpm].map((v, i, next) => (next[0] > best[0] ? v : best[i]));
    }
    const rough = best[1];
    best = [-Infinity, rough];
    for (let bpm = rough - 1.5; bpm <= rough + 1.5; bpm += 0.1) {
      const total = score(bpm, [4, 8, 16, 32]);
      if (total > best[0]) best = [total, bpm];
    }
    return Math.round(best[1] * 10) / 10;
  }

  const pause = () => new Promise((resolve) => setTimeout(resolve));

  /** { key, bpm, peaks: { stem: [0..255] } } of a file with two channels per stem. */
  async function analyse(data, stems) {
    const decoded = await new OfflineAudioContext(stems.length * 2, 1, RATE).decodeAudioData(data);
    const tracks = {};
    const peaks = {};
    for (const [index, stem] of stems.entries()) {
      const left = decoded.getChannelData(index * 2);
      const right = decoded.getChannelData(index * 2 + 1);
      const mono = new Float32Array(left.length);
      for (let i = 0; i < mono.length; i++) mono[i] = (left[i] + right[i]) / 2;
      tracks[stem] = mono;
      peaks[stem] = Array.from({ length: PEAKS }, (_, i) => {
        let top = 0;
        const end = Math.floor(((i + 1) * mono.length) / PEAKS);
        for (let k = Math.floor((i * mono.length) / PEAKS); k < end; k++) top = Math.max(top, Math.abs(mono[k]));
        return top;
      });
      await pause(); // lets the page breathe between the heavy parts
    }
    const loudest = Math.max(0.01, ...Object.values(peaks).flat());
    for (const stem of stems) peaks[stem] = peaks[stem].map((v) => Math.round((v / loudest) * 255));
    const melody = new Float32Array(decoded.length);
    for (const stem of ['music', 'bass'].filter((name) => tracks[name])) tracks[stem].forEach((v, i) => { melody[i] += v; });
    const key = findKey(melody);
    await pause();
    const bpm = findTempo(stems.map((stem) => [tracks[stem], stem === 'drums' ? 1 : stem === 'vocals' ? 0.1 : 0.4]));
    return { key, bpm, peaks };
  }

  // ---------------------------------------------------------------------------
  // Playing the stems in step with the video, in place of its own sound
  // ---------------------------------------------------------------------------

  const nativeMuted = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted');
  // Firefox keeps scripts and pages apart, so what the page should see has to be handed over.
  const forPage = (object) => (typeof cloneInto === 'function' ? cloneInto(object, unsafeWindow, { cloneFunctions: true }) : object);

  /**
   * Silences the video without YouTube noticing: its mute button and volume slider keep working,
   * and now control the stems. Returns { level(), release() }.
   */
  function takeSound(video, onchange) {
    let muted = nativeMuted.get.call(video);
    const raw = video.wrappedJSObject || video;
    unsafeWindow.Object.defineProperty(raw, 'muted', forPage({
      configurable: true,
      get: () => muted,
      set: (value) => { muted = Boolean(value); onchange(); },
    }));
    nativeMuted.set.call(video, true);
    video.addEventListener('volumechange', onchange);
    return {
      level: () => (muted ? 0 : video.volume),
      release() {
        video.removeEventListener('volumechange', onchange);
        delete raw.muted;
        nativeMuted.set.call(video, muted);
      },
    };
  }

  class StemPlayer {
    constructor(video, blob, stems) {
      this.video = video;
      this.url = URL.createObjectURL(blob);
      this.audio = new Audio(this.url);
      this.audio.preservesPitch = true;
      this.context = new AudioContext({ latencyHint: 'playback' });
      const source = this.context.createMediaElementSource(this.audio);
      const splitter = this.context.createChannelSplitter(stems.length * 2);
      this.master = this.context.createGain();
      this.master.connect(this.context.destination);
      source.connect(splitter);
      this.gains = Object.fromEntries(stems.map((stem, index) => {
        const pair = this.context.createChannelMerger(2);
        const gain = this.context.createGain();
        splitter.connect(pair, index * 2, 0);
        splitter.connect(pair, index * 2 + 1, 1);
        pair.connect(gain).connect(this.master);
        return [stem, gain];
      }));
      this.sound = null; // set while the stems replace the video's own sound
      this.sync = this.sync.bind(this);
      this.resume = () => { if (this.context.state === 'suspended') this.context.resume().then(this.sync, () => {}); };
      for (const type of StemPlayer.EVENTS) video.addEventListener(type, this.sync);
      this.audio.addEventListener('canplay', this.sync);
      // Browsers keep sound off until the first click or key press.
      for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, this.resume, true);
      this.timer = setInterval(this.sync, 250);
      this.resume();
    }

    setLevel(stem, level) {
      this.gains[stem].gain.setTargetAtTime(level, this.context.currentTime, 0.015); // no clicks
    }

    sync() {
      const { video, audio, context } = this;
      // Ads play in the same element, and keep their own sound.
      const ours = !adShowing() && context.state === 'running' && audio.readyState >= 2 && !audio.error;
      if (ours && !this.sound) this.sound = takeSound(video, () => this.setVolume());
      if (!ours && this.sound) this.letGo();
      if (!ours) return void audio.pause();
      this.setVolume();

      const target = video.currentTime + (context.outputLatency || 0) * video.playbackRate;
      const ended = target >= audio.duration - 0.05;
      const playing = !video.paused && !video.seeking && video.readyState >= 3 && !ended;
      if (!playing) {
        if (!audio.paused) audio.pause();
        if (!ended && !audio.seeking && Math.abs(audio.currentTime - target) > 0.05) audio.currentTime = target;
        return;
      }
      const ahead = audio.currentTime - target;
      if (!audio.seeking && Math.abs(ahead) > 0.15) {
        audio.currentTime = target;
        this.nudge = 0;
      } else if (Math.abs(ahead) > 0.035) {
        this.nudge = -Math.sign(ahead) * 0.02; // catches up without a jump
      } else if (Math.abs(ahead) < 0.01 || Math.sign(ahead) === Math.sign(this.nudge)) {
        this.nudge = 0;
      }
      const rate = video.playbackRate * (1 + (this.nudge || 0));
      if (Math.abs(audio.playbackRate - rate) > 0.001) audio.playbackRate = rate;
      if (audio.paused) audio.play().catch(() => {});
    }

    setVolume() {
      if (this.sound) this.master.gain.setTargetAtTime(this.sound.level(), this.context.currentTime, 0.015);
    }

    letGo() {
      this.sound?.release();
      this.sound = null;
    }

    destroy() {
      clearInterval(this.timer);
      for (const type of StemPlayer.EVENTS) this.video.removeEventListener(type, this.sync);
      for (const type of ['pointerdown', 'keydown']) window.removeEventListener(type, this.resume, true);
      this.letGo();
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
      this.context.close();
      URL.revokeObjectURL(this.url);
    }
  }
  StemPlayer.EVENTS = ['play', 'playing', 'pause', 'seeking', 'seeked', 'waiting', 'ratechange', 'ended'];

  // ---------------------------------------------------------------------------
  // Look of the panel: YouTube's own colours, so it follows the light and dark themes
  // ---------------------------------------------------------------------------

  const { createHost, toast, problemView } = createUi(`
    :host {
      --base: var(--yt-sys-color-baseline--base-background, #fff);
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
    .panel { margin: 12px 0 4px; padding: 4px 16px 0; border-radius: 12px; background: var(--fill); color: var(--text); font: 400 14px/20px var(--font); }
    .panel header { gap: 8px; margin-right: -8px; padding: 0; }
    .panel h2 { font-size: 16px; line-height: 22px; }
    .panel .tabs { margin-bottom: 16px; padding: 0; }
    .panel .error { margin-bottom: 12px; }
    .panel .sponsor { margin-bottom: 8px; }
    .fact { padding: 4px 10px; border-radius: 8px; background: var(--fill); font-weight: 500; white-space: nowrap; }
    .fact small { margin-right: 6px; color: var(--muted); font-size: 11px; font-weight: 400; }
    .mixer { position: relative; display: grid; gap: 2px; margin: 4px 0 12px; }
    .stem { display: grid; grid-template-columns: 232px 1fr; height: 56px; }
    .controls { display: flex; align-items: center; gap: 4px; min-width: 0; padding-right: 12px; }
    .controls .name { flex: 1; font-weight: 500; }
    .controls button { flex: none; width: 24px; height: 24px; padding: 0; border-radius: 4px; color: var(--muted); font: 500 12px/24px var(--font); text-align: center; }
    .controls button:hover { background: var(--fill-hover); }
    .controls button svg { width: 16px; height: 16px; margin: auto; }
    .controls button[aria-pressed=true] { background: var(--text); color: var(--text-inverse); }
    input[type=range] { appearance: none; flex: none; width: 84px; height: 20px; padding: 0; border: 0; border-radius: 4px; cursor: pointer;
      background: linear-gradient(var(--color) 0 0) left / var(--level) 4px no-repeat, linear-gradient(var(--fill-hover) 0 0) center / 100% 4px no-repeat; }
    input[type=range]::-webkit-slider-thumb { appearance: none; width: 14px; height: 14px; border-radius: 50%; background: var(--color); }
    input[type=range]::-moz-range-thumb { width: 14px; height: 14px; border: 0; border-radius: 50%; background: var(--color); }
    .wave { position: relative; overflow: hidden; background: color-mix(in srgb, var(--color) 18%, transparent); cursor: pointer; }
    .stem:first-child .wave { border-radius: 8px 8px 0 0; }
    .stem:nth-last-child(2) .wave { border-radius: 0 0 8px 8px; }
    .wave canvas { display: block; width: 100%; height: 100%; transition: opacity .15s; }
    .stem.silent canvas { opacity: .25; }
    .waiting canvas, .unknown canvas, .blank { animation: skeleton 1.2s ease-in-out infinite alternate; }
    .unknown .wave { background: var(--fill); }
    .unknown .stem canvas { opacity: .35; }
    .unknown canvas { animation-name: faint; }
    .blank { height: 30px; }
    @keyframes faint { to { opacity: .15; } }
    @media (prefers-reduced-motion: reduce) { .waiting canvas, .unknown canvas, .blank { animation: none; } }
    .over { position: absolute; inset: 0 0 0 232px; pointer-events: none; }
    .over i { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--text); }
    .over b { position: absolute; top: -2px; padding: 0 6px; border-radius: 4px; background: var(--text); color: var(--text-inverse); font: 500 12px/18px var(--font); transform: translateX(-50%); }
    .over .hover { opacity: .5; }
    .files { display: grid; grid-template-columns: 1fr 130px; align-items: center; gap: 8px; margin-bottom: 16px; }
    .files span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .drop { display: block; margin-bottom: 16px; padding: 20px; border: 1px dashed var(--muted); border-radius: 8px; text-align: center; cursor: pointer; }
    .drop:hover, .drop.over-it { background: var(--fill); }
    .drop:focus-within { outline: 2px solid var(--link); }
    .drop input { position: absolute; width: 1px; height: 1px; opacity: 0; }
    ol { margin: 0 0 12px; padding-left: 20px; }
    @media (max-width: 700px) { .stem { grid-template-columns: 150px 1fr; } .over { left: 150px; } .controls .extra { display: none; } input[type=range] { width: 64px; } }
  `);

  const button = (label, onclick, className = 'pill') => el('button', { className, type: 'button', onclick }, label);

  // ---------------------------------------------------------------------------
  // Panel
  // ---------------------------------------------------------------------------

  let panel = null;

  class Panel {
    constructor(videoId) {
      this.videoId = videoId;
      this.source = GM_getValue('source', 'local'); // where new stems come from: local or files
      this.splitterReady = GM_getValue('splitterReady', false); // from the last time, until the helper answers
      this.files = []; // [{ file, stem }] chosen so far
      this.cleanups = [];
      const { host, root } = createHost();
      this.host = host;
      this.facts = el('span');
      this.facts.style.cssText = 'display:flex;gap:8px';
      this.close = el('button', { className: 'icon', type: 'button', 'aria-label': 'Close stems', onclick: () => closePanel(true) }, icon('close'));
      this.body = el('div');
      this.footer = el('footer');
      this.footer.style.padding = '0';
      root.append(el('section', { className: 'panel', 'aria-label': 'Stems' },
        el('header', {}, el('h2', {}, 'Stems'), this.facts, this.close), this.body, this.footer, sponsorLink()));
      // With the mouse, focus shouldn't stay here, or YouTube's keys would stop working.
      root.addEventListener('pointerup', () => setTimeout(() => { if (root.activeElement?.matches('button, input[type=range]')) root.activeElement.blur(); }));
      this.place();
      this.load();
    }

    get gone() { return panel !== this; }

    /** Right under the video. Called again and again, since YouTube builds its page in stages. */
    place() {
      const below = document.querySelector('ytd-watch-flexy #below');
      if (below && below.firstElementChild !== this.host) below.prepend(this.host);
    }

    show(...children) {
      setSkeleton(this.body, false);
      this.body.replaceChildren(...children.flat().filter(Boolean));
      this.footer.replaceChildren();
    }

    /** The view that will probably come, in grey, so nothing moves when the real one takes its place. */
    showSkeleton(mixer) {
      const { analysis } = memory.get(this.videoId);
      const video = getPlayer()?.querySelector('video');
      if (video && (mixer || analysis)) {
        this.video = video;
        this.stems = analysis ? Object.keys(analysis.peaks) : Object.keys(STEMS);
        this.drawMixer(analysis);
        this.body.inert = this.footer.inert = true;
      } else {
        this.showSources();
        setSkeleton(this.body, true);
      }
    }

    /** Something short is going on that has no progress to show. */
    showBusy(step) {
      this.show();
      drawProgress(this.footer, null, { state: 'starting', step }, '');
    }

    async load(mixer = false) {
      this.showSkeleton(mixer);
      const state = await helperState();
      if (this.gone) return;
      if (!state.ok) this.clean();
      if (!state.ok) return this.showProblem(state);
      try {
        const status = await helper.call('GET', '/status');
        this.splitterReady = status.splitter;
        if (GM_getValue('splitterReady', false) !== status.splitter) GM_setValue('splitterReady', status.splitter);
        const { saved, job } = await helper.call('GET', `/stems/${this.videoId}`);
        if (this.gone) return;
        this.clean();
        if (job) await this.follow(job);
        else if (saved) await this.openMixer(saved);
        else this.showSources();
      } catch (error) {
        if (!this.gone) this.showError(error);
      }
    }

    showProblem(state) {
      const first = 'Stems are split and saved by a small free helper on your computer.';
      this.show(problemView(state, { first, connect: () => helper.connect(), done: () => this.load(), setting }));
      this.stopWatching?.();
      let stopped = false;
      this.stopWatching = () => { stopped = true; };
      this.cleanups.push(this.stopWatching);
      // Goes on by itself once the problem is fixed.
      (async () => {
        while (!stopped) {
          await new Promise((resolve) => setTimeout(resolve, 2500));
          const next = stopped ? state : await helperState();
          if (stopped || JSON.stringify(next) === JSON.stringify(state)) continue;
          stopped = true;
          if (next.ok) this.load();
          else this.showProblem(next);
        }
      })();
    }

    showError(error) {
      this.clean();
      this.show(
        el('p', { className: 'error', role: 'alert' }, error.message === 'unreachable' ? 'Lost contact with the helper on your computer.' : error.message),
        el('div', { className: 'actions' }, button('Try again', () => this.load())),
      );
    }

    // --- No stems yet ---

    showSources(error) {
      const tab = (id, label) => el('button', {
        type: 'button', role: 'tab', 'aria-selected': String(this.source === id),
        onclick: () => { this.source = id; GM_setValue('source', id); this.showSources(); },
      }, label);
      const seconds = getPlayer()?.querySelector('video')?.duration;
      if (!adShowing() && seconds > MAX_SECONDS) {
        return this.show(el('p', {}, `Only videos of up to ${MAX_SECONDS / 60} minutes can have stems.`));
      }
      this.show(
        el('div', { className: 'tabs', role: 'tablist' }, tab('local', 'Split on this computer'), tab('files', 'Use files from Vocal Remover')),
        error && el('p', { className: 'error', role: 'alert' }, error),
        this.source === 'local' ? this.localView() : this.filesView(),
      );
    }

    localView() {
      return [
        seemsNotMusic(this.videoId) && el('p', { className: 'muted', role: 'note' }, 'This doesn’t look like a song. You can still split it.'),
        el('p', {}, 'Splits this song into vocals, drums, bass and music. It’s free, has no limit, and the song stays on your computer.'),
        !this.splitterReady && el('p', { className: 'muted' }, 'The first time, this also installs the splitter: about 1–2 GB, or up to 6 GB with an NVIDIA graphics card.'),
        el('div', { className: 'actions' }, el('div', { className: 'muted' }, 'Usually takes a few minutes. You can keep watching.'),
          button('Split this song', () => this.start({ split: true }), 'pill primary')),
      ];
    }

    filesView() {
      const add = (list) => {
        for (const file of list) {
          // A tag in brackets says more than the title, which can have these words too.
          const tag = (file.name.match(/[[(]([^\])]+)[\])]/g) || []).join(' ');
          const taken = new Set(this.files.map((f) => f.stem));
          const guess = (text) => Object.keys(STEMS).find((stem) => !taken.has(stem) && STEMS[stem].words.test(text));
          if (this.files.length < 4) this.files.push({ file, stem: guess(tag) || guess(file.name) || Object.keys(STEMS).find((stem) => !taken.has(stem)) });
        }
        this.showSources();
      };
      const input = el('input', { type: 'file', multiple: true, accept: 'audio/*', onchange: () => add(input.files) });
      const drop = el('label', {
        className: 'drop',
        ondragover: (e) => { e.preventDefault(); drop.classList.add('over-it'); },
        ondragleave: () => drop.classList.remove('over-it'),
        ondrop: (e) => { e.preventDefault(); add(e.dataTransfer.files); },
      }, input, 'Drop the files here, or click to choose them');
      const rows = this.files.flatMap((entry) => {
        const select = el('select', { 'aria-label': `What ${entry.file.name} is`, onchange: () => { entry.stem = select.value; this.showSources(); } },
          Object.entries(STEMS).map(([id, { name }]) => el('option', { value: id, selected: id === entry.stem }, name)));
        return [el('span', { title: entry.file.name }, entry.file.name), select];
      });
      const repeated = new Set(this.files.map((f) => f.stem)).size < this.files.length;
      const save = button('Save stems', () => this.saveFiles(), 'pill primary');
      save.disabled = this.files.length < 2 || repeated;
      return [
        el('ol', {},
          el('li', {}, 'Split the song on ', el('a', { href: VOCAL_REMOVER, target: '_blank', rel: 'noopener noreferrer' }, 'vocalremover.org'), '. It’s free for 10 minutes of music a day.'),
          el('li', {}, 'Save the stems there as MP3 or WAV, and add them here. Files from other tools work too.')),
        rows.length > 0 && el('div', { className: 'files' }, rows),
        this.files.length < 4 && drop,
        el('div', { className: 'actions' },
          el('div', { className: 'muted' }, repeated ? 'Each file needs to be a different stem.' : ''),
          this.files.length > 0 && button('Clear', () => { this.files = []; this.showSources(); }), save),
      ];
    }

    async saveFiles() {
      const chosen = this.files;
      this.showBusy('Saving the stems');
      try {
        const files = {};
        for (const { file, stem } of chosen) {
          const { status, data } = await request('POST', `http://127.0.0.1:${setting.port}/files`, {
            headers: { Authorization: `Bearer ${setting.token}`, 'Content-Type': 'application/octet-stream' }, body: file, timeout: 120000,
          });
          if (status !== 201) throw new Error(data.error || 'The helper couldn’t take the file.');
          files[stem] = data.id;
        }
        if (!this.gone) await this.start({ files, title: getTitle() });
      } catch (error) {
        if (!this.gone) this.showSources(error.message === 'unreachable' ? 'Lost contact with the helper on your computer.' : error.message);
      }
    }

    // --- Being made ---

    async start(stems) {
      this.showBusy('Starting');
      try {
        await this.follow(await helper.call('POST', '/jobs', { videoId: this.videoId, stems }));
      } catch (error) {
        if (!this.gone) this.showSources(error.message === 'unreachable' ? 'Lost contact with the helper on your computer.' : error.message);
      }
    }

    /** Shows a job's progress until it ends. It keeps going on the computer when the panel closes. */
    async follow(data) {
      this.show();
      const job = {};
      const cancel = button('Cancel', () => {
        cancel.disabled = true;
        helper.call('DELETE', `/jobs/${data.id}`).catch(() => {});
      });
      let drawn = null;
      let misses = 0;
      while (!['done', 'error', 'cancelled'].includes(data.state)) {
        Object.assign(job, data, data.state === 'splitting' ? { state: 'downloading' } : {});
        drawn = drawProgress(this.footer, drawn, job, cancel);
        if (data.state === 'splitting') drawn.status.textContent = `Splitting the song · ${Math.floor(data.percent)}%`;
        if (data.state === 'processing') drawn.status.textContent = 'Saving the stems…';
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (this.gone) return;
        try {
          data = await helper.call('GET', `/jobs/${data.id}`);
          misses = 0;
        } catch (error) {
          if (error.message !== 'unreachable' || ++misses >= 5) throw error;
        }
        if (this.gone) return;
      }
      this.files = [];
      if (data.state === 'done') return this.load(true);
      this.splitterReady = (await helper.call('GET', '/status')).splitter;
      if (!this.gone) this.showSources(data.state === 'error' ? data.error : '');
    }

    // --- Mixer ---

    /** Shows the mixer at once. The sound, and the first time the waveforms, key and BPM, follow as they're ready. */
    async openMixer(saved) {
      const video = getPlayer()?.querySelector('video');
      if (!video) throw new Error("Couldn't find the video.");
      const { analysis } = memory.get(this.videoId);
      const known = analysis?.made === saved.made;
      memory.set(this.videoId, { open: true });
      this.stems = saved.stems;
      this.video = video;
      this.drawMixer(known ? analysis : null);

      // The stems can be deleted, or YouTube can swap the video element, while this is going on.
      const opening = this.opening = {};
      const stale = () => this.gone || this.opening !== opening;
      let blob;
      try {
        blob = await this.fetchStems(saved.size, stale);
      } catch (error) {
        if (stale()) return;
        throw error;
      }
      if (stale()) return;
      this.player = new StemPlayer(video, blob, saved.stems);
      this.applyMix();
      this.mixer.classList.remove('waiting');
      if (known) return;
      try {
        const found = { made: saved.made, ...await analyse(await blob.arrayBuffer(), saved.stems) };
        if (stale()) return;
        memory.set(this.videoId, { analysis: found });
        this.showAnalysis(found);
      } catch (error) {
        console.warn('[YouTube Stems] No waveforms:', error);
        // The mixer works without them.
        if (!stale()) this.showAnalysis({ key: '', bpm: 0, peaks: Object.fromEntries(saved.stems.map((stem) => [stem, [0]])) });
      }
    }

    /** The saved file, in parts: userscript managers can take very long to hand over a large one. */
    async fetchStems(size, stale) {
      const get = async (range) => {
        for (let attempt = 1; ; attempt++) {
          try {
            const { status, data } = await request('GET', `http://127.0.0.1:${setting.port}/stems/${this.videoId}/audio`, {
              headers: { Authorization: `Bearer ${setting.token}`, ...(range && { Range: range }) }, responseType: 'blob', timeout: range ? 30000 : 300000,
            });
            if (status !== (range ? 206 : 200)) throw new Error("The saved stems couldn't be opened.");
            return data;
          } catch (error) {
            if (error.message !== 'unreachable' || attempt === 3 || stale()) throw error;
          }
        }
      };
      if (!size) return get(); // helpers before 2027-01-01.3
      const parts = Array.from({ length: Math.ceil(size / PART_BYTES) });
      let next = 0;
      const work = async () => {
        while (next < parts.length && !stale()) {
          const index = next++;
          parts[index] = await get(`bytes=${index * PART_BYTES}-${Math.min((index + 1) * PART_BYTES, size) - 1}`);
        }
      };
      await Promise.all([work(), work(), work()]);
      return new Blob(parts, { type: 'audio/webm' });
    }

    /** analysis: null when it isn't worked out yet. */
    drawMixer(analysis) {
      const { video } = this;
      const mix = Object.fromEntries(this.stems.map((stem) => [stem, { volume: 1, mute: false, solo: false, ...memory.get(this.videoId).mix?.[stem] }]));
      const rows = {};
      const apply = () => {
        const solo = this.stems.some((stem) => mix[stem].solo);
        for (const stem of this.stems) {
          const { volume, mute, solo: alone } = mix[stem];
          const level = mute || (solo && !alone) ? 0 : volume ** 2; // closer to how loudness is heard
          this.player?.setLevel(stem, level);
          rows[stem].row.classList.toggle('silent', !level);
          rows[stem].mute.setAttribute('aria-pressed', String(mute));
          rows[stem].solo.setAttribute('aria-pressed', String(alone));
          rows[stem].slider.value = volume * 100;
          rows[stem].slider.style.setProperty('--level', `${volume * 100}%`);
        }
      };
      const change = (stem, changes) => { Object.assign(mix[stem], changes); apply(); };
      const keep = () => memory.set(this.videoId, { mix });

      const length = () => this.player?.audio.duration || video.duration || 1;
      const head = el('i');
      const time = el('b');
      const ghost = el('i', { className: 'hover', hidden: true });
      const ghostTime = el('b', { className: 'hover', hidden: true });
      const put = (line, label, seconds) => {
        const share = Math.max(0, Math.min(seconds / length(), 1));
        line.style.left = `${share * 100}%`;
        label.style.left = `clamp(24px, ${share * 100}%, calc(100% - 24px))`;
        label.textContent = formatMoment(seconds).replace(/^([^.]+)$/, '$1.0');
      };
      const secondsAt = (wave, event) => {
        const box = wave.getBoundingClientRect();
        return Math.max(0, Math.min((event.clientX - box.left) / box.width, 1)) * length();
      };

      for (const stem of this.stems) {
        const { name, color } = STEMS[stem];
        const toggle = (kind, letter, label) => el('button', {
          type: 'button', 'aria-label': `${label} ${name.toLowerCase()}`, title: label, onclick: () => { change(stem, { [kind]: !mix[stem][kind] }); keep(); },
        }, letter);
        const slider = el('input', {
          type: 'range', min: 0, max: 100, 'aria-label': `${name} volume`,
          oninput: () => change(stem, { volume: slider.value / 100, mute: false }), onchange: keep,
          ondblclick: () => { change(stem, { volume: 1 }); keep(); },
        });
        const mute = toggle('mute', 'M', 'Mute');
        const solo = toggle('solo', 'S', 'Solo');
        const save = el('button', { className: 'extra', type: 'button', 'aria-label': `Save ${name.toLowerCase()} as MP3`, title: 'Save as MP3', onclick: () => this.saveStem(stem, save) }, icon('download'));
        const canvas = el('canvas');
        const wave = el('div', {
          className: 'wave',
          onclick: (e) => { video.currentTime = secondsAt(wave, e); },
          onpointermove: (e) => { ghost.hidden = ghostTime.hidden = false; put(ghost, ghostTime, secondsAt(wave, e)); },
          onpointerleave: () => { ghost.hidden = ghostTime.hidden = true; },
        }, canvas);
        const row = el('div', { className: 'stem' }, el('div', { className: 'controls' }, el('span', { className: 'name' }, name), save, solo, mute, slider), wave);
        row.style.setProperty('--color', color);
        rows[stem] = { row, slider, mute, solo, canvas, peaks: null, color };
      }

      const mixer = el('div', { className: 'mixer' }, this.stems.map((stem) => rows[stem].row), el('div', { className: 'over' }, ghost, head, ghostTime, time));
      const remove = button('Delete stems', () => {
        // Asked in place: the second click does it.
        if (remove.textContent !== 'Delete for good?') {
          remove.textContent = 'Delete for good?';
          setTimeout(() => { remove.textContent = 'Delete stems'; }, 4000);
          return;
        }
        this.deleteStems();
      });
      const reset = button('Reset', () => { for (const stem of this.stems) change(stem, { volume: 1, mute: false, solo: false }); keep(); });
      const note = el('div', { className: 'muted' });
      this.mixer = mixer;
      mixer.classList.add('waiting'); // for the sound
      this.show(mixer);
      this.footer.replaceChildren(el('div', { className: 'actions' }, note, remove, reset));
      this.applyMix = apply;
      apply();

      const draw = () => { for (const stem of this.stems) drawWave(rows[stem]); };
      const fact = (label, value) => value && el('span', { className: 'fact' }, el('small', {}, label), value);
      this.showAnalysis = ({ key, bpm, peaks }) => {
        this.facts.replaceChildren(...[fact('KEY', key), fact('BPM', bpm ? String(bpm) : '')].filter(Boolean));
        for (const stem of this.stems) {
          rows[stem].peaks = peaks[stem];
          rows[stem].canvas.width = 0; // drawn again
        }
        mixer.classList.remove('unknown');
        draw();
      };
      if (analysis) this.showAnalysis(analysis);
      else {
        mixer.classList.add('unknown');
        this.facts.replaceChildren(...['92px', '76px'].map((width) => { const box = el('span', { className: 'fact blank' }); box.style.width = width; return box; }));
      }
      const resized = new ResizeObserver(draw);
      resized.observe(mixer);
      let frame = 0;
      const tick = () => {
        frame = requestAnimationFrame(tick);
        // YouTube can swap the element; start over with the new one.
        if (!video.isConnected) { cancelAnimationFrame(frame); return void this.restart(); }
        if (!adShowing()) put(head, time, video.currentTime);
        const { player } = this;
        const text = !player ? '' : player.audio.error ? 'This browser can’t play the saved stems.'
          : player.context.state !== 'running' ? 'Click anywhere on the page to hear the stems.'
            : !adShowing() && player.audio.duration && Math.abs(player.audio.duration - video.duration) > 3
              ? `The stems are ${formatTime(player.audio.duration)} long and the video is ${formatTime(video.duration)}, so they may not line up.` : '';
        if (note.textContent !== text) note.textContent = text;
      };
      tick();
      this.cleanups.push(() => { cancelAnimationFrame(frame); resized.disconnect(); });
    }

    async saveStem(stem, control) {
      control.disabled = true;
      const job = {};
      try {
        await helper.run(job, { videoId: this.videoId, stems: { save: stem } }, (data) => Object.assign(job, data));
        if (job.state === 'error') throw new Error(job.error);
        if (job.state === 'done' && !job.browser) toast(`Saved the ${stem} to your ${job.folder} folder`);
      } catch (error) {
        toast(`Couldn't save the ${stem}. ${error.message === 'unreachable' ? 'Lost contact with the helper.' : error.message}`);
      } finally {
        control.disabled = false;
      }
    }

    async deleteStems() {
      try {
        await helper.call('DELETE', `/stems/${this.videoId}`);
      } catch (error) {
        if (error.status !== 404) return toast("Couldn't delete the stems.");
      }
      memory.forget(this.videoId);
      if (!this.gone) this.restart();
    }

    restart() {
      this.clean();
      this.load();
    }

    clean() {
      this.opening = null;
      this.facts.replaceChildren();
      this.footer.inert = false;
      for (const cleanup of this.cleanups.splice(0)) cleanup();
      this.player?.destroy();
      this.player = null;
    }

    destroy() {
      this.clean();
      this.host.remove();
    }
  }

  function drawWave({ canvas, peaks, color }) {
    const width = Math.round(canvas.clientWidth * devicePixelRatio);
    const height = Math.round(canvas.clientHeight * devicePixelRatio);
    if (!width || (canvas.width === width && canvas.height === height)) return;
    canvas.width = width;
    canvas.height = height;
    const paint = canvas.getContext('2d');
    paint.fillStyle = color;
    if (!peaks) {
      // Not known yet: a made-up wave in grey.
      paint.fillStyle = '#888';
      const bar = 3 * devicePixelRatio;
      for (let x = 0, i = 0; x < width; x += bar * 2, i++) {
        const size = height * (0.2 + 0.3 * Math.abs(Math.sin(i * 0.21) * Math.cos(i * 0.057)) + 0.12 * Math.abs(Math.sin(i * 1.7)));
        paint.fillRect(x, (height - size) / 2, bar, size);
      }
      return;
    }
    for (let x = 0; x < width; x++) {
      const from = Math.floor((x * peaks.length) / width);
      const to = Math.max(from + 1, Math.floor(((x + 1) * peaks.length) / width));
      const size = Math.max(devicePixelRatio, (Math.max(...peaks.slice(from, to)) / 255) * height * 0.9);
      paint.fillRect(x, (height - size) / 2, 1, size);
    }
  }

  function openPanel(videoId) {
    if (!videoId || panel) return;
    panel = new Panel(videoId);
  }

  function closePanel(byUser) {
    if (!panel) return;
    const closing = panel;
    panel = null;
    closing.destroy();
    if (byUser && memory.get(closing.videoId).open) memory.set(closing.videoId, { open: false });
  }

  // ---------------------------------------------------------------------------
  // Button in the row under the video
  // ---------------------------------------------------------------------------

  document.head.append(el('style', { textContent: `#${BUTTON_ID} svg { fill: currentColor; }` }));

  const togglePanel = () => (panel ? closePanel(true) : openPanel(getVideoId()));

  let currentId = null;
  function update() {
    const videoId = getVideoId();
    if (videoId !== currentId) {
      currentId = videoId;
      closePanel(false);
      // Stems that were open the last time come back by themselves.
      if (videoId && setting.token && memory.get(videoId).open) openPanel(videoId);
    }
    panel?.place();
    let wrapper = document.getElementById(BUTTON_ID);
    const { list, reference } = findRow();
    if (!videoId || !(wrapper || reference)) return void wrapper?.remove();
    wrapper ||= buildRowButton({
      id: BUTTON_ID, label: 'Stems', icon: icon('stems'), reference,
      onclick: (e) => { if (e.detail) e.currentTarget.blur(); togglePanel(); },
    });
    wrapper.querySelector('button').setAttribute('aria-expanded', String(Boolean(panel)));
    // After YouTube's buttons and the ones from Moura's other userscripts, which want the same spot.
    const previous = document.getElementById('moura-download-btn') || document.getElementById('moura-watch-later-btn') || list;
    if (previous && previous.nextElementSibling !== wrapper) previous.after(wrapper);
  }

  // YouTube swaps videos without reloading and fills the page in stages; a light poll covers both.
  setInterval(update, 1000);
  update();

  GM_registerMenuCommand('Show stems for this video', () => {
    if (getVideoId()) openPanel(getVideoId());
    else toast('Open a video first.');
  });
})();
