// A button in the YouTube player's own controls, with the label the player shows above its buttons.
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later
// Needs dom.js.

// eslint-disable-next-line no-unused-vars
var MouraYouTubePlayerButton = (() => {
  'use strict';

  const { el } = MouraDom;
  const TIP_GAP = 22; // px between the player's own labels and their buttons

  const getPlayer = () => document.getElementById('movie_player');

  /**
   * label: function that returns the text above the button, asked for each time it shows.
   * shortcut: a key to show next to it. Returns { button, refresh() }; call refresh when the label changes.
   * The caller sets the aria-label and puts the button in .ytp-right-controls.
   */
  function buildPlayerButton({ className, icon, label, shortcut, onclick }) {
    const button = el('button', { className: `ytp-button ${className}`, type: 'button' }, icon);

    // The player only labels buttons it made itself, so this builds the same markup with the
    // player's classes, which bring its exact look.
    let tip = null;
    let watcher = 0;
    const hide = () => {
      clearInterval(watcher);
      tip?.remove();
      tip = null;
    };
    const visible = () => button.getClientRects().length > 0 && !getPlayer()?.classList.contains('ytp-autohide');
    const show = () => {
      hide();
      const player = getPlayer();
      if (!player || !visible()) return;
      tip = el('div', { className: 'ytp-tooltip ytp-bottom' },
        el('div', { className: 'ytp-tooltip-text-wrapper' },
          el('div', { className: 'ytp-tooltip-bottom-text' },
            el('span', { className: 'ytp-tooltip-text' }, label()),
            shortcut && el('div', { className: 'ytp-tooltip-keyboard-shortcut' }, shortcut))));
      tip.setAttribute('aria-hidden', 'true');
      // The player's stylesheet keeps its labels at opacity 0 until its own code shows them.
      tip.style.cssText = 'max-width:300px;pointer-events:none;opacity:1';
      player.append(tip); // last, so scripts looking for the player's own tooltip still find that one first

      const box = button.getBoundingClientRect();
      const area = player.getBoundingClientRect();
      const room = area.width - tip.offsetWidth - 12;
      const left = box.left - area.left + (box.width - tip.offsetWidth) / 2;
      tip.style.left = `${Math.max(12, Math.min(left, room))}px`;
      tip.style.top = `${box.top - area.top - TIP_GAP - tip.offsetHeight}px`;
      // The player can hide the button without the pointer ever leaving it.
      watcher = setInterval(() => { if (!visible()) hide(); }, 300);
    };

    button.addEventListener('click', (e) => {
      e.stopPropagation();
      onclick(e);
    });
    button.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') show(); });
    button.addEventListener('pointerleave', hide);
    button.addEventListener('focus', () => { if (button.matches(':focus-visible')) show(); });
    button.addEventListener('blur', hide);
    return { button, refresh: () => { if (tip) show(); } };
  }

  return { buildPlayerButton };
})();
