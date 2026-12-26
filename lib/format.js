// Times, written and read, and file sizes.
// Part of https://github.com/RMoura98/moura-userscripts. License: AGPL-3.0-or-later

// eslint-disable-next-line no-unused-vars
var MouraFormat = (() => {
  'use strict';

  /** 83 -> "1:23" */
  function formatTime(total) {
    const s = Math.round(total);
    const parts = s >= 3600 ? [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60] : [Math.floor(s / 60), s % 60];
    return parts.map((n, i) => (i ? String(n).padStart(2, '0') : n)).join(':');
  }

  /** Seconds from "83", "1:23", "1:23.5" or "1:02:03"; null when empty, NaN when it isn't a time. */
  function parseTime(text) {
    const value = text.trim().replace(',', '.');
    if (!value) return null;
    if (!/^(\d+:){0,2}\d+(\.\d+)?$/.test(value)) return NaN;
    const parts = value.split(':').map(Number);
    if (parts.slice(1).some((n) => n >= 60)) return NaN;
    return parts.reduce((total, n) => total * 60 + n, 0);
  }

  /** 83.52 -> "1:23.5" */
  function formatMoment(seconds) {
    const tenths = Math.round(seconds * 10);
    return formatTime(Math.floor(tenths / 10)) + (tenths % 10 ? `.${tenths % 10}` : '');
  }

  /** 3900000 -> "4 MB"; "" when unknown */
  function formatSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
    return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
  }

  return { formatTime, formatMoment, formatSize, parseTime };
})();
