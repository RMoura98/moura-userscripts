// ==UserScript==
// @name         Instagram Downloader – save photos, reels and carousels
// @icon         https://www.google.com/s2/favicons?sz=64&domain=instagram.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-25
// @description  Adds a Download button next to Save on Instagram posts and reels that saves the photo or video, or a whole carousel.
// @match        https://www.instagram.com/*
// @run-at       document-idle
// @noframes
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/f0d3e4c4ad2149802edfbe3e25930b584d756693/lib/moura-lib.js#sha256=+e2u4dy+7bL7mkFvB8ZCk3x+LIgVbmRi6anROASU/5o=
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @connect      cdninstagram.com
// @connect      fbcdn.net
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/instagram-downloader.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/instagram-downloader.user.js
// ==/UserScript==

(function () {
  'use strict';

  const { el, svgIcon, request, sleep } = MouraLib;

  const APP_ID = '936619743392459'; // Instagram's own public id for its website
  const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const POST_PATH = /\/(?:p|reels?|tv)\/([\w-]{5,})/;
  // The Save icon, empty and filled. Its shape is the same in every language, its label isn't.
  const SAVE_ICON = 'svg polygon[points="20 21 12 13.44 4 21 4 3 20 3 20 21"], svg path[d^="M20 22a.999.999"]';
  const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'video/mp4': 'mp4' };
  const DOWNLOAD_PATH = 'M12 3v12.5M6.5 10l5.5 5.5 5.5-5.5M4 21h16';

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
    .mid-menu, .mid-toast {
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
    .mid-toast {
      left: 50%; bottom: 24px; transform: translateX(-50%); padding: 12px 16px; border-radius: 8px;
      background: rgb(38, 38, 38); color: #fff;
    }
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
    const largest = (list) => [...(list || [])].sort((a, b) => b.width * b.height - a.width * a.height)[0]?.url;
    const files = items.map((item, index) => ({
      url: largest(item.video_versions) || largest(item.image_versions2?.candidates),
      name: [media.user?.username || 'instagram', code, items.length > 1 && index + 1].filter(Boolean).join('_'),
      isVideo: Boolean(item.video_versions?.length),
    }));
    return files;
  }

  async function save(file) {
    if (!file?.url) throw new Error("Couldn't find the file.");
    const { status, data } = await request('GET', file.url, { responseType: 'blob', timeout: 5 * 60000 });
    if (status !== 200 || !data?.size) throw new Error("Couldn't download the file.");
    // By the file's real type: Instagram also serves JPEGs from addresses that end in .png.
    const extension = EXTENSIONS[data.type.split(';')[0]] || (file.isVideo ? 'mp4' : 'jpg');
    const url = URL.createObjectURL(data);
    el('a', { href: url, download: `${file.name}.${extension}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // ---------------------------------------------------------------------------
  // Button and menu
  // ---------------------------------------------------------------------------

  function toast(text) {
    const node = el('div', { className: 'mid-toast', role: 'status' }, text);
    document.body.append(node);
    setTimeout(() => node.remove(), 5000);
  }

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
    for (const file of files) {
      await save(file);
      await sleep(300); // Chrome drops downloads that start at the same moment
    }
  });

  let closeMenu = () => {};

  function openMenu(button, files, slide) {
    closeMenu();
    const option = (text, chosen) => el('button', {
      type: 'button', role: 'menuitem', onclick: () => { closeMenu(); saveAll(button, chosen); },
    }, text);
    const current = files[slide];
    const menu = el('div', { className: 'mid-menu', role: 'menu' },
      current && option(`Download this ${current.isVideo ? 'video' : 'photo'}`, [current]),
      option(`Download all ${files.length}`, files));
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
    if (!code) return void toast("Couldn't tell which post this is.");
    const files = await busy(button, () => getPost(code));
    if (!files) return;
    if (files.length > 1) openMenu(button, files, slide);
    else saveAll(button, files);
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
