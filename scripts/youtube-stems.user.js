// ==UserScript==
// @name         YouTube Stems – split a song into vocals, drums, bass and music
// @icon         https://www.google.com/s2/favicons?sz=64&domain=youtube.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2027-01-02.1
// @description  Adds a mixer under YouTube videos, or on top of them, with a volume slider and waveform for the vocals, drums, bass and music, plus key and BPM. Splits songs on your own computer through a small free helper, and remembers them per video.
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
  const { formatMoment, formatSize, formatTime } = MouraFormat;
  const { request } = MouraNet;
  const { addTooltip } = MouraYouTubeTooltip;
  const { findRow, buildRowButton } = MouraYouTubeRow;
  const { DEFAULT_PORT, createHelper } = MouraHelper;
  const { createUi, setSkeleton, sponsorLink } = MouraDialog;

  const HELPER_VERSION = '2027-01-01'; // the oldest helper with everything this script uses: VERSION in server.py
  const BUTTON_ID = 'moura-stems-btn';
  const OVERLAY = 'moura-stems-overlay';
  const MAX_WIDTH = 1100; // on the video
  const PART_BYTES = 1 << 20; // of the saved file, per request
  const MAX_SECONDS = 1200; // STEMS_MAX_SECONDS in server.py
  // In the order they're shown.
  const STEMS = {
    music: { name: 'Music', color: '#2ba67a', icon: MouraDialog.ICONS.audio },
    vocals: { name: 'Vocals', color: '#7d6bf2', icon: 'M12 2a4 4 0 0 0-4 4v5a4 4 0 0 0 8 0V6a4 4 0 0 0-4-4ZM5 10a1 1 0 0 1 2 0v1a5 5 0 0 0 10 0v-1a1 1 0 1 1 2 0v1a7 7 0 0 1-6 6.9V20h3a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h3v-2.1A7 7 0 0 1 5 11v-1Z' },
    bass: { name: 'Bass', color: '#b58100', icon: 'M19.6 1.8l2.6 2.6a.9.9 0 0 1 0 1.3l-1.5 1.5-1.6-.2-5.2 5.2c.9 1.5.9 3-.1 4-.7.7-1.5.8-1.9 1.5-.4.8-.3 1.7-1.2 2.6-1.9 1.9-5 1.5-7-.5s-2.4-5.1-.5-7c.9-.9 1.8-.8 2.6-1.2.7-.4.8-1.2 1.5-1.9 1-1 2.5-1 4-.1l5.2-5.2-.2-1.6 1.5-1.5a.9.9 0 0 1 1.8-.5ZM8.5 13a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z' },
    drums: { name: 'Drums', color: '#e0476a', icon: 'M4.1 2.1l7 4.6-1.1 1.7-7-4.6ZM19.9 2.1l-7 4.6L14 8.4l7-4.6ZM12 8.5c-5 0-9 1.5-9 3.5v6c0 2 4 3.5 9 3.5s9-1.5 9-3.5v-6c0-2-4-3.5-9-3.5Zm0 2c4.2 0 7 1.1 7 1.5s-2.8 1.5-7 1.5S5 12.4 5 12s2.8-1.5 7-1.5Z' },
  };
  const ICONS = {
    trash: 'M9 3h6a1 1 0 0 1 1 1v1h4v2h-1.1l-.8 12.1A2 2 0 0 1 16.1 21H7.9a2 2 0 0 1-2-1.9L5.1 7H4V5h4V4a1 1 0 0 1 1-1Zm-1.9 4 .8 12h8.2l.8-12H7.1ZM9.5 9h1.8v8H9.5V9Zm3.2 0h1.8v8h-1.8V9Z',
    // The mixer's place: on the picture, or under it.
    over: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 2v12h16V6H4Zm2 6h12v4H6v-4Z',
    under: 'M4 3h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 2v8h16V5H4ZM2 17h20v4H2v-4Z',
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

  // What's remembered per video: { mix: { stem: { volume, mute, solo } }, analysis }.
  const memory = {
    get: (id) => GM_getValue(`video:${id}`, null) || {},
    set: (id, changes) => GM_setValue(`video:${id}`, { ...memory.get(id), ...changes }),
    forget: (id) => GM_deleteValue(`video:${id}`),
  };

  const getVideoId = () => (location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null);
  const getPlayer = () => document.getElementById('movie_player');
  const adShowing = () => Boolean(getPlayer()?.matches('.ad-showing, .ad-interrupting'));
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
      // The artist's music note next to the channel, and the song cards in the description. The cards of
      // people and places it mentions are the same kind, but upright.
      return !/VERIFIED_ARTIST|OFFICIAL_ARTIST_BADGE|AUDIO_BADGE/.test(JSON.stringify(owner))
        && !/VIDEO_ATTRIBUTE_ORIENTATION_HORIZONTAL|videoDescriptionMusicSectionRenderer/.test(JSON.stringify(page.engagementPanels));
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Key, tempo and waveforms, worked out from the stems themselves
  // ---------------------------------------------------------------------------

  const RATE = 8000; // plenty for all three, and keeps a long song small in memory
  const PEAKS = 1200;
  // Userscript managers look up every global through a proxy, which is far too slow for millions of samples.
  const { PI, abs, cos, hypot, log1p, log2, max, round, sin, sqrt } = Math;

  /** Returns rest(), to await often in long work: it lets the page go on whenever it has waited for a moment. */
  function takeTurns() {
    let since = performance.now();
    return async () => {
      // Hidden pages get a turn only once a second, and nobody is waiting for them.
      if (performance.now() - since < (document.hidden ? 50 : 8)) return;
      await new Promise((resolve) => setTimeout(resolve));
      since = performance.now();
    };
  }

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
        const wr = cos((-2 * PI * k) / size);
        const wi = sin((-2 * PI * k) / size);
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
  async function findKey(samples, rest) {
    const size = 4096;
    const fade = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * cos((2 * PI * i) / size));
    const notes = new Float64Array(12);
    for (let start = 0; start + size <= samples.length; start += size) {
      await rest();
      const re = new Float64Array(size);
      const im = new Float64Array(size);
      for (let i = 0; i < size; i++) re[i] = samples[start + i] * fade[i];
      fft(re, im);
      const level = (bin) => hypot(re[bin], im[bin]);
      const frame = new Float64Array(12);
      for (let bin = Math.ceil((60 * size) / RATE); bin < (2000 * size) / RATE; bin++) {
        const here = level(bin);
        if (here <= level(bin - 1) || here < level(bin + 1)) continue; // only the peaks are notes
        const note = round(69 + 12 * log2((bin * RATE) / size / 440));
        frame[note % 12] += sqrt(here);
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
      return both / sqrt(one * other || 1);
    };
    const names = { major: ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'], minor: ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'] };
    const keys = names.major.flatMap((_, root) => [[match(MAJOR, root), root, 'major'], [match(MINOR, root), root, 'minor']]);
    const [, root, mode] = keys.reduce((best, key) => (key[0] > best[0] ? key : best));
    return `${names[mode][root]} ${mode}`;
  }

  /** Beats per minute: how far apart the sudden rises in loudness repeat. tracks: [[samples, weight]]. */
  async function findTempo(tracks, rest) {
    const hop = RATE / 100;
    const length = Math.floor(tracks[0][0].length / hop);
    const rises = new Float64Array(length);
    for (const [samples, weight] of tracks) {
      let before = 0;
      for (let i = 0; i < length; i++) {
        if (i % 100 === 0) await rest();
        let energy = 0;
        // The difference between neighbours favours high sounds, where hits are clearest.
        for (let k = max(1, i * hop); k < (i + 1) * hop; k++) energy += (samples[k] - samples[k - 1]) ** 2;
        const loudness = log1p(1000 * sqrt(energy / hop));
        rises[i] += weight * max(0, loudness - before);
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
      await rest();
      const usual = Math.exp(-0.5 * (log2(bpm / 115) / 0.7) ** 2); // half and double speed fit as well, so prefer the usual ones
      best = [score(bpm, [1, 2, 3, 4]) * usual, bpm].map((v, i, next) => (next[0] > best[0] ? v : best[i]));
    }
    const rough = best[1];
    best = [-Infinity, rough];
    for (let bpm = rough - 1.5; bpm <= rough + 1.5; bpm += 0.1) {
      await rest();
      const total = score(bpm, [4, 8, 16, 32]);
      if (total > best[0]) best = [total, bpm];
    }
    return round(best[1] * 10) / 10;
  }

  /** { key, bpm, peaks: { stem: [0..255] } } of a file with one or two channels per stem. */
  async function analyse(data, stems) {
    const decoded = await new OfflineAudioContext(stems.length * 2, 1, RATE).decodeAudioData(data);
    const { length } = decoded;
    const wide = decoded.numberOfChannels / stems.length;
    const rest = takeTurns();
    const tracks = {};
    const peaks = {};
    const melody = new Float32Array(length);
    for (const [index, stem] of stems.entries()) {
      const left = decoded.getChannelData(index * wide);
      const right = decoded.getChannelData((index + 1) * wide - 1);
      const mono = tracks[stem] = new Float32Array(length);
      const melodic = stem === 'music' || stem === 'bass';
      peaks[stem] = [];
      for (let i = 0, k = 0; i < PEAKS; i++) {
        await rest();
        let top = 0;
        for (const end = Math.floor(((i + 1) * length) / PEAKS); k < end; k++) {
          const value = mono[k] = (left[k] + right[k]) / 2;
          if (melodic) melody[k] += value;
          top = max(top, abs(value));
        }
        peaks[stem].push(top);
      }
    }
    const loudest = max(0.01, ...Object.values(peaks).flat());
    for (const stem of stems) peaks[stem] = peaks[stem].map((v) => round((v / loudest) * 255));
    const key = await findKey(melody, rest);
    const bpm = await findTempo(stems.map((stem) => [tracks[stem], stem === 'drums' ? 1 : stem === 'vocals' ? 0.1 : 0.4]), rest);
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
    .panel { --names: 254px; container-type: inline-size; margin: 12px 0 4px; padding: 4px 16px 0; border-radius: 12px; background: var(--fill); color: var(--text); font: 400 14px/20px var(--font); }
    .panel .icon[hidden] { display: none; }
    .panel header { gap: 8px; margin-right: -8px; padding: 0; }
    .panel h2 { font-size: 16px; line-height: 22px; }
    .panel .error { margin-bottom: 12px; }
    .panel > .sponsor { margin: 0 -8px 8px auto; }
    .panel:has(.mixer) > .sponsor { display: none; } /* it's in the row with these */
    .foot { display: flex; align-items: center; gap: 12px; min-height: 32px; margin: -4px -8px 8px; }
    .foot .sponsor { flex: none; margin: 0; }
    .foot .muted { flex: 1; }
    .manage { display: flex; gap: 4px; }
    .manage button { height: 32px; padding: 0 10px; border-radius: 16px; color: var(--muted); font: 500 12px/18px var(--font); white-space: nowrap; }
    .manage button:hover { background: var(--fill-hover); color: var(--text); }
    .manage button[hidden] { display: none; }
    .manage button.sure { background: var(--fill); color: var(--error); }
    .manage .delete:not(.sure) { width: 32px; padding: 7px; }
    .quality { display: flex; align-items: center; gap: 2px; color: var(--muted); font-size: 12px; line-height: 18px; }
    .quality span { margin-right: 6px; }
    .quality button { height: 24px; padding: 0 8px; border-radius: 12px; color: var(--muted); font: 500 12px/18px var(--font); white-space: nowrap; }
    .quality button:hover { background: var(--fill-hover); }
    .quality button[aria-pressed=true] { background: var(--fill); color: var(--text); }
    .manage .box .quality { gap: 2px; margin-top: 12px; padding: 8px 0 0; border-top: 1px solid var(--line); }
    .manage .box .quality span { flex: 1; margin: 0; }
    .manage .box .quality button { width: auto; margin: 0; background: none; color: var(--muted); }
    .manage .box .quality button[aria-pressed=true] { background: var(--fill); color: var(--text); }
    .storage { position: relative; }
    .storage [aria-expanded=true] { background: var(--fill); color: var(--text); }
    .box { position: absolute; right: 0; bottom: 40px; z-index: 5; width: 264px; padding: 14px 16px 12px; border: 1px solid var(--line); border-radius: 12px;
      background: var(--base); box-shadow: 0 4px 24px rgba(0,0,0,.2); font: 400 13px/18px var(--font); }
    .box[hidden] { display: none; }
    .box div { display: flex; align-items: center; gap: 8px; padding: 4px 0; }
    .box div > :last-child:not(:first-child) { margin-left: auto; font-variant-numeric: tabular-nums; }
    .box .title { padding: 0; font: 500 14px/20px var(--font); }
    .box p { margin: 0 0 6px; color: var(--muted); font-size: 12px; }
    .box i { width: 8px; height: 8px; border-radius: 50%; background: var(--color); }
    .manage .box button { width: 100%; margin-top: 8px; background: var(--fill); color: var(--text); }
    .manage .box button:hover { background: var(--fill-hover); }
    .manage svg { display: block; width: 18px; height: 18px; }
    .fact { padding: 4px 10px; border-radius: 8px; background: var(--fill); font-weight: 500; white-space: nowrap; }
    .fact small { margin-right: 6px; color: var(--muted); font-size: 11px; font-weight: 400; }
    .mixer { position: relative; display: grid; gap: 2px; margin: 4px 0 12px; }
    .stem { display: grid; grid-template-columns: var(--names) 1fr; height: var(--row, 56px); }
    .controls { display: flex; align-items: center; gap: 4px; min-width: 0; padding-right: 12px; }
    .controls .name { display: flex; flex: 1; align-items: center; gap: 6px; font-weight: 500; }
    .name svg { flex: none; width: 18px; height: 18px; fill: var(--color); }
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
    /* Before the stems are there: the same rows, lower by what the text and the button below them take, so
       the mixer is exactly as high. A made-up wave, which fills up while the song is split. */
    .preview { margin-bottom: 8px; }
    .preview .stem { height: calc(var(--row, 56px) - 12px); }
    .preview .wave { cursor: default; }
    .preview .controls > :not(.name) { opacity: .35; }
    .preview canvas { opacity: .3; }
    .preview canvas + canvas { position: absolute; inset: 0; opacity: 1; clip-path: inset(0 calc(100% - var(--done, 0%)) 0 0); transition: clip-path 1s linear; }
    .preview.busy canvas:first-child { animation: faint 1.2s ease-in-out infinite alternate; }
    .about > .muted { padding-left: 8px; }
    .ask { display: flex; align-items: center; gap: 16px; min-height: 40px; margin: 0 0 12px; }
    .ask > div { flex: 1; }
    .ask b { display: block; font-weight: 500; }
    .ask .error { margin: 0; color: var(--error); overflow-wrap: anywhere; }
    .steps { display: flex; flex-wrap: wrap; gap: 0 16px; }
    .steps span::before { content: '○ '; }
    .steps .past::before { content: '✓ '; }
    .steps .now { color: var(--text); font-weight: 500; }
    .steps .now::before { content: '● '; }
    @keyframes faint { to { opacity: .15; } }
    @media (prefers-reduced-motion: reduce) { .waiting canvas, .unknown canvas, .blank, .preview.busy canvas:first-child { animation: none; } .preview canvas + canvas { transition: none; } }
    .over { position: absolute; inset: 0 0 0 var(--names); pointer-events: none; }
    .over i { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--text); }
    .over b { position: absolute; top: -2px; padding: 0 6px; border-radius: 4px; background: var(--text); color: var(--text-inverse); font: 500 12px/18px var(--font); transform: translateX(-50%); }
    .over .hover { opacity: .5; }
    @container (max-width: 668px) { .mixer { --names: 166px; } .controls .extra { display: none; } .mixer:not(.preview) .name span, .foot .quality { display: none; } input[type=range] { width: 64px; } }
    /* On the video: see-through, in the player's white on black, and only what the mix needs. */
    :host(.moura-stems-overlay) {
      --base: #212121; --text: #fff; --text-inverse: #0f0f0f; --muted: #ddd; --fill: rgba(255,255,255,.16); --fill-hover: rgba(255,255,255,.28);
      --line: rgba(255,255,255,.25); --link: #3ea6ff; --error: #ff8a8a; --warning: #fbc02d; --warning-fill: rgba(251,192,45,.2); --good: #2ba640;
    }
    :host(.moura-stems-overlay) .panel { margin: 0; padding-bottom: 8px; background: rgba(0,0,0,.8); }
    :host(.moura-stems-overlay) .panel:has(.mixer) { --names: 232px; background: rgba(0,0,0,.55); text-shadow: 0 0 3px rgba(0,0,0,.8); }
    :host(.moura-stems-overlay) :is(.extra, .panel > .sponsor, .foot .sponsor, .foot .manage, .foot.about), :host(:not(.moura-stems-overlay)) .top { display: none; }
    .top { align-items: center; }
    .top svg { width: 24px; height: 24px; fill: #db61a2; }
    :host(.moura-stems-overlay) .mixer { margin-bottom: 4px; }
    :host(.moura-stems-overlay) :is(.fact, b, [aria-pressed=true]) { text-shadow: none; }
    :host(.moura-stems-overlay) .foot { min-height: 0; margin: 0; }
    :host(.moura-stems-overlay) .ask { margin-bottom: 0; }
    :host(.moura-stems-overlay) .preview { margin-bottom: 8px; }
    :host(.moura-stems-overlay) .preview .stem { height: max(22px, var(--row) - 12px); }
  `);

  const button = (label, onclick, className = 'pill') => el('button', { className, type: 'button', onclick }, label);

  /** What new splits are saved at, kept for every video. Nothing with a helper that can't choose. */
  const QUALITIES = { 96: 'About 3 MB per minute of music', 160: 'About 5 MB per minute of music' }; // kbps per stem: STEMS_KBPS in server.py
  const getQuality = () => (GM_getValue('quality', 96) in QUALITIES ? GM_getValue('quality', 96) : 96);
  function qualityView(label) {
    const choices = Object.keys(QUALITIES).map(Number).map((kbps) => {
      const choice = button(`${kbps} kbps`, () => { GM_setValue('quality', kbps); show(); }, '');
      choice.title = QUALITIES[kbps];
      return { kbps, choice };
    });
    const show = () => { for (const { kbps, choice } of choices) choice.setAttribute('aria-pressed', String(kbps === getQuality())); };
    show();
    return el('div', { className: 'quality', role: 'group', 'aria-label': label }, el('span', {}, label), choices.map(({ choice }) => choice));
  }

  const stemName = (stem) => el('span', { className: 'name', title: STEMS[stem].name }, svgIcon(STEMS[stem].icon), el('span', {}, STEMS[stem].name));

  // ---------------------------------------------------------------------------
  // Panel
  // ---------------------------------------------------------------------------

  let panel = null;

  class Panel {
    constructor(videoId) {
      this.videoId = videoId;
      this.splitterReady = GM_getValue('splitterReady', false); // from the last time, until the helper answers
      this.features = []; // the helper's
      this.cleanups = [];
      const { host, root } = createHost();
      this.host = host;
      this.facts = el('span');
      this.facts.style.cssText = 'display:flex;gap:8px';
      this.close = el('button', { className: 'icon', type: 'button', 'aria-label': 'Close stems', onclick: () => closePanel() }, icon('close'));
      // On the video, these are up here, so the mixer covers less of it.
      this.reset = button('Reset mix', () => this.resetMix(), '');
      this.reset.hidden = true;
      const heart = sponsorLink();
      heart.title = heart.textContent;
      heart.setAttribute('aria-label', heart.title);
      heart.className = 'icon'; // like the buttons next to it
      heart.replaceChildren(heart.querySelector('svg'));
      this.swap = el('button', { className: 'icon', type: 'button', onclick: () => { GM_setValue('onVideo', !this.onVideo); this.place(); } });
      this.body = el('div');
      this.footer = el('footer');
      this.footer.style.padding = '0';
      root.append(el('section', { className: 'panel', 'aria-label': 'Stems' },
        el('header', {}, el('h2', {}, 'Stems'), el('div', { className: 'manage top' }, this.reset, heart), this.facts, this.swap, this.close), this.body, this.footer, sponsorLink()));
      // With the mouse, focus shouldn't stay here, or YouTube's keys would stop working.
      root.addEventListener('pointerup', () => setTimeout(() => { if (root.activeElement?.matches('button, input[type=range]')) root.activeElement.blur(); }));
      // On the video, a click here isn't one on the video, which would pause it.
      for (const type of ['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend']) {
        host.addEventListener(type, (e) => { if (e.composedPath().includes(getPlayer())) e.stopPropagation(); });
      }
      this.fitted = new ResizeObserver(() => this.place()); // full screen too
      this.fitted.observe(host); // the captions stay above it
      if (getPlayer()) this.fitted.observe(getPlayer());
      this.place();
      this.load();
    }

    get gone() { return panel !== this; }

    /** Puts the panel under the video or on it, as chosen. The sound goes on. Called again and again, since YouTube builds its page in stages. */
    place() {
      const { host, swap } = this;
      const player = getPlayer();
      // In full screen, what's under the video can't be seen.
      const fullScreen = Boolean(player?.classList.contains('ytp-fullscreen'));
      const onVideo = fullScreen || GM_getValue('onVideo', false);
      if (onVideo !== this.onVideo) {
        this.onVideo = onVideo;
        host.classList.toggle(OVERLAY, onVideo);
        const label = onVideo ? 'Show under the video' : 'Show on the video';
        swap.replaceChildren(icon(onVideo ? 'under' : 'over'));
        swap.setAttribute('aria-label', label);
        swap.title = label;
      }
      swap.hidden = fullScreen;
      if (!onVideo) {
        host.style.cssText = '';
        const below = document.querySelector('ytd-watch-flexy #below');
        if (below && below.firstElementChild !== host) below.prepend(host);
        return;
      }
      if (!player) return;
      if (host.parentElement !== player) player.append(host);
      // Just above the progress bar, which sits higher in full screen.
      const area = player.getBoundingClientRect();
      const bar = player.querySelector('.ytp-progress-bar-container')?.getBoundingClientRect();
      let bottom = bar?.height ? area.bottom - bar.top + 12 : 72;
      // Full screen has YouTube's like, comment and share buttons on the right, which come and go. Where
      // the panel would reach them it goes above them, and stays there.
      const buttons = player.querySelector('.ytp-fullscreen-quick-actions');
      if (buttons && buttons !== this.buttons) this.fitted.observe(this.buttons = buttons);
      const box = buttons?.getBoundingClientRect();
      if (box?.height) this.taken = { player: area.width, left: box.left - area.left, bottom: area.bottom - box.top + 8 };
      if (fullScreen && this.taken?.player === area.width && this.taken.left < (area.width + Math.min(MAX_WIDTH, area.width)) / 2) {
        bottom = Math.max(bottom, this.taken.bottom);
      }
      host.style.bottom = `${bottom}px`;
      host.style.maxHeight = `${area.height - bottom - 12}px`;
      player.style.setProperty('--moura-stems-top', `${bottom + host.offsetHeight + 8}px`);
      host.style.setProperty('--row', `${Math.round(Math.max(28, Math.min(area.height * 0.06, 56)))}px`);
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
        const ask = this.body.querySelector('.ask');
        if (ask) setSkeleton(ask, true);
      }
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
        this.features = status.features;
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
      const seconds = getPlayer()?.querySelector('video')?.duration;
      if (!adShowing() && seconds > MAX_SECONDS) {
        return this.show(el('p', {}, `Only videos of up to ${MAX_SECONDS / 60} minutes can have stems.`));
      }
      const installs = !this.splitterReady && 'The first time, this also installs the splitter: about 1–2 GB, or up to 6 GB with an NVIDIA graphics card.';
      const [title, text] = error ? ['The song wasn’t split', el('div', { className: 'muted error', role: 'alert' }, error)]
        : seemsNotMusic(this.videoId) ? ['This doesn’t look like a song', installs || 'You can still split it.']
          : ['Mix this song your way', installs || 'Turn the vocals, drums, bass or music up, down or off.'];
      this.showPreview(title, text, button(error ? 'Try again' : 'Split this song', () => this.start(), 'pill primary'),
        'Free · Stays on your computer · Takes a few minutes', this.features.includes('stem-quality') && qualityView('Quality'));
    }

    /** The mixer to come, with a line of text and a button, and something small in the last row. Returns what can change. */
    showPreview(title, text, action, about, extra) {
      const rows = Object.entries(STEMS).map(([stem, { color }], i) => {
        const level = el('input', { type: 'range', value: 100 });
        level.style.setProperty('--level', '100%');
        const controls = el('div', { className: 'controls' }, stemName(stem),
          ...[el('button', { className: 'extra' }, icon('download')), el('button', {}, 'S'), el('button', {}, 'M'), level].map((node) => {
            node.setAttribute('aria-hidden', 'true');
            node.inert = true;
            return node;
          }));
        const wave = el('div', { className: 'wave' }, el('canvas'), el('canvas'));
        const row = el('div', { className: 'stem' }, controls, wave);
        row.style.setProperty('--color', color);
        return { row, waves: [...wave.children].map((canvas) => ({ canvas, color, peaks: madeUpPeaks(i) })) };
      });
      const mixer = el('div', { className: 'mixer preview' }, rows.map(({ row }) => row), el('div', { className: 'over' }));
      const heading = el('b', {}, title);
      const foot = el('div', { className: 'foot about' }, ...[el('div', { className: 'muted' }, about), extra, sponsorLink()].filter(Boolean));
      this.show(mixer, el('div', { className: 'ask' }, el('div', {}, heading, typeof text === 'string' ? el('div', { className: 'muted' }, text) : text), action));
      this.footer.replaceChildren(foot);
      const draw = () => { for (const { waves } of rows) waves.forEach(drawWave); };
      this.resized?.disconnect();
      this.resized = new ResizeObserver(draw);
      this.resized.observe(mixer);
      return { mixer, heading, about: foot.firstChild };
    }

    // --- Being made ---

    async start() {
      this.showProgress({ state: 'starting' });
      try {
        await this.follow(await helper.call('POST', '/jobs', { videoId: this.videoId, stems: { split: true, kbps: getQuality() } }));
      } catch (error) {
        if (!this.gone) this.showSources(error.message === 'unreachable' ? 'Lost contact with the helper on your computer.' : error.message);
      }
    }

    /** Shows where a job is, in the view it returned before, or a new one. */
    showProgress({ state, step, percent = 0 }, cancel = button('Cancel', () => {}), view = null) {
      if (!view) {
        view = this.showPreview('', 'You can keep watching.', cancel, '');
        view.mixer.setAttribute('role', 'progressbar');
        view.mixer.setAttribute('aria-label', 'Splitting the song');
        view.steps = { ...(!this.splitterReady && { install: 'Install the splitter' }), get: 'Get the song', split: 'Split', save: 'Save' };
      }
      const saving = state === 'processing' && percent > 0; // without any, it's still the song that's being finished
      const now = saving ? 'save' : state === 'splitting' || step === 'Starting the splitter' ? 'split'
        : !step || step.startsWith('Waiting') ? '' : step.includes('splitter') ? 'install' : 'get';
      const done = saving ? 100 : state === 'splitting' ? percent : 0;
      view.heading.textContent = saving ? 'Saving the stems…' : state === 'splitting' ? `Splitting the song · ${Math.floor(percent)}%` : `${step || 'Starting'}…`;
      view.mixer.classList.toggle('busy', !done || saving);
      view.mixer.style.setProperty('--done', `${done}%`);
      if (done) view.mixer.setAttribute('aria-valuenow', String(Math.floor(done)));
      if (now === 'install') view.steps = { install: 'Install the splitter', ...view.steps };
      const names = Object.keys(view.steps);
      view.about.className = 'muted steps';
      view.about.replaceChildren(...names.map((name, i) => el('span', { className: name === now ? 'now' : i < names.indexOf(now) ? 'past' : '' }, view.steps[name])));
      return view;
    }

    /** Shows a job's progress until it ends. It keeps going on the computer when the panel closes. */
    async follow(data) {
      const cancel = button('Cancel', () => {
        cancel.disabled = true;
        helper.call('DELETE', `/jobs/${data.id}`).catch(() => {});
      });
      let view = null;
      let misses = 0;
      while (!['done', 'error', 'cancelled'].includes(data.state)) {
        view = this.showProgress(data, cancel, view);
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
      this.stems = saved.stems;
      this.saved = saved;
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
        const found = { made: saved.made, ...await analyse(await this.fetchSketch(blob), saved.stems) };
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

    /** A tiny version of the stems for analyse(), since the browser would need gigabytes to decode a long song. */
    async fetchSketch(blob) {
      const { status, data } = await request('GET', `http://127.0.0.1:${setting.port}/stems/${this.videoId}/sketch`, {
        headers: { Authorization: `Bearer ${setting.token}` }, responseType: 'blob', timeout: 120000,
      });
      if (status === 200) return data.arrayBuffer();
      // Helpers before 2027-01-01.5 don't have it.
      if (!(this.video.duration < 600)) throw new Error('The song is too long for this helper.');
      return blob.arrayBuffer();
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
        this.reset.hidden = reset.hidden = this.stems.every((stem) => mix[stem].volume === 1 && !mix[stem].mute && !mix[stem].solo);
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
        const row = el('div', { className: 'stem' }, el('div', { className: 'controls' }, stemName(stem), save, solo, mute, slider), wave);
        row.style.setProperty('--color', color);
        rows[stem] = { row, slider, mute, solo, canvas, peaks: null, color };
      }

      const mixer = el('div', { className: 'mixer' }, this.stems.map((stem) => rows[stem].row), el('div', { className: 'over' }, ghost, head, ghostTime, time));
      // Asked in place: a second click does it, unless it's the end of a double click.
      let asked = 0;
      const ask = (sure) => {
        const label = sure ? 'Delete for good?' : 'Delete stems';
        asked = sure ? Date.now() : 0;
        remove.classList.toggle('sure', sure);
        remove.replaceChildren(sure ? label : icon('trash'));
        remove.setAttribute('aria-label', label);
        remove.title = sure ? '' : label;
      };
      const remove = button('', () => {
        if (!asked) {
          ask(true);
          setTimeout(() => ask(false), 4000);
        } else if (Date.now() - asked > 500) {
          this.deleteStems();
        }
      }, 'delete');
      ask(false);
      this.resetMix = () => { for (const stem of this.stems) change(stem, { volume: 1, mute: false, solo: false }); keep(); };
      const reset = button('Reset mix', this.resetMix, '');
      const all = button('Download all', () => this.saveAll(all), '');
      all.title = 'Save every stem as an MP3';
      const storage = this.saved && this.storageView(this.saved);
      const note = el('div', { className: 'muted' });
      this.mixer = mixer;
      mixer.classList.add('waiting'); // for the sound
      this.show(mixer);
      this.footer.replaceChildren(el('div', { className: 'foot' }, sponsorLink(), note, el('div', { className: 'manage' }, ...[reset, all, storage, remove].filter(Boolean))));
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

    /** A button with the size of this song's stems. It opens a box with each stem's, and the way to the folder. */
    storageView(saved) {
      const megabytes = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
      const box = el('div', { className: 'box', role: 'group', 'aria-label': 'This song’s stems', hidden: true });
      const toggle = button(`${formatSize(saved.size)} ▾`, () => open(box.hidden), '');
      toggle.title = 'Space used by this song’s stems';
      toggle.setAttribute('aria-expanded', 'false');
      const wrap = el('div', { className: 'storage' }, toggle, box);
      const open = (on) => {
        box.hidden = !on;
        toggle.setAttribute('aria-expanded', String(on));
        if (on && !box.firstChild) fill();
      };
      const fill = async () => {
        const values = saved.stems.map(() => el('span', {}, '…'));
        const title = el('div', { className: 'title' }, el('span', {}, 'This song’s stems'), el('span', {}, megabytes(saved.size)));
        const where = el('p', {}, `Saved on your computer${saved.kbps ? ` · ${saved.kbps} kbps` : ''}`);
        const lines = saved.stems.map((stem, i) => {
          const dot = el('i');
          dot.style.setProperty('--color', STEMS[stem].color);
          return el('div', {}, dot, STEMS[stem].name, values[i]);
        });
        box.replaceChildren(title, where, ...lines, button('Show in folder', () => this.showFolder(), ''),
          ...(this.features.includes('stem-quality') ? [qualityView('New splits at')] : []));
        try {
          const { features = [] } = await helper.check();
          if (!features.includes('stem-sizes')) {
            return void box.replaceChildren(title, where, el('p', {}, 'Update yt-dlp Helper to see the size of each stem and open the folder: run its install command again.'));
          }
          // Takes a few seconds for a long song, more than helper.call() waits.
          const { status, data } = await request('GET', `http://127.0.0.1:${setting.port}/stems/${this.videoId}/sizes`, {
            headers: { Authorization: `Bearer ${setting.token}` }, timeout: 60000,
          });
          if (status !== 200) throw new Error(data.error);
          const { sizes } = data;
          if (sizes) values.forEach((value, i) => { value.textContent = megabytes(sizes[i]); });
          else for (const line of lines) line.remove(); // the total is all there is
        } catch {
          box.replaceChildren(); // asked again next time
          open(false);
          toast('Couldn’t read the sizes of the stems.');
        }
      };
      const leave = (e) => {
        if (box.hidden || (e.type === 'keydown' ? e.key !== 'Escape' : e.composedPath().includes(wrap))) return;
        if (e.type === 'keydown') e.stopPropagation();
        open(false);
      };
      for (const type of ['pointerdown', 'keydown']) {
        document.addEventListener(type, leave, true);
        this.cleanups.push(() => document.removeEventListener(type, leave, true));
      }
      return wrap;
    }

    async showFolder() {
      try {
        await helper.call('POST', `/stems/${this.videoId}/reveal`);
      } catch (error) {
        toast(error.message === 'unreachable' ? 'Lost contact with the helper.' : error.message);
      }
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

    /** Every stem, in one folder. */
    async saveAll(control) {
      const label = control.textContent;
      control.disabled = true;
      control.textContent = 'Saving…';
      const job = {};
      try {
        const { features = [] } = await helper.check();
        if (!features.includes('all-stems')) { // an older helper saves them one by one
          for (const stem of this.stems) await this.saveStem(stem, control);
          return;
        }
        await helper.run(job, { videoId: this.videoId, stems: { save: 'all' } }, (data) => {
          Object.assign(job, data);
          if (data.percent) control.textContent = `Saving… ${Math.round(data.percent)}%`;
        });
        if (job.state === 'error') throw new Error(job.error);
        if (job.state === 'done') toast(`Saved all stems to “${job.file}” in your ${job.folder} folder`);
      } catch (error) {
        toast(`Couldn't save the stems. ${error.message === 'unreachable' ? 'Lost contact with the helper.' : error.message}`);
      } finally {
        control.disabled = false;
        control.textContent = label;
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
      this.saved = null;
      this.resized?.disconnect();
      this.opening = null;
      this.facts.replaceChildren();
      this.reset.hidden = true;
      this.footer.inert = false;
      for (const cleanup of this.cleanups.splice(0)) cleanup();
      this.player?.destroy();
      this.player = null;
    }

    destroy() {
      this.clean();
      this.fitted.disconnect();
      this.host.remove();
    }
  }

  /** A wave that only looks like one, for the stems that aren't there yet. Different for each row, and always the same. */
  function madeUpPeaks(row) {
    return Array.from({ length: 300 }, (_, i) => {
      const phrase = [0.75, Math.max(0, Math.sin(i * 0.07 + 1)) ** 0.5, 0.6, 0.95][row];
      const beat = [Math.abs(Math.sin(i * 0.9)), Math.abs(Math.sin(i * 1.3) * Math.cos(i * 0.31)), 0.7 + 0.3 * Math.sin(i * 0.5), i % 6 ? 0.25 / (i % 6) : 1][row];
      return 255 * Math.max(0.04, phrase * (0.25 + 0.6 * beat));
    });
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

  function closePanel() {
    if (!panel) return;
    const closing = panel;
    panel = null;
    closing.destroy();
  }

  // ---------------------------------------------------------------------------
  // Button in the row under the video
  // ---------------------------------------------------------------------------

  // On the video, the panel stays until it's closed. It makes way for ads and their Skip button, and for the videos that full screen shows when scrolling.
  document.head.append(el('style', { textContent: `
    #${BUTTON_ID} svg { fill: currentColor; }
    #movie_player > .${OVERLAY} { position: absolute; left: 12px; right: 12px; z-index: 58; max-width: ${MAX_WIDTH}px; margin: 0 auto; overflow: auto; border-radius: 12px; }
    #movie_player:has(> .${OVERLAY}) .iv-branding { display: none; } /* the channel's logo, which would be on top of it */
    #movie_player:not(.ad-showing, .ad-interrupting, .ytp-player-minimized):has(> .${OVERLAY}) .caption-window.ytp-caption-window-bottom { bottom: min(var(--moura-stems-top), 80%) !important; margin-bottom: 0 !important; }
    #movie_player:is(.ad-showing, .ad-interrupting, .ytp-player-minimized, .ytp-fullscreen-grid-active) > .${OVERLAY} { display: none; }
  ` }));

  const togglePanel = () => {
    if (panel) closePanel();
    else openPanel(getVideoId());
    update();
  };

  let currentId = null;
  function update() {
    const videoId = getVideoId();
    if (videoId !== currentId) {
      currentId = videoId;
      closePanel(); // it always starts closed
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
