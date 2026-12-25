// An icon button in the row under a YouTube video, next to Save, in YouTube's own style.
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later
// Needs dom.js and youtube-tooltip.js.

// eslint-disable-next-line no-unused-vars
var MouraYouTubeRow = (() => {
  'use strict';

  const { el } = MouraDom;
  const { addTooltip } = MouraYouTubeTooltip;

  /**
   * list: YouTube's own buttons. Put new ones after it, not inside, so its re-renders leave them alone.
   * reference: a native button to copy the look from.
   */
  function findRow() {
    const list = document.querySelector('ytd-watch-metadata #actions ytd-menu-renderer > #flexible-item-buttons');
    return { list, reference: list?.parentElement.querySelector('yt-button-view-model button.ytSpecButtonShapeNextTonal') };
  }

  /** The wrapped button. Its label, also the tooltip, is the aria-label, so it can change later. */
  function buildRowButton({ id, label, icon, reference, onclick }) {
    icon.style.cssText += 'pointer-events:none;display:block;width:100%;height:100%';
    const holder = el('span', { className: 'ytIconWrapperHost' }, icon);
    holder.style.cssText = 'display:block;width:24px;height:24px';
    const button = el('button', {
      // Same classes as the native button next to it, in its icon-only form.
      className: reference.className.replace('ytSpecButtonShapeNextIconLeading', 'ytSpecButtonShapeNextIconButton'),
      type: 'button', 'aria-label': label, onclick,
    }, el('div', { className: 'ytSpecButtonShapeNextIcon', 'aria-hidden': 'true' }, holder));
    addTooltip(button);
    const wrapper = el('div', { id }, button);
    wrapper.style.cssText = 'flex:none;margin-left:8px';
    return wrapper;
  }

  return { findRow, buildRowButton };
})();
