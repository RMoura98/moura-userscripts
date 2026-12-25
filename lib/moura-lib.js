// Shared helpers for the userscripts in https://github.com/RMoura98/moura-userscripts
// License: AGPL-3.0-or-later
//
// Scripts load this file with @require from a fixed commit plus its SHA-256, so a change here
// reaches a script only when that script's @require line is updated too.
// Scripts that call request() need "@grant GM_xmlhttpRequest" and a matching @connect.

// eslint-disable-next-line no-unused-vars, no-var
var MouraLib = (() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /** Builds an element node by node, since Trusted Types policies block innerHTML. */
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

  /** A 24x24 icon from an SVG path. Extra attributes go on the <svg>. */
  function svgIcon(d, attributes = {}) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, value);
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
    return svg;
  }

  function formatSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
    return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
  }

  /** 83 -> "1:23" */
  function formatTime(total) {
    const s = Math.round(total);
    const parts = s >= 3600 ? [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60] : [Math.floor(s / 60), s % 60];
    return parts.map((n, i) => (i ? String(n).padStart(2, '0') : n)).join(':');
  }

  /**
   * A cross-origin request without cookies. Resolves with { status, data } for any HTTP status
   * and rejects only when the server can't be reached. data is the parsed JSON, or {} when it
   * isn't JSON; with responseType 'blob' it's the file.
   */
  function request(method, url, { headers = {}, body, timeout = 20000, responseType } = {}) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method, url, timeout, anonymous: true,
        headers: { Accept: responseType ? '*/*' : 'application/json', ...headers },
        data: body,
        ...(responseType && { responseType }),
        onload: (res) => {
          let data = {};
          if (responseType) data = res.response;
          else try { data = JSON.parse(res.responseText) || {}; } catch { /* not JSON */ }
          resolve({ status: res.status, data });
        },
        onerror: () => reject(new Error('unreachable')),
        ontimeout: () => reject(new Error('unreachable')),
      });
    });
  }

  return { sleep, el, svgIcon, formatSize, formatTime, request };
})();
