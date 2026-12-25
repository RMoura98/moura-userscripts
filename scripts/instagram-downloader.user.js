// ==UserScript==
// @name         Instagram Downloader – save photos, reels and carousels
// @icon         https://www.google.com/s2/favicons?sz=64&domain=instagram.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-25.1
// @description  Adds a Download button next to Save on Instagram posts and reels that saves the photo or video, or a whole carousel. With a small free helper on your computer it also saves 1080p, clips, GIFs and audio.
// @match        https://www.instagram.com/*
// @run-at       document-idle
// @noframes
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/dom.js#sha256=CbkWQmvNSp3Dg/5//xp0xRbqwYgx1Qj7xrcoi05dO5s=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/format.js#sha256=UcCV7V8fqHdyIhv3Wzswx/zBJct6m49SAQvS3Mg+VE0=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/net.js#sha256=o0xEUh3ciHBwCvaUD7vCBkWX4z65Cbqw4/ct2+VKU/g=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/download-helper.js#sha256=6QdCGd0uRnqY25VyYLqlkmC7PsKkaMVtr3xPMR27Q8k=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/download-dialog.js#sha256=Usq5RLp50kKfdKp9/yQkCFa+IywhzHBdScXBOO0TC/w=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/cut-editor.js#sha256=199uaaXxNErTocxDvvpiWes8C3GVFj2EKjc7QHcZSKk=
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @connect      cdninstagram.com
// @connect      fbcdn.net
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/instagram-downloader.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/instagram-downloader.user.js
// ==/UserScript==

