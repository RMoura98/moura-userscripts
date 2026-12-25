// ==UserScript==
// @name         GitHub Forks Button – one-click forks list next to Fork
// @icon         https://www.google.com/s2/favicons?sz=64&domain=github.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-25
// @description  Adds a small forks-list icon button joined to the Fork button, on repos you can administer by default or on every repo via a menu toggle. Can also override the Fork button itself.
// @match        https://github.com/*
// @run-at       document-idle
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/dom.js#sha256=CbkWQmvNSp3Dg/5//xp0xRbqwYgx1Qj7xrcoi05dO5s=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/page.js#sha256=NkVkfmdttBMY2s4XZP7n9bZCu69NCoq4VJlw5x7m7Fw=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/menu-toggles.js#sha256=wJ12kupgjDPXVrt4vFv+iRAB/pjuI6xjtNZMX+fRnX4=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/github-button.js#sha256=t95w/Lk4bZIUaq3JV1easaArGlFtnM4XO0NXC3+ueEc=
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/github-forks-button.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/github-forks-button.user.js
// ==/UserScript==

(() => {
  "use strict";

  const { menuToggles } = MouraMenu;
  const { repoPath, hasSettingsTab, octicon, attachTooltip, watchRepo } = MouraGitHub;

  const ITEM_ATTR = "data-moura-forks";
  const TIP_ATTR = "data-moura-forks-tip";
  const LABEL = "Forks";
  const STYLE_ID = "moura-forks-style";

  // Octicon "list-unordered" (16px), same markup GitHub uses for octicons.
  const LIST_PATH =
    "M5.75 2.5h8.5a.75.75 0 0 1 0 1.5h-8.5a.75.75 0 0 1 0-1.5Zm0 5h8.5a.75.75 0 0 1 0 1.5h-8.5a.75.75 0 0 1 0-1.5Zm0 5h8.5a.75.75 0 0 1 0 " +
    "1.5h-8.5a.75.75 0 0 1 0-1.5ZM2 14a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm1-6a1 1 0 1 1-2 0 1 1 0 0 1 2 0ZM2 4a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z";

  // Fallback in case no native IconButton is on the page to copy classes from.
  const FALLBACK_BTN_CLASS = "prc-Button-ButtonBase-9n-Xk prc-Button-IconButton-fyge7";

  // GitHub has shipped Fork as "fork-button" (+ separate caret) and, since Dec 2026,
  // as a single "fork-dropdown-button" that opens the forks menu.
  const FORK_SELECTORS = ['[data-testid="fork-button"]', '[data-testid="fork-dropdown-button"]'];

  const enabled = menuToggles([
    // Off: only on repos you can administer (where the Settings tab shows). On: every repo.
    { key: "showAll", label: "Show on all repos", on: false },
    // Off: separate icon button next to Fork. On: no icon, clicking Fork itself opens the forks list.
    { key: "overrideFork", label: "Override Fork button (opens forks list)", on: false },
  ], () => schedule());

  /** The visible Fork button in the repo header, whichever markup GitHub is serving. */
  function findForkButton() {
    for (const sel of FORK_SELECTORS) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  /** Whether the script should do anything on this repo, in either mode. */
  function isActive(base) {
    return !!base && (enabled("showAll") || hasSettingsTab(base));
  }

  /**
   * When Fork is a standalone button, visually join ours to it like a Primer
   * ButtonGroup, using CSS only so GitHub's React-owned nodes are never moved.
   */
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      li:has(> [${ITEM_ATTR}][data-joined]) { display: flex; align-items: center; }
      li:has(> [${ITEM_ATTR}][data-joined]) > :is([data-testid="fork-button"], [data-testid="fork-dropdown-button"]) {
        border-top-right-radius: 0;
        border-bottom-right-radius: 0;
      }
      [${ITEM_ATTR}][data-joined] { display: flex; margin-left: -1px; }
      [${ITEM_ATTR}][data-joined] > a {
        border-top-left-radius: 0;
        border-bottom-left-radius: 0;
      }
      [${ITEM_ATTR}][data-joined] > a:focus-visible { position: relative; z-index: 1; }
    `;
    document.head.appendChild(style);
  }

  /** Classes of a native IconButton on the page (minus "hide when narrow"), or a fallback. */
  function iconButtonClass() {
    const sample = document.querySelector(
      'button[data-component="IconButton"][class*="IconButton"], a[data-component="IconButton"][class*="IconButton"]'
    );
    if (!sample) return FALLBACK_BTN_CLASS;
    const keep = [...sample.classList].filter((c) => /^prc-Button-/.test(c));
    return keep.length ? keep.join(" ") : FALLBACK_BTN_CLASS;
  }

  function buildItem(base, forkBtn, groupItemClass) {
    const item = document.createElement("div");
    if (groupItemClass) item.className = groupItemClass;
    item.setAttribute(ITEM_ATTR, base);

    const a = document.createElement("a");
    a.href = `${base}/forks`;
    a.className = iconButtonClass();
    a.setAttribute("data-component", "IconButton");
    a.setAttribute("data-testid", "forks-list-button");
    a.setAttribute("data-no-visuals", "true");
    a.setAttribute("data-size", forkBtn.getAttribute("data-size") || "small");
    a.setAttribute("data-variant", forkBtn.getAttribute("data-variant") || "default");
    a.appendChild(octicon("list-unordered", LIST_PATH));
    item.appendChild(a);

    const tipClass = document.querySelector('[data-component="Tooltip"]')?.className;
    attachTooltip(a, item, LABEL, tipClass);
    return item;
  }

  /**
   * Where the button should go: at the right end of a Fork ButtonGroup (after its ▾ caret, so the
   * group reads "Fork 86 ▾ | ☰" rather than "Fork 86 | ☰ | ▾"), or joined to a standalone Fork.
   */
  function placement(forkBtn) {
    const group = forkBtn.closest('[data-component="ButtonGroup"]');
    if (group) {
      const forkItem = [...group.children].find((c) => c.contains(forkBtn));
      const last = [...group.children].filter((c) => !c.hasAttribute(ITEM_ATTR)).pop();
      if (forkItem && last) return { parent: group, after: last, groupItemClass: forkItem.className };
    }
    const li = forkBtn.closest("li");
    if (li && forkBtn.parentElement === li) return { parent: li, after: forkBtn, joined: true };
    return null;
  }

  /** Is the pointer on the ▾ (or right of it) inside the Fork button? That part keeps GitHub's menu. */
  function onCaret(forkBtn, e) {
    const caret = forkBtn.querySelector("svg.octicon-triangle-down");
    return !!caret && e.clientX >= caret.getBoundingClientRect().left - 4;
  }

  /** Follow a link through a real <a>, so GitHub's soft navigation and Ctrl/Cmd/Shift+click work. */
  // No "view: window" in the event: Tampermonkey's window is a proxy, which MouseEvent rejects.
  function openForks(base, e) {
    const newTab = e.button === 1;
    const a = document.createElement("a");
    a.href = `${base}/forks`;
    a.hidden = true;
    document.body.appendChild(a);
    a.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        ctrlKey: e.ctrlKey || newTab,
        metaKey: e.metaKey || newTab,
        shiftKey: e.shiftKey,
      })
    );
    a.remove();
  }

  /** Override mode: take over mouse clicks on Fork before GitHub's own handlers see them. */
  function onForkPointer(e) {
    if (!enabled("overrideFork") || !(e.target instanceof Element)) return;
    const forkBtn = e.target.closest(FORK_SELECTORS.join(","));
    // On repos you don't own, ▾ is a separate "fork-dropdown-button" next to Fork: leave it alone.
    if (!forkBtn || forkBtn !== findForkButton()) return;
    const base = repoPath();
    if (!isActive(base) || onCaret(forkBtn, e)) return;

    if (e.type === "click") {
      // detail 0 = keyboard: leave GitHub's own action reachable without a mouse.
      if (e.button !== 0 || e.detail === 0) return;
    } else if (e.button !== 1) {
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    // Middle-button mousedown is only cancelled to stop autoscroll; auxclick does the opening.
    if (e.type !== "mousedown") openForks(base, e);
  }

  /** Relabel Fork's native tooltip while it is overridden, and put GitHub's text back otherwise. */
  function syncForkTooltip(forkBtn, active) {
    const tip = forkBtn?.parentElement?.querySelector(':scope > [data-component="Tooltip"]');
    if (!tip) return;
    if (active) {
      if (tip.textContent === LABEL) return;
      tip.setAttribute(TIP_ATTR, tip.textContent);
      tip.textContent = LABEL;
    } else if (tip.hasAttribute(TIP_ATTR)) {
      if (tip.textContent === LABEL) tip.textContent = tip.getAttribute(TIP_ATTR);
      tip.removeAttribute(TIP_ATTR);
    }
  }

  // The "Fork" text node currently showing "Forks", if any.
  let relabeled = null;

  /** Make the button itself read "Forks" while it is overridden, and "Fork" again otherwise. */
  function syncForkLabel(forkBtn, active) {
    if (relabeled && !(active && forkBtn.contains(relabeled))) {
      if (relabeled.nodeValue === LABEL) relabeled.nodeValue = "Fork";
      relabeled = null;
    }
    if (!active) return;
    // Edit the text node in place, so GitHub's React keeps working with the same nodes.
    const walker = document.createTreeWalker(forkBtn, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (walker.currentNode.nodeValue.trim() !== "Fork") continue;
      relabeled = walker.currentNode;
      relabeled.nodeValue = LABEL;
      return;
    }
  }

  function sync() {
    const base = repoPath();
    const forkBtn = findForkButton();
    const existing = document.querySelectorAll(`[${ITEM_ATTR}]`);
    const override = enabled("overrideFork");
    const active = !!forkBtn && isActive(base);
    const wanted = active && !override;
    const place = wanted ? placement(forkBtn) : null;

    syncForkTooltip(forkBtn, active && override);
    syncForkLabel(forkBtn, active && override);

    // Drop stale buttons (other repo, lost permissions, re-rendered header).
    for (const el of existing) {
      const ok =
        place &&
        el.getAttribute(ITEM_ATTR) === base &&
        el.parentElement === place.parent &&
        el.previousElementSibling === place.after;
      if (!ok) el.remove();
    }

    if (!place || document.querySelector(`[${ITEM_ATTR}]`)) return;

    ensureStyle();
    const item = buildItem(base, forkBtn, place.groupItemClass);
    if (place.joined) item.setAttribute("data-joined", "");
    place.after.after(item);
  }

  // GitHub re-renders the header on soft navigation.
  const schedule = watchRepo(sync);
  // On window, in the capture phase, so this runs before GitHub's (React) handlers.
  ["mousedown", "click", "auxclick"].forEach((ev) => window.addEventListener(ev, onForkPointer, true));
})();
