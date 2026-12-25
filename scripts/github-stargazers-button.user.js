// ==UserScript==
// @name         GitHub Stargazers Button – one-click stargazers in the Star group
// @icon         https://www.google.com/s2/favicons?sz=64&domain=github.com
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-25
// @description  Adds a small stargazers icon button inside the Star button group on repos you can administer (where the Settings tab is visible).
// @match        https://github.com/*
// @run-at       document-idle
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/dom.js#sha256=CbkWQmvNSp3Dg/5//xp0xRbqwYgx1Qj7xrcoi05dO5s=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/page.js#sha256=NkVkfmdttBMY2s4XZP7n9bZCu69NCoq4VJlw5x7m7Fw=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/github-button.js#sha256=t95w/Lk4bZIUaq3JV1easaArGlFtnM4XO0NXC3+ueEc=
// @grant        none
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/github-stargazers-button.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/github-stargazers-button.user.js
// ==/UserScript==

(() => {
  "use strict";

  const { repoPath, hasSettingsTab, octicon, attachTooltip, watchRepo } = MouraGitHub;

  const ITEM_ATTR = "data-moura-stargazers";
  const LABEL = "Stargazers";

  // Octicon "people" (16px), same markup GitHub uses for octicons.
  const PEOPLE_PATH =
    "M2 5.5a3.5 3.5 0 1 1 5.898 2.549 5.508 5.508 0 0 1 3.034 4.084.75.75 0 1 1-1.482.235 " +
    "4 4 0 0 0-7.9 0 .75.75 0 0 1-1.482-.236A5.507 5.507 0 0 1 3.102 8.05 3.493 3.493 0 0 1 " +
    "2 5.5ZM11 4a3.001 3.001 0 0 1 2.22 5.018 5.01 5.01 0 0 1 2.56 3.012.749.749 0 0 1-.885.954" +
    ".752.752 0 0 1-.549-.514 3.507 3.507 0 0 0-2.522-2.372.75.75 0 0 1-.574-.73v-.352a.75.75 0 0 1 " +
    ".416-.672A1.5 1.5 0 0 0 11 5.5.75.75 0 0 1 11 4Zm-5.5-.5a2 2 0 1 0-.001 3.999A2 2 0 0 0 5.5 3.5Z";

  function buildItem(base, dropdownBtn) {
    const sampleItem = dropdownBtn.parentElement;
    const item = document.createElement("div");
    item.className = sampleItem.className;
    item.setAttribute(ITEM_ATTR, base);

    const a = document.createElement("a");
    a.href = `${base}/stargazers`;
    // Same classes as the dropdown IconButton, minus the "hide when narrow" one,
    // so the button keeps working on small screens.
    a.className = [...dropdownBtn.classList]
      .filter((c) => !/HiddenWhenNarrow/i.test(c))
      .join(" ");
    a.setAttribute("data-component", "IconButton");
    a.setAttribute("data-testid", "stargazers-button");
    a.setAttribute("data-no-visuals", "true");
    a.setAttribute("data-size", dropdownBtn.getAttribute("data-size") || "small");
    a.setAttribute("data-variant", dropdownBtn.getAttribute("data-variant") || "default");
    a.appendChild(octicon("people", PEOPLE_PATH));
    item.appendChild(a);

    attachTooltip(a, item, LABEL, sampleItem.querySelector('[data-component="Tooltip"]')?.className);
    return item;
  }

  function sync() {
    const base = repoPath();
    const dropdownBtn = document.querySelector('[data-testid="star-dropdown-button"]');
    const existing = document.querySelectorAll(`[${ITEM_ATTR}]`);
    const wanted = !!(base && dropdownBtn && hasSettingsTab(base));

    // Drop stale buttons (other repo, lost permissions, re-rendered group).
    for (const el of existing) {
      const ok =
        wanted &&
        el.getAttribute(ITEM_ATTR) === base &&
        el.nextElementSibling === dropdownBtn.parentElement;
      if (!ok) el.remove();
    }

    if (!wanted || document.querySelector(`[${ITEM_ATTR}]`)) return;

    const dropdownItem = dropdownBtn.parentElement;
    dropdownItem.parentElement.insertBefore(buildItem(base, dropdownBtn), dropdownItem);
  }

  watchRepo(sync);
})();