(function () {
  'use strict';

  const { el, svgIcon } = MouraDom;
  const { formatMoment, formatTime } = MouraFormat;
  const { request, saveBlob } = MouraNet;
  const { DEFAULT_PORT, createHelper } = MouraHelper;
  const { ICONS, RUNNING, createUi, chip, tokenField, drawProgress } = MouraDialog;
  const { GIF_MAX_SECONDS, readCut, cutEditor } = MouraCut;

  const APP_ID = '936619743392459'; // Instagram's own public id for its website
  const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const POST_PATH = /\/(?:p|reels?|tv)\/([\w-]{5,})/;
  // The Save icon, empty and filled. Its shape is the same in every language, its label isn't.
  const SAVE_ICON = 'svg polygon[points="20 21 12 13.44 4 21 4 3 20 3 20 21"], svg path[d^="M20 22a.999.999"]';
  const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'video/mp4': 'mp4' };
  const DOWNLOAD_PATH = 'M12 3v12.5M6.5 10l5.5 5.5 5.5-5.5M4 21h16';
  const HELPER_VERSION = '2026-12-25'; // the oldest helper that knows Instagram: VERSION in server.py
  const GIF_WIDTHS = { Small: 320, Medium: 480, Large: 640 };
  const NO_HELPER = {
    offline: "The helper isn't running.", token: "The helper's token doesn't match.",
    missing: 'The helper is missing a program.', outdated: 'The helper needs an update.',
  };

  const setting = {
    get token() { return String(GM_getValue('helperToken', '')).trim(); },
    get port() { return Number(GM_getValue('helperPort', DEFAULT_PORT)) || DEFAULT_PORT; },
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const localHelper = createHelper(setting, HELPER_VERSION);

  /** The helper's state, where one that's too old for Instagram counts as a problem. */
  async function checkHelper() {
    const state = await localHelper.check();
    return state.ok && !state.features.includes('instagram') ? { problem: 'outdated' } : state;
  }

  // Instagram's own colours, so the dialog follows its light and dark themes.
  const { createHost, toast, problemView, updateNotice } = createUi(`${MouraCut.css}
    :host {
      --base: rgb(var(--ig-elevated-background, 255, 255, 255));
      --text: rgb(var(--ig-primary-text, 12, 16, 20));
      --text-inverse: rgb(var(--ig-elevated-background, 255, 255, 255));
      --muted: rgb(var(--ig-secondary-text, 106, 113, 122));
      --fill: rgba(var(--ig-primary-text, 12, 16, 20), .05);
      --fill-hover: rgba(var(--ig-primary-text, 12, 16, 20), .1);
      --line: rgb(var(--ig-separator, 219, 223, 228));
      --link: rgb(var(--ig-primary-button, 74, 93, 249));
      --error: rgb(var(--ig-error-or-destructive, 237, 73, 86));
      --warning: #be8800;
      --warning-fill: rgba(190, 136, 0, .15);
      --good: rgb(var(--ig-success, 88, 195, 34));
      --primary: var(--link);
      --primary-text: #fff;
      --progress: var(--link);
      --font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    }
    dialog { border-radius: 16px; }
    .pill { border-radius: 8px; }
    .thumb { width: 72px; }
    footer { padding-bottom: 16px; }
    .toast { left: 50%; transform: translateX(-50%); }
  `);

  GM_addStyle(`
    .mid-button {
      display: flex; width: 24px; height: 24px; padding: 0; border: 0; background: none;
      color: inherit; cursor: pointer; transition: transform .15s ease-out;
    }
    .mid-button:hover { transform: scale(1.05); } /* the same as Instagram's own icons */
    .mid-button:active { transform: scale(.95); }
    .mid-button svg { width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .mid-button.mid-busy { pointer-events: none; }
    .mid-button.mid-busy svg { display: none; }
    .mid-button.mid-busy::after {
      content: ""; box-sizing: border-box; width: 20px; height: 20px; margin: 2px; border-radius: 50%;
      border: 2px solid currentColor; border-top-color: transparent; animation: mid-spin .8s linear infinite;
    }
    @keyframes mid-spin { to { transform: rotate(1turn); } }
    .mid-menu {
      position: fixed; z-index: 9999; font: 400 14px/18px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    }
    .mid-menu {
      min-width: 180px; padding: 8px; border-radius: 16px; background: rgb(var(--ig-elevated-background, 255, 255, 255));
      color: rgb(var(--ig-primary-text, 0, 0, 0)); box-shadow: 0 4px 12px rgba(0, 0, 0, .15);
    }
    .mid-menu button {
      display: block; width: 100%; padding: 12px; border: 0; border-radius: 8px; background: none;
      color: inherit; font: inherit; text-align: start; cursor: pointer;
    }
    .mid-menu button:hover, .mid-menu button:focus-visible { background: rgba(128, 128, 128, .15); outline: none; }
  `);

  // ---------------------------------------------------------------------------
  // Finding the post and its files
  // ---------------------------------------------------------------------------

  /** The post's short code: from its date link in the feed, otherwise from the address. */
  function getCode(button) {
    const article = button.closest('article');
    const link = [...(article?.querySelectorAll('a[href] time') || [])]
      .map((time) => time.closest('a').getAttribute('href').match(POST_PATH))
      .find(Boolean);
    return (link || location.pathname.match(POST_PATH))?.[1] || null;
  }

  /** Which slide of a carousel is on screen, from 0. */
  function getSlide(button) {
    const scope = button.closest('article') || button.closest('[role="dialog"]') || document.querySelector('main');
    for (const item of scope?.querySelectorAll('ul > li[style*="translateX"]') || []) {
      let frame = item.parentElement; // the list itself is 1px wide; the frame around it isn't
      while (frame.offsetWidth < 100 && frame.parentElement) frame = frame.parentElement;
      const view = frame.getBoundingClientRect();
      const box = item.getBoundingClientRect();
      const middle = box.left + box.width / 2;
      if (box.width < 100 || middle < view.left || middle > view.right) continue;
      return Math.round(parseFloat(item.style.transform.slice('translateX('.length)) / box.width);
    }
    return 0;
  }

  /** The video that takes up most of the screen, for "Now" in the cut editor. */
  function getPlayer() {
    const seen = (video) => {
      const box = video.getBoundingClientRect();
      const span = (from, to, size) => Math.max(0, Math.min(to, size) - Math.max(from, 0));
      return span(box.left, box.right, innerWidth) * span(box.top, box.bottom, innerHeight);
    };
    return [...document.querySelectorAll('video')].sort((a, b) => seen(b) - seen(a))[0] || null;
  }

  async function getPost(code) {
    let id = 0n;
    for (const letter of code.slice(0, 11)) id = id * 64n + BigInt(CODE_ALPHABET.indexOf(letter));
    const response = await fetch(`${location.origin}/api/v1/media/${id}/info/`, { headers: { 'X-IG-App-ID': APP_ID } });
    const media = response.ok && (await response.json().catch(() => null))?.items?.[0];
    if (!media) throw new Error(response.status === 429 ? 'Instagram is limiting requests. Try again later.' : "Couldn't get this post.");
    const items = media.carousel_media?.length ? media.carousel_media : [media];
    return items.map((item, index) => {
      const name = [media.user?.username || 'instagram', code, items.length > 1 && index + 1].filter(Boolean).join('_');
      const [image] = largestFirst(item.image_versions2?.candidates);
      const [direct] = largestFirst(item.video_versions);
      if (!direct) return { name, url: image?.url };
      return {
        name, url: direct.url, isVideo: true, thumbnail: image?.url, seconds: item.video_duration || 0,
        author: media.user?.username || '', caption: media.caption?.text || '', ...readVersions(item, direct),
      };
    });
  }

  const largestFirst = (list) => [...(list || [])].sort((a, b) => b.width * b.height - a.width * a.height);

  /**
   * Every quality of a video. Instagram has one ready-made file, and keeps the others, usually
   * including the best, as separate video and audio for the helper to join.
   */
  function readVersions(item, direct) {
    const quality = (width, height) => Math.min(width, height);
    const manifest = new DOMParser().parseFromString(item.video_dash_manifest || '', 'text/xml');
    const parts = [...manifest.querySelectorAll('Representation')].map((node) => ({
      url: node.querySelector('BaseURL')?.textContent.trim(),
      height: quality(Number(node.getAttribute('width')), Number(node.getAttribute('height'))),
      rate: Number(node.getAttribute('bandwidth')) || 0,
    })).filter((part) => part.url).sort((a, b) => b.rate - a.rate);
    const audio = parts.find((part) => !part.height)?.url || null;
    const own = quality(direct.width, direct.height);
    const versions = new Map([[own, { height: own, video: direct.url, audio: null, h264: true }]]);
    for (const { url, height } of parts) {
      if (height >= 360 && !versions.has(height)) versions.set(height, { height, video: url, audio, h264: false });
    }
    return { directHeight: own, audio, versions: [...versions.values()].sort((a, b) => b.height - a.height) };
  }

  // ---------------------------------------------------------------------------
  // Saving
  // ---------------------------------------------------------------------------

  async function getBlob(url) {
    const { status, data } = await request('GET', url, { responseType: 'blob', timeout: 5 * 60000 });
    if (status !== 200 || !data?.size) throw new Error("Couldn't download the file.");
    return data;
  }

  /** Through the browser, as the ready-made file. */
  async function saveDirectly(file) {
    if (!file?.url) throw new Error("Couldn't find the file.");
    const data = await getBlob(file.url);
    // By the file's real type: Instagram also serves JPEGs from addresses that end in .png.
    const extension = EXTENSIONS[data.type.split(';')[0]] || (file.isVideo ? 'mp4' : 'jpg');
    saveBlob(data, `${file.name}.${extension}`);
  }

  /** What the helper needs to make the chosen file. cut: { start, end } or null. */
  function helperBody(file, { kind, height, audio, gifWidth }, cut) {
    const version = file.versions.find((v) => v.height === height) || file.versions[0];
    const ready = { video: file.url, audio: file.audio, h264: true };
    const { video, audio: sound, h264 } = kind === 'video' ? version : ready;
    return {
      media: { name: file.name, video, audio: sound, h264 },
      duration: file.seconds || null,
      ...cut,
      ...(kind === 'gif' ? { gif: gifWidth } : kind === 'audio' ? { audio } : { height: version.height }),
    };
  }

  /** Saves in the best quality there is a way to get. Returns a note for the user, if there's one. */
  async function saveBest(file) {
    let problem = '';
    if (file.isVideo && setting.token && file.versions[0].height > file.directHeight) {
      const state = await checkHelper();
      problem = NO_HELPER[state.problem] || '';
      if (!problem) {
        const job = { state: 'starting' };
        try {
          await localHelper.run(job, helperBody(file, { kind: 'video', height: file.versions[0].height }, null), (changes) => Object.assign(job, changes));
        } catch (error) {
          job.error = error.message === 'unreachable' ? 'Lost contact with the helper.' : error.message;
        }
        if (job.state === 'done') return `Saved to ${job.folder} in ${file.versions[0].height}p.`;
        problem = job.error || "The helper couldn't save it.";
      }
    }
    await saveDirectly(file);
    return problem && `Saved in ${file.directHeight}p instead. ${problem}`;
  }

  // ---------------------------------------------------------------------------
  // Menu
  // ---------------------------------------------------------------------------

  async function busy(button, work) {
    button.classList.add('mid-busy');
    try {
      return await work();
    } catch (error) {
      toast(error.message === 'unreachable' ? "Couldn't download the file." : error.message);
      return null;
    } finally {
      button.classList.remove('mid-busy');
    }
  }

  const saveAll = (button, files) => busy(button, async () => {
    const notes = new Set();
    for (const file of files) {
      notes.add(await saveBest(file));
      await sleep(300); // Chrome drops downloads that start at the same moment
    }
    notes.delete('');
    if (notes.size) toast([...notes].join(' '));
  });

  let closeMenu = () => {};

  function openMenu(button, files, slide, player) {
    closeMenu();
    const option = (text, chosen) => el('button', {
      type: 'button', role: 'menuitem', onclick: () => { closeMenu(); saveAll(button, chosen); },
    }, text);
    const current = files[slide];
    const menu = el('div', { className: 'mid-menu', role: 'menu' },
      current && option(`Download ${files.length > 1 ? 'this ' : ''}${current.isVideo ? 'video' : 'photo'}`, [current]),
      files.length > 1 && option(`Download all ${files.length}`, files),
      current?.isVideo && el('button', {
        type: 'button', role: 'menuitem', onclick: () => { closeMenu(); openDialog(current, player); },
      }, 'More options…'));
    document.body.append(menu);
    const box = button.getBoundingClientRect();
    const top = box.top - menu.offsetHeight - 8;
    menu.style.left = `${Math.max(8, Math.min(box.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${top >= 8 ? top : box.bottom + 8}px`;
    const listening = new AbortController();
    closeMenu = () => { listening.abort(); menu.remove(); closeMenu = () => {}; };
    const options = { capture: true, signal: listening.signal };
    addEventListener('pointerdown', (e) => { if (!menu.contains(e.target)) closeMenu(); }, options);
    addEventListener('scroll', () => closeMenu(), options);
    addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation(); // or Instagram would close the post too
      closeMenu();
    }, options);
  }

  async function onDownload(event) {
    event.preventDefault();
    event.stopPropagation();
    const button = event.currentTarget;
    const code = getCode(button);
    const slide = getSlide(button);
    const player = getPlayer();
    if (!code) return void toast("Couldn't tell which post this is.");
    const files = await busy(button, () => getPost(code));
    if (!files) return;
    if (files.length > 1 || files[0].isVideo) openMenu(button, files, slide, player);
    else saveAll(button, files);
  }

  // ---------------------------------------------------------------------------
  // Options dialog: quality, clips, GIFs and audio, all made by the helper
  // ---------------------------------------------------------------------------

  /** Frames from across the video for the cut timeline, taken from its ready-made file. */
  async function readFrames(file) {
    const url = URL.createObjectURL(await getBlob(file.url));
    const video = el('video', { muted: true, preload: 'auto', src: url });
    const event = (name) => new Promise((resolve, reject) => {
      video.addEventListener(name, resolve, { once: true });
      video.addEventListener('error', reject, { once: true });
      setTimeout(reject, 10000);
    });
    try {
      await event('loadeddata');
      const ratio = video.videoWidth / video.videoHeight;
      const frames = [];
      const count = 18;
      for (let i = 0; i < count; i++) {
        const seeked = event('seeked');
        video.currentTime = ((i + 0.5) / count) * video.duration;
        await seeked;
        const frame = el('canvas', { width: Math.round(120 * ratio), height: 120 });
        frame.getContext('2d').drawImage(video, 0, 0, frame.width, frame.height);
        frames.push(frame);
      }
      return {
        ratio,
        draw(node, time, duration) {
          const frame = frames[Math.max(0, Math.min(count - 1, Math.floor((time / duration) * count)))];
          const copy = el('canvas', { width: frame.width, height: frame.height });
          copy.getContext('2d').drawImage(frame, 0, 0);
          copy.style.cssText = 'display:block;width:100%;height:100%';
          node.replaceChildren(copy);
        },
      };
    } finally {
      video.removeAttribute('src');
      URL.revokeObjectURL(url);
    }
  }

  const jobs = new Map(); // file name -> its latest download, which goes on when the dialog is closed
  const cuts = new Map(); // file name -> the times as typed
  let dialog = null;

  function openDialog(file, player) {
    if (!dialog) dialog = new OptionsDialog(file, player);
  }

  function updateJob(job, changes) {
    Object.assign(job, changes);
    if (dialog?.file.name === job.name) return dialog.renderFooter();
    if (job.state === 'done') toast(`Saved to ${job.folder}`);
    if (job.state === 'error') toast(`Couldn't save the video. ${job.error}`);
  }

  function startJob(file, body) {
    const job = { name: file.name, state: 'starting', percent: 0 };
    jobs.set(file.name, job);
    updateJob(job, {});
    localHelper.run(job, body, (changes) => updateJob(job, changes)).catch((error) => {
      if (job.state === 'cancelled') return;
      updateJob(job, { state: 'error', error: error.message === 'unreachable' ? 'Lost contact with the helper on your computer.' : error.message });
    });
  }

  class OptionsDialog {
    constructor(file, player) {
      this.file = file;
      this.player = player;
      this.helper = null; // null while checking, then { ok } or { problem }
      this.kind = GM_getValue('kind', 'video');
      this.audio = GM_getValue('audio', 'mp3');
      this.gifWidth = GM_getValue('gifWidth', 480);
      const wanted = GM_getValue('height', 1080);
      this.height = (file.versions.find((v) => v.height <= wanted) || file.versions[file.versions.length - 1]).height;
      if (!cuts.has(file.name)) cuts.set(file.name, { on: false, from: '', until: '', gif: { from: '', until: '' } });

      const { host, root } = createHost();
      this.host = host;
      this.root = root;
      this.body = el('div', { className: 'body' });
      this.footer = el('footer');
      this.element = el('dialog', { 'aria-label': 'Download options', tabIndex: -1, onclose: () => this.destroy() },
        el('header', {}, el('h2', {}, 'Download'),
          el('button', { className: 'icon', type: 'button', title: 'Close', 'aria-label': 'Close', onclick: () => this.element.close() }, svgIcon(ICONS.close))),
        el('div', { className: 'video' },
          el('div', { className: 'thumb' }, file.thumbnail && el('img', { src: file.thumbnail, alt: '' }), file.seconds > 0 && el('span', {}, formatTime(file.seconds))),
          el('div', {}, el('div', { className: 'title' }, file.caption || 'Instagram video'), el('div', { className: 'muted' }, file.author))),
        this.body, this.footer);
      // Only a press that starts and ends on the backdrop closes it.
      let pressedOutside = false;
      this.element.addEventListener('pointerdown', (e) => { pressedOutside = e.target === this.element; });
      this.element.addEventListener('click', (e) => { if (pressedOutside && e.target === this.element) this.element.close(); });
      root.append(this.element);
      this.render();
      this.element.showModal();
      this.element.focus(); // otherwise the close icon gets the focus ring
      this.checkHelper();
    }

    destroy() {
      this.host.remove();
      if (dialog === this) dialog = null;
    }

    async checkHelper() {
      this.helper = null;
      this.render();
      const state = await checkHelper();
      if (dialog !== this) return;
      this.helper = state;
      this.render();
      if (state.ok && !this.storyboard) this.loadFrames();
    }

    async loadFrames() {
      this.storyboard = await readFrames(this.file).catch(() => null); // the timeline works without them
      if (dialog === this && this.storyboard && this.cutting && !this.root.activeElement?.matches('input')) this.render();
    }

    get cut() { return cuts.get(this.file.name); }

    get cutting() { return this.kind === 'gif' || this.cut.on; }

    get times() { return this.kind === 'gif' ? this.cut.gif : this.cut; }

    readCut() {
      return this.cutting ? readCut(this.times, this.file.seconds, this.kind === 'gif') : null;
    }

    render() {
      const { helper } = this;
      const views = {
        outdated: () => [updateNotice()],
        missing: () => problemView(helper, ''),
      };
      this.body.replaceChildren(...(!helper ? [el('p', { className: 'muted' }, 'Connecting to the helper…')]
        : helper.ok ? this.optionsView()
          : (views[helper.problem] || (() => [
            ...problemView(helper, '1080p, clips, GIFs and audio are made on your computer with ffmpeg, by the same helper as YouTube Downloader.'),
            tokenField(setting, () => this.checkHelper()),
          ]))()));
      this.renderFooter();
    }

    optionsView() {
      const pick = (key, value) => () => {
        this[key] = value;
        this.cutError = '';
        GM_setValue(key, value);
        this.render();
      };
      const chips = (...nodes) => el('div', { className: 'chips' }, nodes.flat());
      const label = (...text) => el('div', { className: 'label' }, text);
      const nodes = [chips(
        chip('Video', this.kind === 'video', pick('kind', 'video'), '', 'video'),
        chip('Audio', this.kind === 'audio', pick('kind', 'audio'), '', 'audio'),
        chip('GIF', this.kind === 'gif', pick('kind', 'gif'), '', 'gif'))];
      if (this.kind === 'gif') {
        return [...nodes, label('Size'), chips(Object.entries(GIF_WIDTHS).map(([name, width]) => chip(name, width === this.gifWidth, pick('gifWidth', width), `${width}px`))),
          label('Clip ', el('span', { className: 'muted' }, `up to ${GIF_MAX_SECONDS} seconds`)), ...this.cutEditor()];
      }
      if (this.kind === 'audio') {
        nodes.push(label('Format'), chips(chip('MP3', this.audio === 'mp3', pick('audio', 'mp3')), chip('M4A', this.audio === 'm4a', pick('audio', 'm4a'))));
      } else {
        nodes.push(label('Quality'), chips(this.file.versions.map((v) => chip(`${v.height}p`, v.height === this.height, pick('height', v.height)))));
      }
      nodes.push(el('label', { className: 'switch' }, el('div', { className: 'label' }, 'Cut'),
        el('input', { type: 'checkbox', role: 'switch', checked: this.cut.on, onchange: (e) => {
          const byKeyboard = e.target.matches(':focus-visible');
          this.cut.on = !this.cut.on;
          this.cutError = '';
          this.render();
          // The view was rebuilt, so keep keyboard focus on the switch.
          if (byKeyboard) this.body.querySelector('.switch input')?.focus();
        } })));
      return this.cut.on ? [...nodes, ...this.cutEditor()] : nodes;
    }

    cutEditor() {
      const { player } = this;
      return cutEditor({
        video: { seconds: this.file.seconds, storyboard: this.storyboard },
        cut: this.times,
        gif: this.kind === 'gif',
        now: player && (() => player.currentTime || 0),
        onchange: () => {
          this.updateStartButton();
          if (!this.cutError) return;
          this.cutError = '';
          this.renderFooter();
        },
      });
    }

    updateStartButton() {
      if (!this.startButton) return;
      const name = this.kind === 'gif' ? `GIF ${this.gifWidth}px` : this.kind === 'audio' ? this.audio.toUpperCase() : `MP4 ${this.height}p`;
      let length = '';
      try {
        const cut = this.readCut();
        const end = cut?.end ?? this.file.seconds;
        if (cut && end) length = ` · ${formatMoment(end - (cut.start || 0))}`;
      } catch { /* times still being typed */ }
      this.startButton.textContent = `${this.startButton.dataset.verb} ${name}${length}`;
    }

    renderFooter() {
      this.startButton = null;
      const { file } = this;
      const button = (text, onclick, primary) => el('button', { className: primary ? 'pill primary' : 'pill', type: 'button', onclick }, text);
      const wide = (...buttons) => el('div', { className: 'wide' }, buttons);
      const job = jobs.get(file.name);
      if (job && RUNNING.includes(job.state)) {
        this.progress = drawProgress(this.footer, this.progress, job, button('Cancel', () => {
          updateJob(job, { state: 'cancelled' });
          if (job.helperId) localHelper.call('DELETE', `/jobs/${job.helperId}`).catch(() => {});
        }));
        return;
      }
      if (job?.state === 'done') {
        this.footer.replaceChildren(el('p', { className: 'muted', role: 'status' }, `Saved to ${job.folder}`), wide(
          button('Download again', () => { jobs.delete(file.name); this.renderFooter(); }),
          button('Show file', () => localHelper.call('POST', `/jobs/${job.helperId}/reveal`).catch((error) => {
            updateJob(job, { state: 'error', error: error.status ? error.message : 'Lost contact with the helper on your computer.' });
          }), true)));
        return;
      }
      if (!this.helper?.ok) {
        // Without the helper there's still the ready-made file.
        this.footer.replaceChildren(...(this.helper ? [wide(button(`Download in ${file.directHeight}p without the helper`, () => {
          this.element.close();
          saveDirectly(file).catch((error) => toast(error.message === 'unreachable' ? "Couldn't download the file." : error.message));
        }))] : []));
        return;
      }
      const start = button('', () => {
        try {
          startJob(file, helperBody(file, this, this.readCut()));
        } catch (error) {
          this.cutError = error.message;
          this.renderFooter();
        }
      }, true);
      start.dataset.verb = job?.state === 'error' ? 'Try again:' : 'Download';
      this.startButton = start;
      this.updateStartButton();
      const error = this.cutError || (job?.state === 'error' && job.error);
      this.footer.replaceChildren(...(error ? [el('p', { className: 'error', role: 'alert' }, error)] : []), wide(start));
    }
  }

  GM_registerMenuCommand('Set helper port', () => {
    const port = prompt("The helper's port. Only change it if you changed it in the helper's config.", String(setting.port));
    if (port !== null) GM_setValue('helperPort', port.trim());
  });

  // ---------------------------------------------------------------------------
  // The button
  // ---------------------------------------------------------------------------

  function addButtons() {
    for (const shape of document.querySelectorAll(SAVE_ICON)) {
      // The Save button's cell: in a row under posts (a <section>), in a column next to reels.
      let cell = shape.closest('svg');
      let isColumn = false;
      while (cell && cell.parentElement !== document.body) {
        const parent = cell.parentElement;
        if (!parent) { cell = null; break; }
        if (parent.tagName === 'SECTION') break;
        if (parent.children.length >= 4 && getComputedStyle(parent).flexDirection === 'column') { isColumn = true; break; }
        cell = parent;
      }
      if (!cell || cell.parentElement === document.body || cell.offsetWidth > 60) continue;
      if (cell.parentElement.querySelector('.mid-button')) continue;
      const button = el('button', { className: 'mid-button', type: 'button', title: 'Download', 'aria-label': 'Download', onclick: onDownload },
        svgIcon(DOWNLOAD_PATH));
      if (isColumn) {
        button.style.margin = getComputedStyle(cell).margin;
        cell.before(button);
      } else {
        // Inline, since Instagram rewrites the class names here. Its Save button can have
        // padding of its own, which counts towards the 12px between the icons.
        const gap = Math.max(0, 12 - (cell.offsetWidth - 24) / 2);
        Object.assign(cell.style, { display: 'flex', alignItems: 'center', justifyContent: 'flex-end' });
        button.style.marginInlineEnd = `${gap}px`;
        cell.prepend(button);
      }
    }
  }

  let timer = 0;
  new MutationObserver(() => {
    timer ||= setTimeout(() => { timer = 0; addButtons(); }, 200);
  }).observe(document.body, { childList: true, subtree: true });
  addButtons();
})();
