// Look and parts of the downloaders' dialog: styles, toasts, warnings, helper setup and progress.
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later
// Needs dom.js, format.js and download-helper.js, "@grant GM_setValue" and "@grant GM_setClipboard".

// eslint-disable-next-line no-unused-vars
var MouraDialog = (() => {
  'use strict';

  const { el, svgIcon } = MouraDom;
  const { formatTime } = MouraFormat;
  const { TERMINAL, INSTALL_COMMAND } = MouraHelper;

  const RUNNING = ['starting', 'downloading', 'cutting', 'converting', 'processing'];
  const ICONS = {
    warning: 'M10.27 3.5a2 2 0 0 1 3.46 0l8.25 14.25A2 2 0 0 1 20.25 20.75H3.75a2 2 0 0 1-1.73-3L10.27 3.5ZM12 8a1 1 0 0 0-1 1v5a1 1 0 1 0 2 0V9a1 1 0 0 0-1-1Zm0 8a1.25 1.25 0 1 0 0 2.5A1.25 1.25 0 0 0 12 16Z',
    heart: 'M12 20.7l-1.4-1.3C5.4 14.7 2 11.6 2 7.9 2 4.9 4.4 2.5 7.4 2.5c1.7 0 3.4.8 4.6 2.1 1.2-1.3 2.9-2.1 4.6-2.1 3 0 5.4 2.4 5.4 5.4 0 3.7-3.4 6.8-8.6 11.5L12 20.7Z',
    gif: 'M4.5 4A2.5 2.5 0 0 0 2 6.5v11A2.5 2.5 0 0 0 4.5 20h15a2.5 2.5 0 0 0 2.5-2.5v-11A2.5 2.5 0 0 0 19.5 4h-15ZM8.3 9c1 0 1.8.4 2.3 1.1l-1 .9c-.3-.4-.7-.6-1.3-.6-.9 0-1.5.6-1.5 1.6s.6 1.6 1.5 1.6c.4 0 .7-.1.9-.2v-.7H8.2v-1.2h2.5v2.6c-.6.5-1.4.9-2.4.9-1.8 0-3.1-1.2-3.1-3S6.5 9 8.3 9Zm3.7.1h1.6v5.8H12V9.1Zm2.9 0h4v1.4h-2.4v1h2.2v1.3h-2.2v2.1h-1.6V9.1Z',
    video: 'M4.5 5A2.5 2.5 0 0 0 2 7.5v9A2.5 2.5 0 0 0 4.5 19h9a2.5 2.5 0 0 0 2.5-2.5v-2.1l4.5 2.9a1 1 0 0 0 1.5-.8v-9a1 1 0 0 0-1.5-.8L16 9.6V7.5A2.5 2.5 0 0 0 13.5 5h-9Z',
    audio: 'M20 3.6a1 1 0 0 0-1.2-1l-10 2A1 1 0 0 0 8 5.6v9.1A3.5 3.5 0 1 0 10 17.9V9.4l8-1.6v4.9a3.5 3.5 0 1 0 2 3.2V3.6Z',
    close: 'M18.3 5.7a1 1 0 0 0-1.4 0L12 10.6 7.1 5.7a1 1 0 0 0-1.4 1.4l4.9 4.9-4.9 4.9a1 1 0 1 0 1.4 1.4l4.9-4.9 4.9 4.9a1 1 0 0 0 1.4-1.4L13.4 12l4.9-4.9a1 1 0 0 0 0-1.4Z',
  };
  const icon = (name) => svgIcon(ICONS[name]);

  // The colours come from each script, as custom properties on :host.
  const CSS = `
    * { box-sizing: border-box; }
    dialog {
      width: min(480px, calc(100vw - 32px)); max-height: calc(100vh - 48px); padding: 0; border: 0;
      border-radius: 12px; overflow: auto; background: var(--base); color: var(--text);
      font: 400 14px/20px var(--font); box-shadow: 0 4px 32px rgba(0,0,0,.25);
    }
    dialog:focus { outline: none; }
    dialog::backdrop { background: rgba(0,0,0,.5); }
    header { display: flex; align-items: center; padding: 12px 12px 4px 24px; }
    h2 { flex: 1; margin: 0; font-size: 20px; line-height: 28px; font-weight: 700; }
    button, select, input { font: inherit; color: inherit; }
    button { border: 0; background: none; cursor: pointer; }
    :focus-visible { outline: 2px solid var(--link); outline-offset: 2px; }
    .icon { width: 40px; height: 40px; padding: 8px; border-radius: 50%; }
    .icon:hover { background: var(--fill-hover); }
    svg { display: block; width: 24px; height: 24px; fill: currentColor; }
    .video { display: flex; gap: 12px; padding: 8px 24px 16px; }
    .thumb { position: relative; flex: none; width: 128px; height: 72px; border-radius: 8px; overflow: hidden; background: var(--fill); }
    .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .thumb span { position: absolute; right: 4px; bottom: 4px; padding: 0 4px; border-radius: 4px; background: rgba(0,0,0,.6); color: #fff; font: 500 12px/18px var(--font); }
    .title { font-weight: 500; font-size: 14px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .muted { color: var(--muted); font-size: 12px; line-height: 18px; }
    .tabs { display: flex; padding: 0 24px; border-bottom: 1px solid var(--line); }
    .tabs button { flex: 1; padding: 12px 0 10px; border-bottom: 2px solid transparent; color: var(--muted); font-weight: 500; }
    .tabs [aria-selected=true] { color: var(--text); border-color: var(--text); }
    .body { padding: 16px 24px 0; }
    .label { margin: 0 0 8px; font-weight: 500; }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
    .chip { min-height: 32px; padding: 6px 12px; border-radius: 8px; background: var(--fill); font-weight: 500; }
    .chip svg { width: 18px; height: 18px; margin: 0 6px 0 -2px; display: inline-block; vertical-align: -4px; }
    .small { gap: 6px; }
    .small .chip { min-height: 28px; padding: 4px 10px; font-size: 12px; }
    .chip:hover { background: var(--fill-hover); }
    .chip[aria-pressed=true] { background: var(--text); color: var(--text-inverse); }
    .chip small { margin-left: 6px; font-size: 12px; font-weight: 400; opacity: .7; }
    select, input { width: 100%; height: 36px; padding: 0 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--base); }
    .field { display: block; margin-bottom: 16px; }
    .switch { display: flex; align-items: center; gap: 16px; margin-bottom: 16px; cursor: pointer; }
    .switch > div { flex: 1; }
    .body > .switch + :is(.field, .cut, .chips, p) { margin-top: -4px; }
    .switch .label { margin: 0; }
    .switch input { appearance: none; flex: none; position: relative; width: 36px; height: 20px; margin: 0; padding: 0; border: 0; border-radius: 10px; background: var(--fill-hover); cursor: pointer; transition: background .15s; }
    .switch input::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.4); transition: transform .15s; }
    .switch input:disabled { opacity: .5; cursor: default; }
    .switch input:checked { background: var(--link); }
    .switch input:checked::after { transform: translateX(16px); }
    .check { flex-direction: row-reverse; align-items: flex-start; gap: 8px; margin-top: -4px; }
    .check .label { font-weight: 400; }
    .check input { width: 18px; height: 18px; margin: 1px 0 0; border: 2px solid var(--muted); border-radius: 4px; background: none; }
    .check input::after { inset: 0; width: auto; height: auto; border-radius: 0; background: none; box-shadow: none; transition: none; }
    .check input:checked { border-color: var(--link); }
    /* A rotated corner; its visible part sits a little below its middle, so it's raised to look centred. */
    .check input:checked::after { left: 50%; top: 50%; right: auto; bottom: auto; width: 6px; height: 10px; box-sizing: border-box;
      border: solid #fff; border-width: 0 2px 2px 0; transform: translate(-50%, calc(-50% - 1.8px)) rotate(45deg); }
    .field > .muted { display: block; margin-top: 4px; }
    .label .muted { font-weight: 400; }
    p { margin: 0 0 12px; }
    .warning { display: flex; gap: 12px; margin-bottom: 16px; padding: 12px; border: 1px solid var(--warning); border-radius: 8px;
      background: var(--warning-fill); }
    .warning > svg { flex: none; width: 20px; height: 20px; fill: var(--warning); }
    .warning > div { flex: 1; min-width: 0; }
    .warning .label { margin-bottom: 2px; }
    .warning p { margin-bottom: 8px; }
    .warning .command { margin: 0; }
    .command { display: flex; align-items: center; gap: 8px; margin-bottom: 16px; padding: 4px 4px 4px 12px; border-radius: 8px; background: var(--fill); }
    .command code { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 12px/18px "Roboto Mono", Menlo, monospace; }
    a { color: var(--link); text-decoration: none; }
    footer { padding: 4px 24px 0; }
    footer:empty { padding-bottom: 8px; }
    footer p.muted { margin-bottom: 8px; text-align: center; }
    .back { margin-left: -12px; }
    .settings section { padding-bottom: 4px; margin-bottom: 16px; border-bottom: 1px solid var(--line); }
    h3 { margin: 0 0 12px; font-size: 16px; line-height: 22px; font-weight: 700; }
    .connected { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
    .connected svg { width: 20px; height: 20px; fill: var(--good); }
    .connected .text { margin-left: auto; }
    details { margin-bottom: 12px; }
    summary { width: fit-content; margin-bottom: 8px; color: var(--muted); cursor: pointer; }
    .reset { display: block; margin: 0 auto; color: var(--muted); font-size: 12px; }
    .sponsor { display: flex; align-items: center; justify-content: center; gap: 6px; width: fit-content; margin: 0 auto 12px; padding: 4px 8px; border-radius: 6px; color: var(--muted); font-size: 12px; line-height: 18px; }
    .sponsor[hidden] { display: none; }
    .sponsor:hover { color: var(--text); }
    .sponsor svg { width: 14px; height: 14px; fill: #db61a2; }
    .actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-bottom: 8px; }
    .actions .muted { flex: 1; }
    .wide { display: flex; gap: 8px; margin-bottom: 8px; }
    .wide .pill { flex: 1; }
    .pill { height: 36px; padding: 0 16px; border-radius: 18px; background: var(--fill); font-weight: 500; white-space: nowrap; }
    .pill:hover { background: var(--fill-hover); }
    .pill.primary { background: var(--primary); color: var(--primary-text); }
    .pill.primary:hover { opacity: .85; }
    .pill:disabled { opacity: .6; cursor: default; }
    .bar { height: 4px; margin: 0 0 12px; border-radius: 2px; background: var(--fill-hover); overflow: hidden; }
    .bar div { height: 100%; border-radius: 2px; background: var(--progress); transition: width .4s; }
    .error { color: var(--error); }
    .bar.waiting div { width: 40%; transition: none; animation: waiting 1.4s ease-in-out infinite; }
    @keyframes waiting { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
    .text { padding: 0; color: var(--link); }
    /* The view that's expected, drawn as grey shapes, so nothing moves when the real one replaces it. */
    .skeleton { pointer-events: none; animation: skeleton 1.2s ease-in-out infinite alternate; }
    .skeleton, .skeleton * { color: transparent !important; fill: transparent !important; border-color: transparent !important; }
    .skeleton :is(.label, p, .chip, .pill, .command, .timeline, select, input) { background: var(--fill) !important; }
    .skeleton :is(.label, p) { width: fit-content; border-radius: 4px; }
    .skeleton .switch > .label { flex: none; margin-right: auto; }
    .skeleton .warning { background: none; }
    .skeleton :is(.timeline, .command) > *, .skeleton input::after { visibility: hidden; }
    .skeleton input::placeholder { color: transparent; }
    @keyframes skeleton { to { opacity: .5; } }
    @media (prefers-reduced-motion: reduce) { .skeleton { animation: none; } }
    .toast { position: fixed; left: 24px; bottom: 24px; max-width: 400px; margin: 0; padding: 12px 16px; border: 0; border-radius: 8px;
      background: var(--text); color: var(--text-inverse); font: 400 14px/20px var(--font); }
  `;

  // ---------------------------------------------------------------------------
  // Dialog parts. css: a ":host { ... }" rule with the site's own colours and font, plus any extra rules.
  // ---------------------------------------------------------------------------

  function createUi(css) {
    // A shadow root keeps the site's styles out of the dialog and the dialog's out of the site.
    function createHost() {
      const host = el('div');
      const root = host.attachShadow({ mode: 'closed' });
      root.append(el('style', { textContent: CSS + css }));
      // Typing here must not trigger the site's keyboard shortcuts.
      for (const type of ['keydown', 'keypress', 'keyup']) host.addEventListener(type, (e) => e.stopPropagation());
      document.body.append(host);
      return { host, root };
    }

    function toast(text) {
      const { host, root } = createHost();
      root.append(el('div', { className: 'toast', role: 'status' }, text));
      host.style.cssText = 'position:relative;z-index:9999';
      setTimeout(() => host.remove(), 5000);
    }

    function copyButton(text) {
      const button = el('button', { className: 'pill', type: 'button', onclick: () => {
        GM_setClipboard(text, 'text');
        button.textContent = 'Copied';
        setTimeout(() => { button.textContent = 'Copy'; }, 1500);
      } }, 'Copy');
      return button;
    }

    // No close button: it goes away once the problem is fixed.
    const warning = (title, text, ...children) => el('div', { className: 'warning', role: 'note' }, icon('warning'),
      el('div', {}, el('div', { className: 'label' }, title), el('p', {}, text), children));

    const command = (text) => el('div', { className: 'command' }, el('code', { title: text }, text), copyButton(text));

    // One click connects the script to a helper that's already here.
    function connectView(connect, done) {
      const error = el('p', { className: 'error', role: 'alert', hidden: true });
      const button = el('button', { className: 'pill primary', type: 'button', onclick: async () => {
        button.disabled = true;
        button.textContent = 'Allow it in the pop-up on your computer…';
        error.hidden = true;
        try {
          await connect();
          done();
        } catch (err) {
          error.textContent = err.message;
          error.hidden = false;
          button.disabled = false;
          button.textContent = 'Connect';
        }
      } }, 'Connect');
      return [
        el('p', {}, 'The download helper is already on this computer. Connect this script to it, just once:'),
        error, el('div', { className: 'wide' }, button),
      ];
    }

    // What's wrong with the helper, and how to fix it. first: what the script uses the helper for.
    // connect: asks the helper for access. done: checks the helper again.
    function problemView({ problem, missing, found }, { first, connect, done, setting }) {
      if (found === 'ready') return connectView(connect, done);
      if (problem === 'missing') {
        return [warning(`${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} missing`,
          `The helper is running, but needs this to download. Run this in ${TERMINAL} to install it:`, command(INSTALL_COMMAND))];
      }
      if (found === 'old') {
        return [warning('Update the helper', `The download helper is already on this computer, but it's an older version. Run this in ${TERMINAL} to update it. This dialog notices when it's done.`, command(INSTALL_COMMAND))];
      }
      if (problem === 'setup' && !found) {
        return [
          el('p', {}, `${first} Set it up once by running this in ${TERMINAL}. This dialog notices when it's done.`),
          command(INSTALL_COMMAND),
        ];
      }
      if (problem === 'offline') return [warning("The helper isn't running", `Run this in ${TERMINAL} to start it again:`, command(INSTALL_COMMAND))];
      // It's there, but this computer can't show the pop-up.
      return [warning('Connect the helper', `Run this in ${TERMINAL} to copy its token, then paste it below:`, command(INSTALL_COMMAND)), tokenField(setting, done)];
    }

    const updateNotice = () => warning('Update available',
      `Update the helper to get the latest changes. Run this in ${TERMINAL}, and this dialog notices when it's done:`, command(INSTALL_COMMAND));

    return { createHost, toast, warning, command, problemView, updateNotice };
  }

  const chip = (label, pressed, onclick, detail, iconPath) => el('button', {
    className: 'chip', type: 'button', 'aria-pressed': String(pressed), onclick,
  }, iconPath && svgIcon(iconPath), label, detail && el('small', {}, detail));

  /** The small line at the bottom of every dialog. */
  const sponsorLink = () => el('a', { className: 'sponsor', href: 'https://github.com/sponsors/RMoura98', target: '_blank', rel: 'noopener' },
    icon('heart'), 'Sponsor this project');

  /** Turns a part of the dialog into a skeleton of what it holds, or back. */
  function setSkeleton(node, on) {
    node.classList.toggle('skeleton', on);
    node.inert = on;
    node.setAttribute('aria-busy', String(on));
  }

  // Saves the token on change, then calls onchange.
  function tokenField(setting, onchange) {
    const input = el('input', { type: 'password', value: setting.token, autocomplete: 'off', 'aria-label': 'Helper token', placeholder: 'Paste the token' });
    input.addEventListener('change', () => {
      GM_setValue('helperToken', input.value.trim());
      onchange();
    });
    return el('label', { className: 'field' }, el('div', { className: 'label' }, 'Helper token'), input);
  }

  // Draws a running job into the footer and returns what it drew, to pass back in as `drawn`.
  // Updated in place: rebuilding it on every progress check would restart the animation.
  function drawProgress(footer, drawn, job, cancel) {
    if (drawn?.job !== job || !drawn.bar.isConnected) {
      const fill = el('div');
      const bar = el('div', { className: 'bar' }, fill);
      const status = el('div', { className: 'muted' });
      drawn = { job, bar, fill, status };
      footer.replaceChildren(bar, el('div', { className: 'actions' }, status, cancel));
    }
    const speed = job.speed ? ` · ${(job.speed / 1e6).toFixed(1)} MB/s` : '';
    const left = job.eta ? ` · ${formatTime(job.eta)} left` : '';
    const text = job.state === 'starting' ? `${job.step || 'Starting'}…`
      : job.state === 'processing' ? 'Finishing the file…' : `${{ cutting: 'Cutting · ', converting: 'Making the GIF · ' }[job.state] || ''}${Math.floor(job.percent)}%${speed}${left}`;
    const { bar, fill, status } = drawn;
    const waiting = !job.percent && job.state !== 'processing';
    bar.classList.toggle('waiting', waiting);
    fill.style.width = waiting ? '' : `${job.percent}%`;
    status.textContent = text;
    return drawn;
  }

  return { ICONS, RUNNING, createUi, chip, tokenField, drawProgress, setSkeleton, sponsorLink };
})();
