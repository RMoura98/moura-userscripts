// On/off settings in the userscript manager's menu.
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later
// Needs "@grant" for GM_getValue, GM_setValue, GM_registerMenuCommand and GM_unregisterMenuCommand.

// eslint-disable-next-line no-unused-vars
var MouraMenu = (() => {
  'use strict';

  /**
   * toggles: [{ key, label, on }], where on is the default. onchange(key, value) runs after a switch.
   * Returns enabled(key).
   */
  function menuToggles(toggles, onchange) {
    const defaults = Object.fromEntries(toggles.map(({ key, on }) => [key, on]));
    const enabled = (key) => Boolean(GM_getValue(key, defaults[key]));
    let ids = [];
    function register() {
      if (typeof GM_unregisterMenuCommand === 'function') ids.forEach((id) => GM_unregisterMenuCommand(id));
      ids = toggles.map(({ key, label }) => GM_registerMenuCommand(`${enabled(key) ? '✓' : '✗'} ${label}`, () => {
        GM_setValue(key, !enabled(key));
        register();
        onchange(key, enabled(key));
      }));
    }
    register();
    return enabled;
  }

  return { menuToggles };
})();
