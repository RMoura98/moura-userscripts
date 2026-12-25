// Cross-origin requests, and saving files through the browser.
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later
// request() needs "@grant GM_xmlhttpRequest" and a matching @connect.

// eslint-disable-next-line no-unused-vars
var MouraNet = (() => {
  'use strict';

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

  /** Hands a Blob to the browser's downloads. */
  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  return { request, saveBlob };
})();
