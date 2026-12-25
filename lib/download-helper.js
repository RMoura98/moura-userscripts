// Connection to the download helper on this computer (helpers/youtube-downloader).
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later
// Needs net.js, "@grant GM_xmlhttpRequest" and "@connect 127.0.0.1".

// eslint-disable-next-line no-unused-vars
var MouraHelper = (() => {
  'use strict';

  const { request } = MouraNet;

  const IS_WINDOWS = /^win/i.test(navigator.userAgentData?.platform || navigator.platform);
  const TERMINAL = IS_WINDOWS ? 'PowerShell' : 'Terminal';
  const HELPER_URL = 'https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/helpers/youtube-downloader';
  const INSTALL_COMMAND = IS_WINDOWS ? `irm ${HELPER_URL}/install.ps1 | iex` : `curl -fsSL ${HELPER_URL}/install.sh | bash`;
  const DEFAULT_PORT = 47823;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Versions look like "2026-12-24" or "2026-12-24.2".
  function isOlder(version, than) {
    const [a, b] = [version, than].map((v) => String(v || '').split(/[-.]/).map(Number));
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0);
    }
    return false;
  }

  // setting: { token, port }. version: the oldest helper version the script is happy with.
  function createHelper(setting, version) {
    async function call(method, path, body) {
      const { status, data } = await request(method, `http://127.0.0.1:${setting.port}${path}`, {
        headers: { Authorization: `Bearer ${setting.token}`, ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
        timeout: 6000,
      });
      if (status < 200 || status >= 300) {
        throw Object.assign(new Error(data.error || `The helper answered with an error (${status}).`), { status });
      }
      return data;
    }

    /** { ok, version, features, outdated }, or { problem: 'setup' | 'token' | 'offline' | 'missing' } */
    async function check() {
      if (!setting.token) return { problem: 'setup' };
      try {
        const status = await call('GET', '/status');
        return status.missing.length ? { problem: 'missing', missing: status.missing }
          : { ok: true, version: status.version, features: status.features || [], outdated: isOlder(status.version, version) };
      } catch (err) {
        return { problem: err.status === 401 ? 'token' : 'offline' };
      }
    }

    /** Starts a download and follows it to the end. update(changes) gets every progress report. */
    async function run(job, body, update) {
      let data = await call('POST', '/jobs', body);
      job.helperId = data.id;
      let misses = 0;
      while (!['done', 'error', 'cancelled'].includes(data.state)) {
        if (job.state === 'cancelled') return void (await call('DELETE', `/jobs/${job.helperId}`));
        await sleep(700);
        try {
          data = await call('GET', `/jobs/${job.helperId}`);
          misses = 0;
        } catch (err) {
          if (err.message !== 'unreachable' || ++misses >= 5) throw err;
          continue;
        }
        if (job.state !== 'cancelled') update(data);
      }
    }

    return { call, check, run };
  }

  return { TERMINAL, INSTALL_COMMAND, DEFAULT_PORT, createHelper };
})();
