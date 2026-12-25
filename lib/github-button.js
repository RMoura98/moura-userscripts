// Parts for adding buttons to a repository's header on GitHub.
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later
// Needs dom.js and page.js.

// eslint-disable-next-line no-unused-vars
var MouraGitHub = (() => {
  'use strict';

  const { svgIcon } = MouraDom;
  const { watchPage } = MouraPage;

  /** "/owner/repo" for the current page, or null. */
  function repoPath() {
    const [, owner, repo] = location.pathname.split("/");
    return owner && repo ? `/${owner}/${repo}` : null;
  }

  /** Settings tab is only rendered for people who can administer the repo. */
  function hasSettingsTab(base) {
    return !!document.querySelector(
      [
        'a[data-tab-item="settings"]',
        'a[data-tab-item="settings-tab"]',
        "a#settings-tab",
        `a[href="${CSS.escape(base)}/settings"]`,
      ].join(",")
    );
  }

  /** A 16px icon with the markup GitHub uses for its own. */
  function octicon(name, d) {
    const svg = svgIcon(d, {
      "data-component": "Octicon", focusable: "false", class: `octicon octicon-${name}`, viewBox: "0 0 16 16",
      width: "16", height: "16", fill: "currentColor", display: "inline-block", overflow: "visible",
    });
    svg.style.verticalAlign = "text-bottom";
    return svg;
  }

  let uid = 0;

  /** GitHub's own kind of tooltip, below the button. item holds both; className is a native tooltip's, if there is one. */
  function attachTooltip(btn, item, label, className) {
    const tip = document.createElement("span");
    tip.id = `moura-tip-${label.toLowerCase().replace(/\W+/g, "-")}-${++uid}`;
    tip.className = className || "prc-TooltipV2-Tooltip-tLeuB";
    tip.setAttribute("data-component", "Tooltip");
    tip.setAttribute("data-direction", "s");
    tip.setAttribute("aria-hidden", "true");
    tip.textContent = label;
    const popover = typeof tip.showPopover === "function";
    if (popover) tip.setAttribute("popover", "manual");
    item.appendChild(tip);
    btn.setAttribute("aria-labelledby", tip.id);

    const show = () => {
      if (!popover) return;
      try {
        tip.showPopover();
      } catch {
        return;
      }
      const r = btn.getBoundingClientRect();
      const w = tip.offsetWidth;
      tip.style.top = `${r.bottom + window.scrollY + 4}px`;
      tip.style.left = `${r.left + window.scrollX + r.width / 2 - w / 2}px`;
    };
    const hide = () => {
      if (!popover) return;
      try {
        tip.hidePopover();
      } catch {
        /* already hidden */
      }
    };
    btn.addEventListener("mouseenter", show);
    btn.addEventListener("focus", show);
    btn.addEventListener("mouseleave", hide);
    btn.addEventListener("blur", hide);
    btn.addEventListener("click", hide);
  }

  /** Runs sync now and whenever GitHub changes the page. Returns the function that asks for another run. */
  function watchRepo(sync) {
    sync();
    const schedule = watchPage(sync);
    ["turbo:load", "turbo:render", "soft-nav:end", "popstate"].forEach((ev) => window.addEventListener(ev, schedule));
    return schedule;
  }

  return { repoPath, hasSettingsTab, octicon, attachTooltip, watchRepo };
})();
