// Builds page elements and icons node by node, since Trusted Types policies block innerHTML.
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later

// eslint-disable-next-line no-unused-vars
var MouraDom = (() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  /** Properties that start with "on" are event listeners; the rest are properties or attributes. */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key in node && key !== 'role') node[key] = value;
      else node.setAttribute(key, value);
    }
    node.append(...children.flat().filter((child) => child != null && child !== false));
    return node;
  }

  /** A 24x24 icon from an SVG path. Extra attributes go on the <svg>. */
  function svgIcon(d, attributes = {}) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, value);
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
    return svg;
  }

  return { el, svgIcon };
})();
