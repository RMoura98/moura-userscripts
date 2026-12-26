// ==UserScript==
// @name         Instagram Downloader – save photos, reels and carousels
// @icon         https://www.google.com/s2/favicons?sz=64&domain=instagram.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-26.2
// @description  Adds a Download button next to Save on Instagram posts and reels that saves the photo or video, or a whole carousel. With a small free helper on your computer it also saves 1080p, clips, GIFs and audio.
// @match        https://www.instagram.com/*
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
  const { request } = MouraNet;
  const { watchPage } = MouraPage;
  const { BUSY_CSS, createDownloader } = MouraMedia;

  const APP_ID = '936619743392459'; // Instagram's own public id for its website
  const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const POST_PATH = /\/(?:p|reels?|tv)\/([\w-]{5,})/;
  // The Save icon, empty and filled. Its shape is the same in every language, its label isn't.
  const SAVE_ICON = 'svg polygon[points="20 21 12 13.44 4 21 4 3 20 3 20 21"], svg path[d^="M20 22a.999.999"]';
  const DOWNLOAD_PATH = 'M12 3v12.5M6.5 10l5.5 5.5 5.5-5.5M4 21h16';

  const downloader = createDownloader({
    site: 'Instagram',
    offers: '1080p, clips, GIFs and audio',
    version: '2026-12-25.3', // the first helper that saves through the browser: VERSION in server.py
    feature: 'instagram',
    toMedia: (video, audio) => ({ video, audio }), // the helper can open Instagram's addresses itself
    async getBlob(file) {
      const { status, data } = await request('GET', file.url, { responseType: 'blob', timeout: 5 * 60000 });
      if (status !== 200 || !data?.size) throw new Error("Couldn't download the file.");
      return data;
    },
    // Instagram's own colours, so it follows its light and dark themes.
    theme: `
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
    `,
  });

  GM_addStyle(`${BUSY_CSS}
    .mid-button {
      display: flex; width: 24px; height: 24px; padding: 0; border: 0; background: none;
      color: inherit; cursor: pointer; transition: transform .15s ease-out;
    }
    .mid-button:hover { transform: scale(1.05); } /* the same as Instagram's own icons */
    .mid-button:active { transform: scale(.95); }
    .mid-button svg { width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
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
    const sizeAt = (bandwidth) => ((Number(bandwidth) || 0) * (item.video_duration || 0)) / 8;
    const manifest = new DOMParser().parseFromString(item.video_dash_manifest || '', 'text/xml');
    const parts = [...manifest.querySelectorAll('Representation')].map((node) => ({
      url: node.querySelector('BaseURL')?.textContent.trim(),
      height: quality(Number(node.getAttribute('width')), Number(node.getAttribute('height'))),
      rate: Number(node.getAttribute('bandwidth')) || 0,
      bytes: Number(node.getAttribute('FBContentLength')) || sizeAt(node.getAttribute('bandwidth')),
    })).filter((part) => part.url).sort((a, b) => b.rate - a.rate);
    const sound = parts.find((part) => !part.height);
    const audio = sound?.url || null;
    const own = quality(direct.width, direct.height);
    const versions = new Map([[own, { height: own, video: direct.url, audio: null, h264: true, bytes: sizeAt(direct.bandwidth) }]]);
    for (const { url, height, bytes } of parts) {
      if (height >= 360 && !versions.has(height)) versions.set(height, { height, video: url, audio, h264: false, bytes });
    }
    return { directHeight: own, audio, audioBytes: sound?.bytes || 0, versions: [...versions.values()].sort((a, b) => b.height - a.height) };
  }

  // ---------------------------------------------------------------------------
  // The button
  // ---------------------------------------------------------------------------

  function onDownload(event) {
    event.preventDefault();
    event.stopPropagation();
    const button = event.currentTarget;
    downloader.download(button, async () => {
      const code = getCode(button);
      if (!code) throw new Error("Couldn't tell which post this is.");
      return getPost(code);
    }, getSlide(button));
  }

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
      const button = el('button', { className: 'mid-button moura-spinner', type: 'button', title: 'Download', 'aria-label': 'Download', onclick: onDownload },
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

  watchPage(addButtons);
})();
