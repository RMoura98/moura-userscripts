// ==UserScript==
// @name         TikTok Downloader – save videos and photos without a watermark
// @icon         https://www.google.com/s2/favicons?sz=64&domain=tiktok.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-26.2
// @description  Adds a Save button to TikTok's share buttons that saves the video without a watermark, or a post's photos. With a small free helper on your computer it also saves the best quality, clips, GIFs and audio.
// @match        https://www.tiktok.com/*
// @run-at       document-idle
// @noframes
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/dom.js#sha256=CbkWQmvNSp3Dg/5//xp0xRbqwYgx1Qj7xrcoi05dO5s=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/e0824ee824cf68bad5e71205556472c418c4b627/lib/format.js#sha256=L9x7+0V60x6xAwVHWRW131H82zmJwAe1ZuyQDVpP6Y0=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/net.js#sha256=o0xEUh3ciHBwCvaUD7vCBkWX4z65Cbqw4/ct2+VKU/g=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/page.js#sha256=NkVkfmdttBMY2s4XZP7n9bZCu69NCoq4VJlw5x7m7Fw=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/2d2e8e1e4943055bdfdb523fb35d164ca6afcee2/lib/download-helper.js#sha256=2bAzj8Jp+dyHxbFEqnfQE+As0nbOU726hcA5j+2C+Io=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/2d2e8e1e4943055bdfdb523fb35d164ca6afcee2/lib/download-dialog.js#sha256=SGmZYGm26KpKrYo6ImCMGXdgJ/yd1+W1q/HZovc/FVw=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/cut-editor.js#sha256=199uaaXxNErTocxDvvpiWes8C3GVFj2EKjc7QHcZSKk=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/2d2e8e1e4943055bdfdb523fb35d164ca6afcee2/lib/media-downloader.js#sha256=tKHkeH+89I9dQLFr7EaSK+rpK4El9VC6oFSs+hum+YQ=
// @grant        unsafeWindow
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/tiktok-downloader.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/tiktok-downloader.user.js
// ==/UserScript==

