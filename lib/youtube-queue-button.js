// An "Add to queue" button for YouTube: the round one on hover previews, and the click behaviour any queue button needs.
// Needs dom.js and youtube-tooltip.js, loaded before it.
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later

// eslint-disable-next-line no-unused-vars
var MouraYouTubeQueueButton = (() => {
  'use strict';

  // YouTube's own "Add to queue" and checkmark icons (24px).
  const ICONS = {
    queue: 'M21 16h-7v-1h7v1zm0-5H9v1h12v-1zm0-4H3v1h18V7zm-11 8-7-4v8l7-4z',
    done: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2z',
  };

  /** Video id from a /watch?v=ID or /shorts/ID link; null for posts and other kinds. */
  function videoIdFromHref(href) {
    if (!href) return null;
    const url = new URL(href, location.origin);
    if (url.pathname === '/watch') return url.searchParams.get('v');
    const shorts = url.pathname.match(/^\/shorts\/([\w-]{11})/);
    return shorts ? shorts[1] : null;
  }

  function setDone(btn, done) {
    btn.querySelector('path').setAttribute('d', done ? ICONS.done : ICONS.queue);
    btn.setAttribute('aria-label', done ? 'Added to queue' : 'Add to queue');
    btn.toggleAttribute('data-done', done);
  }

  /**
   * Fills a button with the queue icon and makes it call queue(videoId) when clicked. The icon turns
   * into a check once that finishes, unless it throws or returns false.
   */
  function wire(btn, size, getVideoId, queue) {
    btn.type = 'button';
    btn.append(MouraDom.svgIcon(ICONS.queue, { width: String(size), height: String(size), focusable: 'false' }));
    setDone(btn, false);
    MouraYouTubeTooltip.addTooltip(btn);
    // The button sits on top of a link: keep presses on it from opening the video.
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'auxclick', 'tap']) btn.addEventListener(type, swallow, true);
    btn.addEventListener('click', async (e) => {
      swallow(e);
      const videoId = getVideoId();
      if (!videoId) return;
      try {
        if (await queue(videoId) === false) return;
        btn.dataset.videoId = videoId;
        if (getVideoId() === videoId) setDone(btn, true);
      } catch (err) {
        console.warn('[Queue button]', err);
      }
    }, true);
  }

  /** The video playing in the shared preview element that holds these controls. */
  function previewVideoId(controls) {
    const preview = controls.closest('#video-preview, ytd-video-preview, [class*="VideoPreviewContainer"]') || document;
    const link = preview.querySelector('a[href*="/watch?v="], a[href^="/shorts/"]');
    return videoIdFromHref(link?.getAttribute('href'));
  }

  /**
   * Puts a round queue button under the mute and captions buttons of every hover preview. Call it
   * whenever the page changes. isQueued(videoId, btn) says if the check shows; without it, the
   * button remembers the last video it queued.
   */
  function decoratePreviews(className, queue, isQueued = (videoId, btn) => btn.dataset.videoId === videoId) {
    for (const controls of document.querySelectorAll('.ytInlinePlayerControlsTopRightControls')) {
      let wrap = controls.querySelector(`.${className}`);
      if (!wrap) {
        // Same markup as the mute/captions buttons, so YouTube's own styles apply.
        wrap = document.createElement('div');
        wrap.className = `ytInlinePlayerControlsTopRightControlsCircleButton ${className}`;
        const icon = document.createElement('div');
        icon.className = 'ytInlinePlayerControlsButtonIcon';
        const btn = document.createElement('button');
        btn.className = 'ytmMuteButtonButton';
        btn.style.cssText = 'color:#fff;fill:currentColor;cursor:pointer';
        wire(btn, 24, () => previewVideoId(controls), queue);
        btn.querySelector('svg').style.pointerEvents = 'none';
        icon.append(btn);
        wrap.append(icon);
        controls.append(wrap);
      }
      // YouTube reuses the preview for every card, so the check has to follow the video.
      const btn = wrap.querySelector('button');
      const videoId = previewVideoId(controls);
      const done = !!videoId && isQueued(videoId, btn);
      if (btn.hasAttribute('data-done') !== done) setDone(btn, done);
    }
  }

  return { videoIdFromHref, wire, decoratePreviews };
})();
