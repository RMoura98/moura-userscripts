// Runs a function again as the page changes, for sites that render in stages.
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later

// eslint-disable-next-line no-unused-vars
var MouraPage = (() => {
  'use strict';

  /** A version of run that many calls in a row turn into one run, on the next frame. */
  function oncePerFrame(run) {
    let queued = false;
    return () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        run();
      });
    };
  }

  /** Runs now and after every change to the page. Returns the function that asks for another run. */
  function watchPage(run) {
    const schedule = oncePerFrame(run);
    schedule();
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    return schedule;
  }

  return { oncePerFrame, watchPage };
})();
