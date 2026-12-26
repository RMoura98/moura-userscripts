// The downloaders' menu, options dialog and saving, for sites whose page gives away the files.
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later
// Needs dom.js, format.js, net.js, download-helper.js, download-dialog.js and cut-editor.js, their
// grants, and "@grant" for GM_getValue and GM_registerMenuCommand.

// eslint-disable-next-line no-unused-vars
var MouraMedia = (() => {
  'use strict';

  const { el, svgIcon } = MouraDom;
  const { formatMoment, formatSize, formatTime } = MouraFormat;
  const { saveBlob } = MouraNet;
  const { DEFAULT_PORT, createHelper } = MouraHelper;
  const { ICONS, RUNNING, createUi, chip, drawProgress, setSkeleton, sponsorLink } = MouraDialog;
  const { GIF_MAX_SECONDS, readCut, cutEditor } = MouraCut;

  const GIF_WIDTHS = { Small: 320, Medium: 480, Large: 640 };
  // How much a version usually grows when the helper converts it to H.264, which needs more room for
  // the same look. Measured with the helper's settings: mostly 2 to 3 times, depending on the video.
  const CONVERTED_GROWTH = 2.5;
  const MP3_RATE = 245000; // bits per second, about what the helper's MP3s have
  const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'video/mp4': 'mp4' };
  const NO_HELPER = {
    offline: "The helper isn't running.", token: "The helper's token doesn't match.",
    missing: 'The helper is missing a program.', outdated: 'The helper needs an update.',
  };
  const MENU_CSS = `
    .menu {
      position: fixed; z-index: 9999; min-width: 180px; padding: 8px; border-radius: 16px;
      background: var(--base); color: var(--text); font: 400 14px/18px var(--font); box-shadow: 0 4px 12px rgba(0, 0, 0, .15);
    }
    .menu button { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding: 12px; border-radius: 8px; text-align: start; }
    .menu svg { flex: none; width: 16px; height: 16px; fill: var(--warning); }
    .menu button:hover, .menu button:focus-visible { background: var(--fill); outline: none; }
    dialog { border-radius: 16px; }
    .pill { border-radius: 8px; }
    .thumb { width: 72px; }
    .toast { left: 50%; transform: translateX(-50%); }
  `;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const explain = (error) => (error.message === 'unreachable' ? "Couldn't download the file." : error.message);

  /** The video that takes up most of the screen, for "Now" in the cut editor. */
  function getPlayer() {
    const seen = (video) => {
      const box = video.getBoundingClientRect();
      const span = (from, to, size) => Math.max(0, Math.min(to, size) - Math.max(from, 0));
      return span(box.left, box.right, innerWidth) * span(box.top, box.bottom, innerHeight);
    };
    return [...document.querySelectorAll('video')].sort((a, b) => seen(b) - seen(a))[0] || null;
  }

  /**
   * site: its name. theme: a ":host { ... }" rule. offers: what the helper adds, for the setup text.
   * version: the helper with everything the site uses; older ones get a notice. feature: what a helper must have to work at all.
   * getBlob(file): a file's ready-made version. toMedia(video, audio): turns the addresses of a version
   * into what the helper gets, at once or as a promise.
   *
   * Files are { name, url } for photos. Videos add isVideo, thumbnail, seconds, author, caption,
   * directHeight (of the ready-made file at url), audio (address of separate sound, or null), and
   * versions: [{ height, video, audio, h264, bytes }], best first. bytes, and audioBytes on the file for
   * separate sound, are only for showing sizes and can be missing.
   */
  function createDownloader({ site, theme, offers, version, feature, getBlob, toMedia }) {
    const setting = {
      get token() { return String(GM_getValue('helperToken', '')).trim(); },
      get port() { return Number(GM_getValue('helperPort', DEFAULT_PORT)) || DEFAULT_PORT; },
    };
    const localHelper = createHelper(`${site} Downloader`, setting, version);
    const ui = createUi(MouraCut.css + MENU_CSS + theme);

    /** The helper's state, where one that's too old for this site counts as a problem. */
    const suits = (state) => (state.ok && !state.features.includes(feature) ? { problem: 'outdated' } : state);

    // -------------------------------------------------------------------------
    // Saving
    // -------------------------------------------------------------------------

    /** Through the browser, as the ready-made file. */
    async function saveDirectly(file) {
      if (!file?.url) throw new Error("Couldn't find the file.");
      const data = await getBlob(file);
      // By the file's real type, since addresses can end in the wrong extension.
      const extension = EXTENSIONS[data.type.split(';')[0]] || (file.isVideo ? 'mp4' : 'jpg');
      saveBlob(data, `${file.name}.${extension}`);
    }

    /** What the helper needs to make the chosen file. cut: { start, end } or null. */
    function helperBody(file, { kind, height, audio, gifWidth }, cut) {
      const chosen = file.versions.find((v) => v.height === height) || file.versions[0];
      const media = kind === 'video' ? chosen : { video: file.url, audio: file.audio, h264: true };
      return {
        media: { name: file.name, video: media.video, audio: media.audio, h264: media.h264 },
        duration: file.seconds || null,
        ...cut,
        ...(kind === 'gif' ? { gif: gifWidth } : kind === 'audio' ? { audio } : { height: chosen.height }),
      };
    }

    async function run(job, body, update) {
      update({ step: 'Getting the video' });
      const media = { ...body.media, ...(await toMedia(body.media.video, body.media.audio, setting)) };
      if (job.state !== 'cancelled') await localHelper.run(job, { ...body, media }, update);
    }

    /** Saves in the best quality there is a way to get. Returns a note for the user, if there's one. */
    async function saveBest(file) {
      let problem = '';
      if (file.isVideo && setting.token && file.versions[0].height > file.directHeight) {
        const state = suits(await localHelper.check());
        problem = NO_HELPER[state.problem] || '';
        if (!problem) {
          const job = { state: 'starting' };
          try {
            await run(job, helperBody(file, { kind: 'video', height: file.versions[0].height }, null), (changes) => Object.assign(job, changes));
          } catch (error) {
            job.error = error.message === 'unreachable' ? 'Lost contact with the helper.' : error.message;
          }
          if (job.state === 'cancelled' || (job.state === 'done' && job.browser)) return ''; // the browser shows it
          if (job.state === 'done') return `Saved to ${job.folder} in ${file.versions[0].height}p.`;
          problem = job.error || "The helper couldn't save it.";
        }
      }
      await saveDirectly(file);
      return problem && `Saved in ${file.directHeight}p instead. ${problem}`;
    }

    // -------------------------------------------------------------------------
    // Menu
    // -------------------------------------------------------------------------

    async function busy(button, work) {
      button.classList.add('moura-busy');
      try {
        return await work();
      } catch (error) {
        ui.toast(explain(error));
        return null;
      } finally {
        button.classList.remove('moura-busy');
      }
    }

    const saveAll = (button, files) => busy(button, async () => {
      const notes = new Set();
      for (const file of files) {
        notes.add(await saveBest(file));
        await sleep(300); // Chrome drops downloads that start at the same moment
      }
      notes.delete('');
      if (notes.size) ui.toast([...notes].join(' '));
    });

    /** Adds a warning sign when the helper needs attention. The dialog the option opens says what to do. */
    async function markProblem(option) {
      if (!setting.token) return; // never set up, which is fine: it's optional
      const state = suits(await localHelper.check());
      const problem = NO_HELPER[state.outdated ? 'outdated' : state.problem];
      if (!problem) return;
      option.append(svgIcon(ICONS.warning));
      option.title = problem;
      option.setAttribute('aria-label', `${option.textContent} ${problem}`);
    }

    let closeMenu = () => {};

    function openMenu(button, files, slide, player) {
      closeMenu();
      const option = (text, act) => el('button', { type: 'button', role: 'menuitem', onclick: () => { closeMenu(); act(); } }, text);
      const current = files[slide];
      const more = current?.isVideo && option('More options…', () => openDialog(current, player));
      if (more) markProblem(more);
      const menu = el('div', { className: 'menu', role: 'menu' },
        current && option(`Download ${files.length > 1 ? 'this ' : ''}${current.isVideo ? 'video' : 'photo'}`, () => saveAll(button, [current])),
        files.length > 1 && option(`Download all ${files.length}`, () => saveAll(button, files)),
        more);
      const { host, root } = ui.createHost();
      root.append(menu);
      const box = button.getBoundingClientRect();
      const top = box.top - menu.offsetHeight - 8;
      menu.style.left = `${Math.max(8, Math.min(box.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8))}px`;
      menu.style.top = `${top >= 8 ? top : box.bottom + 8}px`;
      const listening = new AbortController();
      closeMenu = () => { listening.abort(); host.remove(); closeMenu = () => {}; };
      const options = { capture: true, signal: listening.signal };
      addEventListener('pointerdown', (e) => { if (e.target !== host) closeMenu(); }, options);
      addEventListener('scroll', () => closeMenu(), options);
      addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation(); // or the site would close the post too
        closeMenu();
      }, options);
    }

    /** For the button's click. getFiles: a promise of the post's files. slide: the one on screen, from 0; -1 if unknown. */
    async function download(button, getFiles, slide = 0) {
      const player = getPlayer();
      const files = await busy(button, getFiles);
      if (!files) return;
      if (files.length > 1 || files[0].isVideo) openMenu(button, files, slide, player);
      else saveAll(button, files);
    }

    // -------------------------------------------------------------------------
    // Options dialog: quality, clips, GIFs and audio, all made by the helper
    // -------------------------------------------------------------------------

    /** Frames from across the video for the cut timeline, taken from its ready-made file. */
    async function readFrames(file) {
      const url = URL.createObjectURL(await getBlob(file));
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
      if (job.state === 'done' && !job.browser) ui.toast(`Saved to ${job.folder}`);
      if (job.state === 'error') ui.toast(`Couldn't save the video. ${job.error}`);
    }

    function startJob(file, body) {
      const job = { name: file.name, state: 'starting', percent: 0 };
      jobs.set(file.name, job);
      updateJob(job, {});
      run(job, body, (changes) => updateJob(job, changes)).catch((error) => {
        if (job.state === 'cancelled') return;
        updateJob(job, { state: 'error', error: error.message === 'unreachable' ? 'Lost contact with the helper on your computer.' : error.message });
      });
    }

    class OptionsDialog {
      constructor(file, player) {
        this.file = file;
        this.player = player;
        const { state, known } = localHelper.expect();
        this.helper = suits(state); // { ok } or { problem }: the expected one until the helper answers
        this.loading = !known || !this.helper.ok; // shows a skeleton of that view
        this.kind = GM_getValue('kind', 'video');
        this.audio = GM_getValue('audio', 'mp3');
        this.gifWidth = GM_getValue('gifWidth', 480);
        const wanted = GM_getValue('height', 1080);
        this.height = (file.versions.find((v) => v.height <= wanted) || file.versions[file.versions.length - 1]).height;
        if (!cuts.has(file.name)) cuts.set(file.name, { on: false, from: '', until: '', gif: { from: '', until: '' } });

        const { host, root } = ui.createHost();
        this.host = host;
        this.root = root;
        this.body = el('div', { className: 'body' });
        this.footer = el('footer');
        this.element = el('dialog', { 'aria-label': 'Download options', tabIndex: -1, onclose: () => this.destroy() },
          el('header', {}, el('h2', {}, 'Download'),
            el('button', { className: 'icon', type: 'button', title: 'Close', 'aria-label': 'Close', onclick: () => this.element.close() }, svgIcon(ICONS.close))),
          el('div', { className: 'video' },
            el('div', { className: 'thumb' }, file.thumbnail && el('img', { src: file.thumbnail, alt: '' }), file.seconds > 0 && el('span', {}, formatTime(file.seconds))),
            el('div', {}, el('div', { className: 'title' }, file.caption || `${site} video`), el('div', { className: 'muted' }, file.author))),
          this.body, this.footer, sponsorLink());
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
        this.stopWatching?.();
        this.host.remove();
        if (dialog === this) dialog = null;
      }

      async checkHelper() {
        this.setHelper(await localHelper.check());
      }

      setHelper(state) {
        if (dialog !== this) return;
        this.stopWatching?.();
        const helper = suits(state);
        const same = !this.loading && JSON.stringify(helper) === JSON.stringify(this.helper);
        this.helper = helper;
        this.loading = false;
        if (!same) this.render(); // it would take the focus from a field
        if (this.helper.ok && !this.storyboard) this.loadFrames();
        if (!this.helper.ok || this.helper.outdated) {
          this.stopWatching = localHelper.whenChanged(state, (next) => this.setHelper(next));
        }
      }

      async loadFrames() {
        this.storyboard = await readFrames(this.file).catch(() => null); // the timeline works without them
        const show = () => { if (dialog === this && this.storyboard && this.cutting) this.render(); };
        // Not while a time is being typed: that would take the focus away.
        const typing = this.root.activeElement?.matches('.time input') && this.root.activeElement;
        if (typing) typing.addEventListener('blur', () => setTimeout(show), { once: true });
        else show();
      }

      get cut() { return cuts.get(this.file.name); }

      get cutting() { return this.kind === 'gif' || this.cut.on; }

      get times() { return this.kind === 'gif' ? this.cut.gif : this.cut; }

      readCut() {
        return this.cutting ? readCut(this.times, this.file.seconds, this.kind === 'gif') : null;
      }

      render() {
        const { helper } = this;
        setSkeleton(this.body, this.loading);
        // An older helper still works, so the notice only sits above the options.
        this.body.replaceChildren(...(helper.ok ? [...(helper.outdated ? [ui.updateNotice()] : []), ...this.optionsView()]
          : helper.problem === 'outdated' ? [ui.updateNotice()]
            : ui.problemView(helper, {
              first: `${offers} are made on your computer with ffmpeg, by a small free helper.`,
              connect: localHelper.connect,
              done: () => {
                this.loading = true;
                this.render();
                this.checkHelper();
              },
              setting,
            })));
        this.renderFooter();
      }

      /** A size that follows the cut while you type. "~" marks an estimate. */
      sizeLabel(bytes, estimate = false) {
        if (!(bytes > 0)) return '';
        const node = el('span');
        this.sizes.push({ node, bytes, estimate });
        return node;
      }

      versionSize({ bytes, h264 }) {
        return bytes > 0 && this.sizeLabel(h264 ? bytes : bytes * CONVERTED_GROWTH + (this.file.audioBytes || 0), !h264);
      }

      updateSizes() {
        const { seconds } = this.file;
        let share = 1;
        try {
          const cut = seconds && this.readCut();
          if (cut) share = ((cut.end ?? seconds) - (cut.start ?? 0)) / seconds;
        } catch { /* times still being typed: keep showing the full size */ }
        for (const { node, bytes, estimate } of this.sizes) {
          node.textContent = `${estimate || share < 1 ? '~' : ''}${formatSize(bytes * share)}`;
        }
      }

      optionsView() {
        this.sizes = [];
        const nodes = this.optionNodes();
        this.updateSizes();
        return nodes;
      }

      optionNodes() {
        const pick = (key, value) => () => {
          this[key] = value;
          this.cutError = '';
          GM_setValue(key, value);
          this.render();
        };
        const chips = (...nodes) => el('div', { className: 'chips' }, nodes.flat());
        const label = (...text) => el('div', { className: 'label' }, text);
        const nodes = [chips(
          chip('Video', this.kind === 'video', pick('kind', 'video'), '', ICONS.video),
          chip('Audio', this.kind === 'audio', pick('kind', 'audio'), '', ICONS.audio),
          chip('GIF', this.kind === 'gif', pick('kind', 'gif'), '', ICONS.gif))];
        if (this.kind === 'gif') {
          return [...nodes, label('Size'), chips(Object.entries(GIF_WIDTHS).map(([name, width]) => chip(name, width === this.gifWidth, pick('gifWidth', width), `${width}px`))),
            label('Clip ', el('span', { className: 'muted' }, `up to ${GIF_MAX_SECONDS} seconds`)), ...this.cutEditor()];
        }
        if (this.kind === 'audio') {
          nodes.push(label('Format'), chips(
            chip('MP3', this.audio === 'mp3', pick('audio', 'mp3'), this.sizeLabel((this.file.seconds * MP3_RATE) / 8, true)),
            chip('M4A', this.audio === 'm4a', pick('audio', 'm4a'), this.sizeLabel(this.file.audioBytes))));
        } else {
          nodes.push(label('Quality'), chips(this.file.versions.map((v) => chip(`${v.height}p`, v.height === this.height, pick('height', v.height), this.versionSize(v)))));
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
            this.updateSizes();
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
        setSkeleton(this.footer, this.loading && !job);
        if (job && RUNNING.includes(job.state)) {
          this.progress = drawProgress(this.footer, this.progress, job, button('Cancel', () => {
            updateJob(job, { state: 'cancelled' });
            if (job.helperId) localHelper.call('DELETE', `/jobs/${job.helperId}`).catch(() => {});
          }));
          return;
        }
        if (job?.state === 'done') {
          this.footer.replaceChildren(el('p', { className: 'muted', role: 'status' },
            job.browser ? "Saved with your browser's downloads." : `Saved to ${job.folder}`), wide(
            button('Download again', () => { jobs.delete(file.name); this.renderFooter(); }),
            !job.browser && button('Show file', () => localHelper.call('POST', `/jobs/${job.helperId}/reveal`).catch((error) => {
              updateJob(job, { state: 'error', error: error.status ? error.message : 'Lost contact with the helper on your computer.' });
            }), true)));
          return;
        }
        if (!this.helper.ok) {
          // Without the helper there's still the ready-made file.
          this.footer.replaceChildren(wide(button(`Download in ${file.directHeight}p without the helper`, () => {
            this.element.close();
            saveDirectly(file).catch((error) => ui.toast(explain(error)));
          })));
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

    return { download };
  }

  /** The look of the button while it works: a spinner in place of its icon. */
  const BUSY_CSS = `
    .moura-busy { pointer-events: none; }
    .moura-busy svg { display: none; }
    .moura-busy .moura-spinner, .moura-busy.moura-spinner { display: flex; align-items: center; justify-content: center; }
    .moura-busy .moura-spinner::after, .moura-busy.moura-spinner::after {
      content: ""; box-sizing: border-box; width: 20px; height: 20px; border-radius: 50%;
      border: 2px solid currentColor; border-top-color: transparent; animation: moura-spin .8s linear infinite;
    }
    @keyframes moura-spin { to { transform: rotate(1turn); } }
  `;

  return { BUSY_CSS, createDownloader };
})();