(function () {
  'use strict';

  const { el, svgIcon } = MouraDom;
  const { request } = MouraNet;
  const { watchPage } = MouraPage;
  const { BUSY_CSS, createDownloader } = MouraMedia;

  const SHARE = '[data-e2e="share-icon"]';
  // The full-screen viewer has its own row of small round share icons instead.
  const VIEWER_SHARE = '[data-e2e="browse-share-group"]';
  const VIEWER_ICON = '[data-e2e="video-share-embed"]';
  const BUTTON_CLASS = 'moura-tiktok-save';
  // A solid arrow into a tray, drawn on the same 48px grid as TikTok's icons.
  const ICON = 'M24 5a3 3 0 0 1 3 3v15.8l4.9-4.9a3 3 0 0 1 4.2 4.2l-10 10a3 3 0 0 1-4.2 0l-10-10a3 3 0 0 1 4.2-4.2l4.9 4.9V8a3 3 0 0 1 3-3Z' +
    'M11 38h26a3 3 0 1 1 0 6H11a3 3 0 1 1 0-6Z';

  // TikTok marks its dark theme on <html>, which the dialog can't see from its shadow root.
  GM_addStyle(`${BUSY_CSS}
    html { --mtd-base: #fff; --mtd-text: 22, 24, 35; --mtd-muted: rgba(22, 24, 35, .6); }
    html[data-theme="dark"] { --mtd-base: #252525; --mtd-text: 255, 255, 255; --mtd-muted: rgba(255, 255, 255, .6); }
    .${BUTTON_CLASS} { cursor: pointer; }
    /* TikTok's own CSS shows its icons, which would leave the arrow next to the spinner. */
    .${BUTTON_CLASS}.moura-busy svg { display: none !important; }
    .${BUTTON_CLASS}-round svg { display: block; border-radius: 50%; background: rgba(22, 24, 35, .75); }
    html[data-theme="dark"] .${BUTTON_CLASS}-round svg { background: rgba(255, 255, 255, .2); }
    /* TikTok darkens its buttons on hover from its own code, which a copy doesn't get. */
    .${BUTTON_CLASS}-circle:hover::after {
      content: ""; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;
      background: var(--tux-v2-color-ui-shape-neutral-4, rgba(0, 0, 0, .05));
    }
    /* The label TikTok shows above the viewer's icons. */
    .${BUTTON_CLASS}-round { position: relative; }
    .${BUTTON_CLASS}-label {
      position: absolute; z-index: 1; bottom: calc(100% + 10px); left: 50%; transform: translateX(-50%); display: none; padding: 8px;
      border-radius: 8px; background: rgba(84, 84, 84, .92); color: #fff; font: 600 16px/21px TikTokFont, Arial, Tahoma, sans-serif;
      white-space: nowrap; pointer-events: none;
    }
    .${BUTTON_CLASS}-label::after {
      content: ""; position: absolute; top: 100%; left: 50%; width: 16px; height: 8px; transform: translateX(-50%);
      background: inherit; clip-path: polygon(0 0, 100% 0, 50% 100%);
    }
    .${BUTTON_CLASS}-round:hover .${BUTTON_CLASS}-label, .${BUTTON_CLASS}-round:focus-visible .${BUTTON_CLASS}-label { display: block; }
    .${BUTTON_CLASS} .moura-spinner, .${BUTTON_CLASS}.moura-spinner { color: rgb(var(--mtd-text)); }
  `);

  // TikTok only gives its files to its own page, so everything is fetched from here. The last video
  // is kept, since the timeline's frames and the download itself use the same one.
  let last = { url: '', blob: null };
  async function fetchBlob(url) {
    if (last.url === url) return last.blob;
    // Videos need TikTok's cookie; the photos' servers don't take any.
    const credentials = /(^|\.)tiktok\.com$/.test(new URL(url).hostname) ? 'include' : 'omit';
    const response = await fetch(url, { credentials }).catch(() => null);
    const blob = response?.ok ? await response.blob() : null;
    if (!blob?.size || !/^(video|image)\//.test(blob.type)) throw new Error("Couldn't download the file. TikTok's links expire, so reload the page and try again.");
    last = { url, blob };
    return blob;
  }

  const downloader = createDownloader({
    site: 'TikTok',
    offers: 'The best quality, clips, GIFs and audio',
    version: '2026-12-25.3', // the first helper that saves through the browser: VERSION in server.py
    feature: 'files',
    getBlob: (file) => fetchBlob(file.url),
    async toMedia(video, audio, setting) {
      const { status, data } = await request('POST', `http://127.0.0.1:${setting.port}/files`, {
        headers: { Authorization: `Bearer ${setting.token}`, 'Content-Type': 'application/octet-stream' },
        body: await fetchBlob(video), timeout: 5 * 60000,
      });
      if (status !== 201) throw new Error(data.error || "The helper didn't take the video.");
      return { video: null, audio: null, file: data.id };
    },
    theme: `
    :host {
      --base: var(--mtd-base);
      --text: rgb(var(--mtd-text));
      --text-inverse: var(--mtd-base);
      --muted: var(--mtd-muted);
      --fill: rgba(var(--mtd-text), .06);
      --fill-hover: rgba(var(--mtd-text), .12);
      --line: rgba(var(--mtd-text), .12);
      --link: #fe2c55;
      --error: #fe2c55;
      --warning: #be8800;
      --warning-fill: rgba(190, 136, 0, .15);
      --good: #0be09b;
      --primary: #fe2c55;
      --primary-text: #fff;
      --progress: #fe2c55;
      --font: TikTokFont, Arial, Tahoma, sans-serif;
    }
    `,
  });

  // ---------------------------------------------------------------------------
  // The post
  // ---------------------------------------------------------------------------

  /** TikTok's own data for the post a button belongs to, from the React component around it. */
  function getItem(button) {
    // The button it was made from, as the page's own scripts see it: that's where React keeps its data.
    const native = button.closest(VIEWER_SHARE) ? VIEWER_ICON : SHARE;
    const shares = unsafeWindow.document.querySelectorAll(native);
    const share = shares[[...document.querySelectorAll(native)].indexOf(button.parentElement.querySelector(native))];
    let fiber = share?.[Object.keys(share).find((key) => key.startsWith('__reactFiber'))];
    for (let i = 0; fiber && i < 80; i++, fiber = fiber.return) {
      const item = fiber.memoizedProps?.item;
      if (item?.id && (item.video || item.imagePost)) return item;
    }
    throw new Error("Couldn't tell which post this is.");
  }

  function getFiles(button) {
    const item = getItem(button);
    const author = item.author?.uniqueId || item.author || 'tiktok';
    const name = `${author}_${item.id}`;
    const photos = item.imagePost?.images || [];
    if (photos.length) {
      return photos.map((photo, index) => ({ name: photos.length > 1 ? `${name}_${index + 1}` : name, url: photo.imageURL?.urlList?.[0] }));
    }

    const { video } = item;
    const versions = (video.bitrateInfo || []).map(({ CodecType, Bitrate, PlayAddr }) => ({
      height: Math.min(PlayAddr?.Width, PlayAddr?.Height), video: PlayAddr?.UrlList?.[0], audio: null,
      h264: /h264/i.test(CodecType), rate: Number(Bitrate) || Number(PlayAddr?.DataSize) || 0,
      bytes: Number(PlayAddr?.DataSize) || 0,
    })).filter((v) => v.height && v.video)
      // Best first. At the same size, H.264 needs no converting and plays everywhere.
      .sort((a, b) => b.height - a.height || b.h264 - a.h264 || b.rate - a.rate);
    const ready = versions.find((v) => v.h264)
      || { height: Math.min(video.width, video.height) || 0, video: video.playAddr, audio: null, h264: /h264/i.test(video.codecType || 'h264') };
    if (!ready.video) throw new Error("Couldn't find the video.");
    return [{
      name, url: ready.video, isVideo: true, thumbnail: video.cover, seconds: video.duration || 0, author, caption: item.desc || '',
      directHeight: ready.height, audio: null,
      versions: versions.length ? versions.filter((v, i) => versions.findIndex((other) => other.height === v.height) === i) : [ready],
    }];
  }

  /** Which photo is on screen, from 0; -1 when there's no telling. */
  function getSlide(button) {
    for (const slide of button.closest('article')?.querySelectorAll('.swiper-slide[data-swiper-slide-index]') || []) {
      const view = slide.closest('.swiper').getBoundingClientRect();
      const box = slide.getBoundingClientRect();
      const middle = box.left + box.width / 2;
      if (box.width && middle > view.left && middle < view.right) return Number(slide.dataset.swiperSlideIndex);
    }
    return -1;
  }

  // ---------------------------------------------------------------------------
  // The button
  // ---------------------------------------------------------------------------

  /** A copy of the Share button, so it has TikTok's own look, with another icon and label. */
  function buildButton(share) {
    const button = share.cloneNode(true);
    for (const node of [button, ...button.querySelectorAll('*')]) {
      for (const name of ['id', 'data-e2e', 'aria-label', 'aria-describedby', 'aria-expanded', 'aria-haspopup', 'aria-controls']) node.removeAttribute(name);
    }
    button.classList.add(BUTTON_CLASS);
    const native = button.querySelector('svg');
    const icon = svgIcon(ICON, { viewBox: '0 0 48 48', width: '24', height: '24', fill: 'currentColor', style: native.getAttribute('style') || '' });
    native.parentElement.classList.add('moura-spinner');
    button.querySelector('[class*="__overlay"]')?.remove(); // there when the Share button was copied mid-hover
    native.closest('button')?.parentElement.classList.add(`${BUTTON_CLASS}-circle`);
    native.replaceWith(icon);
    const label = button.querySelector('strong');
    if (label) label.textContent = 'Save';
    (button.querySelector('button') || button).setAttribute('aria-label', 'Download');
    return whenPressed(button);
  }

  /** The same for the full-screen viewer: one more round icon, without a label. */
  function buildRoundButton(native) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `${native.className} ${BUTTON_CLASS} ${BUTTON_CLASS}-round moura-spinner`;
    // Set here as well, since TikTok's classes are written for a link.
    const { width, height, margin } = getComputedStyle(native);
    Object.assign(button.style, { width, height, margin, padding: '0', border: '0', background: 'none', flex: 'none' });
    button.setAttribute('aria-label', 'Download');
    button.append(svgIcon(ICON, { viewBox: '-14 -14 76 76', width: '24', height: '24', fill: '#fff' }),
      el('span', { className: `${BUTTON_CLASS}-label` }, 'Download'));
    return whenPressed(button);
  }

  function whenPressed(button) {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      downloader.download(button, async () => getFiles(button), getItemSlide(button));
    });
    return button;
  }

  function getItemSlide(button) {
    // Which photo is on screen can't be read in the viewer, so it offers all of them.
    if (button.closest(VIEWER_SHARE)) return location.pathname.includes('/photo/') ? -1 : 0;
    return button.closest('article')?.querySelector('.swiper-slide[data-swiper-slide-index]') ? getSlide(button) : 0;
  }

  watchPage(() => {
    for (const share of document.querySelectorAll(SHARE)) {
      // Not until TikTok has drawn it: before that there's nothing to copy.
      if (share.querySelector('svg') && !share.parentElement.querySelector(`.${BUTTON_CLASS}`)) share.after(buildButton(share));
    }
    for (const group of document.querySelectorAll(VIEWER_SHARE)) {
      const native = group.querySelector(VIEWER_ICON);
      if (native && !group.querySelector(`.${BUTTON_CLASS}`)) group.prepend(buildRoundButton(native));
    }
  });
})();
