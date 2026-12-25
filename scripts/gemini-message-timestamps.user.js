// ==UserScript==
// @name         Gemini Message Timestamps – see when each message was sent
// @icon         https://www.google.com/s2/favicons?sz=64&domain=gemini.google.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-25
// @description  Shows the date and time of each message in Gemini chats, under your message and next to the reply's buttons, taken from the chat data Gemini already loads.
// @match        https://gemini.google.com/*
// @run-at       document-start
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/page.js#sha256=NkVkfmdttBMY2s4XZP7n9bZCu69NCoq4VJlw5x7m7Fw=
// @grant        none
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/gemini-message-timestamps.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/gemini-message-timestamps.user.js
// ==/UserScript==

// Runs at document-start so it can listen to the request that loads a chat, before Gemini sends it.

(function () {
  'use strict';

  const { oncePerFrame } = MouraPage;

  const PREFIX = 'moura-gts';
  const LOAD_CHAT_RPC = 'hNvQHb'; // the batchexecute call that returns a chat's turns

  /** Turn id (as used in the page, without "r_") -> Date. */
  const times = new Map();

  // ---------------------------------------------------------------------------
  // Read times from the chat data
  // ---------------------------------------------------------------------------

  // Each turn in the response looks like [[convId, "r_<id>"], [...], query, reply, [seconds, nanos], ...].
  function readTurns(text) {
    for (const line of text.split('\n')) {
      if (!line.includes('wrb.fr') || !line.includes(LOAD_CHAT_RPC)) continue;
      let rows;
      try { rows = JSON.parse(line); } catch { continue; }
      for (const row of rows) {
        if (row?.[0] !== 'wrb.fr' || row[1] !== LOAD_CHAT_RPC || typeof row[2] !== 'string') continue;
        let data;
        try { data = JSON.parse(row[2]); } catch { continue; }
        for (const turn of data?.[0] || []) {
          const id = turn?.[0]?.[1];
          const stamp = turn?.[4];
          if (typeof id === 'string' && Array.isArray(stamp) && typeof stamp[0] === 'number') {
            times.set(id.replace(/^r_/, ''), new Date(stamp[0] * 1000 + Math.floor((stamp[1] || 0) / 1e6)));
          }
        }
      }
    }
    schedule();
  }

  // Watch Gemini's responses (it has used both fetch and XMLHttpRequest) without changing them.
  const isChatLoad = (url) => String(url).includes(`rpcids=${LOAD_CHAT_RPC}`);
  const safeRead = (text) => {
    try { readTurns(text); } catch (err) { console.warn('[Gemini Message Timestamps]', err); }
  };

  const originalFetch = window.fetch;
  window.fetch = function (input) {
    const promise = originalFetch.apply(this, arguments);
    const url = typeof input === 'string' ? input : input?.url;
    if (isChatLoad(url)) promise.then((res) => res.clone().text().then(safeRead)).catch(() => {});
    return promise;
  };

  const { open, send } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (method, url) {
    this[`${PREFIX}Url`] = String(url);
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    if (isChatLoad(this[`${PREFIX}Url`])) this.addEventListener('load', () => safeRead(this.responseText));
    return send.apply(this, arguments);
  };

  // ---------------------------------------------------------------------------
  // Show them
  // ---------------------------------------------------------------------------

  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  function label(date) {
    const now = new Date();
    const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (sameDay(date, now)) return time;
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (sameDay(date, yesterday)) return `Yesterday ${time}`;
    const opts = { day: 'numeric', month: 'short' };
    if (date.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    return `${date.toLocaleDateString([], opts)}, ${time}`;
  }

  function stampEl(date, where) {
    const el = document.createElement('div');
    el.className = `${PREFIX} ${PREFIX}-${where}`;
    el.textContent = label(date);
    el.title = date.toLocaleString([], { dateStyle: 'full', timeStyle: 'medium' });
    return el;
  }

  function decorate(container) {
    const id = container.id;
    if (!id) return;
    let date = times.get(id);
    if (!date) {
      // A turn that wasn't in the loaded chat data was just sent in this tab: it's from now.
      if (!container.hasAttribute(`data-${PREFIX}-seen`)) {
        container.setAttribute(`data-${PREFIX}-seen`, '');
        if (!loadingChat) times.set(id, (date = new Date()));
      }
      if (!date) return;
    }
    // Drop stamps left over from another turn when Gemini reuses the element.
    const key = String(date.getTime());
    if (container.getAttribute(`data-${PREFIX}`) !== key) {
      container.querySelectorAll(`.${PREFIX}`).forEach((el) => el.remove());
      container.setAttribute(`data-${PREFIX}`, key);
    }
    // Under your message, on its own line.
    const query = container.querySelector('user-query');
    if (query && !query.querySelector(`.${PREFIX}-query`)) query.appendChild(stampEl(date, 'query'));
    // At the end of the reply's action row (thumbs, copy...), which Gemini adds once the reply is done.
    const actions = container.querySelector('message-actions .actions-container-v2');
    if (actions && !actions.querySelector(`.${PREFIX}-reply`)) actions.appendChild(stampEl(date, 'reply'));
  }

  // Containers that appear while a chat is being opened belong to that chat's data, not to new messages.
  let loadingChat = true;
  let settle = null;
  function chatChanged() {
    loadingChat = true;
    clearTimeout(settle);
    settle = setTimeout(() => { loadingChat = false; }, 4000);
  }

  const schedule = oncePerFrame(() => document.querySelectorAll('.conversation-container[id]').forEach(decorate));

  function start() {
    const style = document.createElement('style');
    style.textContent = `
      .${PREFIX} {
        font: 12px/16px var(--gem-sys-typography-type-scale--body-s-font-family, 'Google Sans', Roboto, sans-serif);
        color: var(--gem-sys-color--on-surface-variant, #9aa0a6);
        opacity: 0.8; user-select: none;
      }
      user-query { flex-wrap: wrap; }
      .${PREFIX}-query { flex-basis: 100%; text-align: right; margin: 4px 4px 0 0; }
      .${PREFIX}-reply { margin: 0 4px 0 auto; align-self: center; }
    `;
    document.head.appendChild(style);
    chatChanged();
    let path = location.pathname;
    new MutationObserver(() => {
      if (location.pathname !== path) { path = location.pathname; chatChanged(); }
      schedule();
    }).observe(document.body, { childList: true, subtree: true });
    schedule();
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
