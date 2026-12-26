// Connection to yt-dlp Helper on this computer (helpers/yt-dlp-helper).
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later
// Needs net.js, "@grant GM_getValue", "@grant GM_setValue", "@grant GM_xmlhttpRequest" and "@connect 127.0.0.1".

// eslint-disable-next-line no-unused-vars
var MouraHelper = (() => {
  'use strict';

  const { request } = MouraNet;

  const IS_WINDOWS = /^win/i.test(navigator.userAgentData?.platform || navigator.platform);
  const TERMINAL = IS_WINDOWS ? 'PowerShell' : 'Terminal';
  const HELPER_URL = 'https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/helpers/yt-dlp-helper';
  const INSTALL_COMMAND = IS_WINDOWS ? `irm ${HELPER_URL}/install.ps1 | iex` : `curl -fsSL ${HELPER_URL}/install.sh | bash`;
  const DEFAULT_PORT = 47823;
  // What an up-to-date helper can do: FEATURES in server.py. Only for guessing, before the first answer.
  const FEATURES = ['cut', 'gif', 'sponsors', 'segments', 'cut-segments', 'audio-language', 'subtitle-file', 'instagram', 'files', 'connect', 'browser'];
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Versions look like "2026-12-24" or "2026-12-24.2".
  function isOlder(version, than) {
    const [a, b] = [version, than].map((v) => String(v || '').split(/[-.]/).map(Number));
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0);
    }
    return false;
  }

  // app: the script's name, as the helper knows it. setting: { token, port }.
  // version: the oldest helper version the script is happy with.
  function createHelper(app, setting, version) {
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

    const HELLO = { 'X-Moura-Helper': '1' }; // for the two requests that need no token

    /** A helper this script isn't connected to: 'ready' to connect, 'old' (update it first), 'token' (needs it pasted), or ''. */
    async function find() {
      try {
        const { status, data } = await request('GET', `http://127.0.0.1:${setting.port}/hello`, { headers: HELLO, timeout: 3000 });
        if (status === 200) return data.canConnect ? 'ready' : 'token';
        return status === 401 ? 'old' : '';
      } catch {
        return '';
      }
    }

    /** Asks for the token, which shows a pop-up on this computer, and keeps it. Throws what to tell the user. */
    async function connect() {
      const { status, data } = await request('POST', `http://127.0.0.1:${setting.port}/connect`, {
        headers: { ...HELLO, 'Content-Type': 'application/json' }, body: JSON.stringify({ app }), timeout: 120000,
      }).catch(() => { throw new Error('Lost contact with the helper.'); });
      if (status !== 200 || !data.token) throw new Error(data.error || "The helper didn't connect.");
      GM_setValue('helperToken', data.token);
    }

    /**
     * { ok, version, features, outdated }, or { problem: 'setup' | 'token' | 'offline' | 'missing' }.
     * With 'setup' and 'token', found says what find() found.
     */
    async function ask() {
      if (!setting.token) return { problem: 'setup', found: await find() };
      try {
        const status = await call('GET', '/status');
        return status.missing.length ? { problem: 'missing', missing: status.missing }
          : { ok: true, version: status.version, features: status.features || [], outdated: isOlder(status.version, version) };
      } catch (err) {
        return err.status === 401 ? { problem: 'token', found: await find() } : { problem: 'offline' };
      }
    }

    /** ask(), kept for expect(). */
    async function check() {
      const state = await ask();
      if (JSON.stringify(state) !== JSON.stringify(GM_getValue('helperState', null))) GM_setValue('helperState', state);
      return state;
    }

    /**
     * What check() will probably say, to draw a dialog at its final size before the answer is in.
     * known: the helper worked last time, so its options can be shown right away. Otherwise show a skeleton.
     */
    function expect() {
      const last = GM_getValue('helperState', null);
      if (!setting.token) return { state: last?.problem === 'setup' ? last : { problem: 'setup', found: '' }, known: false };
      if (last && last.problem !== 'setup') return { state: last, known: Boolean(last.ok) };
      return { state: { ok: true, version: '', features: FEATURES, outdated: false }, known: false };
    }

    /**
     * Hands a file to the browser's own downloads, where it shows up while the helper is still making it.
     * path has a key that works once. The page stays open, since the answer is always a download.
     */
    function openDownload(path) {
      const link = document.createElement('a');
      link.href = `http://127.0.0.1:${setting.port}${path}`;
      link.rel = 'noreferrer';
      link.click();
    }

    /**
     * Starts a download and follows it to the end. update(changes) gets every progress report. A done one
     * has browser: true when the file went to the browser's downloads, and folder when the helper saved it.
     */
    async function run(job, body, update) {
      let data = await call('POST', '/jobs', { ...body, browser: true }); // older helpers ignore browser
      job.helperId = data.id;
      let misses = 0;
      let opened = false;
      while (!['done', 'error', 'cancelled'].includes(data.state)) {
        if (data.download && !opened && job.state !== 'cancelled') {
          opened = true;
          openDownload(data.download);
        }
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

    /** Checks again every few seconds and calls back once with the new state when it has changed. Returns how to stop. */
    function whenChanged(state, callback) {
      const summary = ({ ok, problem, found, version: v }) => [Boolean(ok), problem, found, v].join();
      let stopped = false;
      (async () => {
        while (!stopped) {
          await sleep(2500);
          const next = stopped ? state : await check();
          if (stopped || summary(next) === summary(state)) continue;
          stopped = true;
          callback(next);
        }
      })();
      return () => { stopped = true; };
    }

    return { call, check, expect, connect, run, whenChanged };
  }

  return { TERMINAL, INSTALL_COMMAND, DEFAULT_PORT, createHelper };
})();
