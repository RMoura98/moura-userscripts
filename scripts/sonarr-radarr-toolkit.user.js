// ==UserScript==
// @name         Sonarr & Radarr Toolkit – faster searches, quick search, a queue fixer and more
// @icon         https://www.google.com/s2/favicons?sz=64&domain=sonarr.tv
// @namespace    https://github.com/RMoura98/moura-userscripts
// @author       @RMoura98
// @license      AGPL-3.0-or-later
// @version      2026-12-26.1
// @description  Shows interactive search results as each indexer answers, compares releases with what you have, copies magnets, finds anything with Ctrl+K, fixes stuck downloads, and says why something is missing.
// @include      /^https?:\/\/[^/]*(sonarr|radarr)[^/]*\/.*$/
// @include      /^https?:\/\/[^/]+:(8989|7878)\/.*$/
// @include      /^https?:\/\/[^/]+\/(sonarr|radarr)(\/.*)?$/
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/dom.js#sha256=CbkWQmvNSp3Dg/5//xp0xRbqwYgx1Qj7xrcoi05dO5s=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/8b860a9605a2f704b0e950961a87efb2941a9f0a/lib/net.js#sha256=o0xEUh3ciHBwCvaUD7vCBkWX4z65Cbqw4/ct2+VKU/g=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/page.js#sha256=NkVkfmdttBMY2s4XZP7n9bZCu69NCoq4VJlw5x7m7Fw=
// @require      https://raw.githubusercontent.com/RMoura98/moura-userscripts/ff9d8164a92cc38167f68ee7f5fe4d524b85f573/lib/menu-toggles.js#sha256=wJ12kupgjDPXVrt4vFv+iRAB/pjuI6xjtNZMX+fRnX4=
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @grant        GM_setClipboard
// @grant        unsafeWindow
// @connect      *
// @updateURL    https://github.com/RMoura98/moura-userscripts/raw/main/scripts/sonarr-radarr-toolkit.user.js
// @downloadURL  https://github.com/RMoura98/moura-userscripts/raw/main/scripts/sonarr-radarr-toolkit.user.js
// ==/UserScript==

/* global MouraDom, MouraNet, MouraPage, MouraMenu */
(async () => {
  'use strict';

  const page = unsafeWindow;
  const settings = () => page.Sonarr || page.Radarr;
  if (!settings()) return; // neither of them, or their sign-in page

  // The page starts with a stub, and the app downloads the rest of its settings after that.
  for (let tries = 0; !settings().apiKey; tries += 1) {
    if (tries === 600) return; // a minute
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  const { apiRoot, apiKey } = settings();

  const { el, svgIcon } = MouraDom;

  // Both apps forget a search 30 minutes after it ends, and its results can't be grabbed after that.
  const CACHE_MS = 25 * 60 * 1000;
  const INDEXER_TIMEOUT_MS = 120 * 1000;
  const JUST_AIRED_MS = 24 * 60 * 60 * 1000;

  const WRENCH = 'M22.7 19l-9.1-9.1c.9-2.3.4-5-1.5-6.9-2-2-5-2.4-7.4-1.3L9 6 6 9 1.6 4.7C.4 7.1.9 10.1 2.9 12.1c1.9 1.9 4.6 2.4 6.9 1.5l9.1 9.1c.4.4 1 .4 1.4 0l2.3-2.3c.5-.4.5-1.1.1-1.4z';
  const COPY = 'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z';
  const CHECK = 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z';
  const MAGNIFIER = 'M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z';
  const HEART = 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z';

  // ---------------- Settings ----------------

  const enabled = MouraMenu.menuToggles([
    { key: 'liveResults', label: 'Search results as they arrive', on: true },
    { key: 'cache', label: 'Remember recent searches', on: true },
    { key: 'compare', label: 'Compare releases with what I have', on: true },
    { key: 'copyLink', label: 'Copy button on releases', on: true },
    { key: 'palette', label: 'Quick search (Ctrl+K)', on: true },
    { key: 'missingReasons', label: 'Why is it missing?', on: true },
    { key: 'queueFixer', label: 'Queue fixer', on: true },
  ], () => refresh());

  const prowlarr = () => ({
    url: String(GM_getValue('prowlarrUrl', '')).trim().replace(/\/+$/, ''),
    key: String(GM_getValue('prowlarrApiKey', '')).trim(),
  });
  const hasProwlarr = () => Boolean(prowlarr().url && prowlarr().key);

  function setUpProwlarr() {
    const url = prompt('Prowlarr address, as you open it in this browser.\nLeave empty to turn it off.', prowlarr().url || 'http://');
    if (url === null) return;
    const clean = url.trim() === 'http://' ? '' : url.trim();
    if (clean && !/^https?:\/\/[^/]/.test(clean)) {
      alert('The address has to start with http:// or https://');
      return;
    }
    if (!clean) {
      GM_setValue('prowlarrUrl', '');
      GM_setValue('prowlarrApiKey', '');
      refresh();
      return;
    }
    const key = prompt(`Prowlarr API key (Prowlarr → Settings → General).${prowlarr().key ? '\nLeave empty to keep the current one.' : ''}`, '');
    if (key === null) return;
    GM_setValue('prowlarrUrl', clean);
    if (key.trim()) GM_setValue('prowlarrApiKey', key.trim());
    refresh();
  }
  GM_registerMenuCommand('Set up Prowlarr…', setUpProwlarr);

  // ---------------- The app: API, store and React ----------------
  // Radarr began as a copy of Sonarr, so most of this works in both. APP holds what differs.

  const appFetch = (path, { method = 'GET', body } = {}) => page.fetch(`${apiRoot}/${path}`, {
    method,
    headers: { 'X-Api-Key': apiKey, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });

  async function api(path, options) {
    const res = await appFetch(path, options);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `${APP.name} answered ${res.status}`);
    return res.json().catch(() => null);
  }

  /** Runs at most `size` jobs at a time. */
  function limiter(size) {
    let running = 0;
    const waiting = [];
    const next = () => {
      if (running >= size || !waiting.length) return;
      running += 1;
      waiting.shift()().finally(() => {
        running -= 1;
        next();
      });
    };
    return (job) => new Promise((resolve, reject) => {
      waiting.push(() => job().then(resolve, reject));
      next();
    });
  }

  /** The first value `pick` finds in the props of the components around an element. */
  function fromReact(node, pick, depth = 25) {
    const key = node && Object.keys(node).find((name) => name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$'));
    for (let fiber = key && node[key], i = 0; fiber && i < depth; fiber = fiber.return, i += 1) {
      const found = fiber.memoizedProps && pick(fiber.memoizedProps);
      if (found) return found;
    }
    return null;
  }

  let knownStore;
  function store() {
    knownStore ||= fromReact(document.querySelector('#root > *'), (props) => props.store?.dispatch && props.store, 200);
    return knownStore;
  }
  const setReleases = (state) => store()?.dispatch({ type: 'base/set', payload: { section: 'releases', ...state } });

  // The class names end in a hash that changes between versions, so they're looked up by their start.
  const byClass = (name, root = document) => root.querySelector(`[class*="${name}-"]`);

  function ago(date) {
    const minutes = Math.max(0, Math.round((Date.now() - new Date(date)) / 60000));
    if (minutes < 1) return 'just now';
    const [n, unit] = minutes < 60 ? [minutes, 'minute']
      : minutes < 2880 ? [Math.round(minutes / 60), 'hour'] : [Math.round(minutes / 1440), 'day'];
    return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  }

  /** 2254857830 -> "2.1 GiB", in the units both apps use */
  function sizeText(bytes) {
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    const power = bytes > 0 ? Math.min(units.length - 1, Math.floor(Math.log2(bytes) / 10)) : 0;
    return `${Number((bytes / 1024 ** power).toFixed(1))} ${units[power]}`;
  }

  // ---------------- Interactive search ----------------
  // The app's own release requests are answered from here. Each search is one entry that outlives the
  // dialog, so it can be reopened, joined while it's still running, or answered from the cache.

  const searches = new Map(); // "episodeId=1" -> entry
  const parseSlot = limiter(6);
  let waitingGrabs = 0;

  const releaseKey = ({ indexerId, guid }) => `${indexerId}_${guid}`;
  const running = (entry) => !entry.done;

  function findSearch(key) {
    const entry = searches.get(key);
    if (!entry || running(entry)) return entry;
    if (enabled('cache') && Date.now() - entry.doneAt < CACHE_MS) return entry;
    searches.delete(key);
    return null;
  }

  function startSearch(key) {
    const entry = { key, params: new URLSearchParams(key), requests: new Set(), bar: null, early: new Map(), done: false };
    searches.set(key, entry);
    // Prowlarr answers an indexer's requests one after the other, so the early ones go first.
    const early = new Promise((resolve) => {
      if (!enabled('liveResults') || !hasProwlarr()) {
        resolve();
        return;
      }
      searchProwlarr(entry, resolve).catch((error) => {
        entry.problem = error.message;
        refresh();
      }).finally(resolve);
      setTimeout(resolve, 2000);
    });
    entry.finished = early.then(() => appFetch(`release?${key}`))
      .then(async (res) => ({ status: res.status, text: await res.text() }), () => ({ status: 0, text: '' }))
      .then((answer) => finishSearch(entry, answer));
    return entry;
  }

  function finishSearch(entry, answer) {
    entry.done = true;
    entry.doneAt = Date.now();
    entry.answer = answer;
    let data = null;
    try { data = JSON.parse(answer.text); } catch { /* an error page */ }
    entry.items = answer.status === 200 && Array.isArray(data) ? data : null;
    if (!entry.items && searches.get(entry.key) === entry) searches.delete(entry.key);

    for (const xhr of entry.requests) respond(xhr, answer);
    entry.requests.clear();
    if (entry.bar?.isConnected) {
      setReleases(entry.items
        ? { isFetching: false, isPopulated: true, error: null, items: entry.items }
        : { isFetching: false, isPopulated: false, error: { status: answer.status, responseJSON: data || {} } });
    }
    entry.bar = null;
    refresh();
  }

  /** Throws the remembered results away and searches again, in the dialog that's open. */
  function searchAgain(entry, bar) {
    searches.delete(entry.key);
    setReleases({ isFetching: true, isPopulated: false, error: null, items: [] });
    startSearch(entry.key).bar = bar;
    refresh();
  }

  const isShown = (entry) => entry.requests.size > 0 || Boolean(entry.bar?.isConnected);

  function showEarly(entry) {
    if (!running(entry) || !isShown(entry) || !entry.early.size) return;
    const grabbing = new Set((store()?.getState().releases.items || []).filter((item) => item.isGrabbing).map((item) => item.guid));
    const items = [...entry.early.values()]
      .sort((a, b) => a.rejections.length - b.rejections.length || b.qualityWeight - a.qualityWeight
        || b.customFormatScore - a.customFormatScore || (b.seeders || 0) - (a.seeders || 0))
      .map((item, index) => ({ ...item, releaseWeight: index, isGrabbing: grabbing.has(item.guid) }));
    // Still "fetching", so the app keeps its loading animation above the rows.
    setReleases({ isFetching: true, isPopulated: true, error: null, items });
  }

  // ---------------- Early results, from Prowlarr ----------------

  const fieldOf = (indexer, name) => indexer.fields.find((field) => field.name === name)?.value;
  const pad = (n) => String(n).padStart(2, '0');

  /** The same clean-up the app gives a title before searching for it. */
  const cleanTitle = (title) => title.replace(/^the\s/i, '').replace(/&/g, 'and').replace(/[`'.´‘’]/g, '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}_]+/gu, ' ').trim();

  const withCategories = (categories, params) => (categories.length ? { ...params, cat: categories.join(',') } : null);

  const SONARR = {
    name: 'Sonarr',
    itemId: 'episodeId',
    unknownItems: 'includeUnknownSeriesItems',
    searchCommand: (ids) => ({ name: 'EpisodeSearch', episodeIds: ids }),
    isSearch: (query) => /(^|&)(episodeId|seasonNumber)=/.test(query),

    async target(params) {
      const episodeId = params.get('episodeId');
      const episode = episodeId ? await api(`episode/${episodeId}`) : null;
      const media = await api(`series/${episode ? episode.seriesId : params.get('seriesId')}`);
      return { media, episode, seasonNumber: Number(params.get('seasonNumber')) };
    },

    /** What to ask one indexer, or null when Sonarr wouldn't ask it (or would need too many requests). */
    query(indexer, { media: series, episode, seasonNumber }) {
      const title = cleanTitle(series.title);
      const categories = fieldOf(indexer, 'categories') || [];
      const animeCategories = fieldOf(indexer, 'animeCategories') || [];

      if (series.seriesType === 'anime') {
        if (!episode) return fieldOf(indexer, 'animeStandardFormatSearch') ? withCategories(animeCategories, { t: 'tvsearch', q: title, season: seasonNumber }) : null;
        const number = episode.sceneAbsoluteEpisodeNumber ?? episode.absoluteEpisodeNumber;
        return number ? withCategories(animeCategories, { t: 'search', q: `${title} ${pad(number)}` }) : null;
      }
      if (!episode) return withCategories(categories, { t: 'tvsearch', q: title, season: seasonNumber || '00' });
      if (episode.seasonNumber === 0) return withCategories([...categories, ...animeCategories], { t: 'search', q: `${title} ${cleanTitle(episode.title)}` });
      if (series.seriesType === 'daily' && episode.airDate) {
        const [year, month, day] = episode.airDate.split('-');
        return withCategories(categories, { t: 'tvsearch', q: title, season: year, ep: `${month}/${day}` });
      }
      return withCategories(categories, {
        t: 'tvsearch', q: title,
        season: episode.sceneSeasonNumber ?? episode.seasonNumber,
        ep: episode.sceneEpisodeNumber ?? episode.episodeNumber,
      });
    },

    /** The part of a table row that only Sonarr has, and why it isn't what was searched for. */
    row(parsed, { media: series, episode, seasonNumber }) {
      const info = parsed.parsedEpisodeInfo;
      if (!info) return null;
      const episodes = parsed.episodes || [];
      const wanted = episode ? episodes.some(({ id }) => id === episode.id) : info.seasonNumber === seasonNumber;
      const problems = [];
      if (!parsed.series) problems.push('Unknown Series');
      else if (parsed.series.id !== series.id) problems.push('Wrong series');
      else if (!wanted) problems.push(episode ? 'Wrong episode' : 'Wrong season');
      if (episode && info.fullSeason) problems.push('Full season pack');
      const numbers = (key) => episodes.map((each) => each[key]).filter((n) => n != null);
      return { info, problems, fields: {
        indexerFlags: 0,
        seriesTitle: info.seriesTitle, seasonNumber: info.seasonNumber,
        episodeNumbers: info.episodeNumbers || [], absoluteEpisodeNumbers: info.absoluteEpisodeNumbers || [],
        mappedSeriesId: parsed.series?.id, mappedSeasonNumber: episodes[0]?.seasonNumber,
        mappedEpisodeNumbers: numbers('episodeNumber'), mappedAbsoluteEpisodeNumbers: numbers('absoluteEpisodeNumber'),
        mappedEpisodeInfo: episodes.map((each) => ({ id: each.id, seasonNumber: each.seasonNumber, episodeNumber: each.episodeNumber, absoluteEpisodeNumber: each.absoluteEpisodeNumber, title: each.title })),
        fullSeason: info.fullSeason, isDaily: info.isDaily, special: info.special,
        episodeRequested: wanted, downloadAllowed: Boolean(parsed.series && episodes.length),
      } };
    },

    /** Finds the files a release would replace, and how many episodes it would add. */
    async owned({ media: series, episode, seasonNumber }) {
      const [episodes, files] = await Promise.all([
        api(`episode?seriesId=${series.id}&seasonNumber=${episode ? episode.seasonNumber : seasonNumber}`),
        api(`episodefile?seriesId=${series.id}`),
      ]);
      const fileById = new Map(files.map((file) => [file.id, file]));
      const fileOf = new Map(episodes.map(({ id, episodeFileId }) => [id, fileById.get(episodeFileId)]));
      return (release) => {
        if (release.mappedSeriesId !== series.id) return null;
        const mapped = (release.mappedEpisodeInfo || []).map(({ id }) => fileOf.get(id));
        return { files: [...new Set(mapped.filter(Boolean))], added: mapped.filter((file) => !file).length };
      };
    },

    history: async (id) => (await api(`history?episodeId=${id}&pageSize=10&sortKey=date&sortDirection=descending`)).records,
    missingRow: (props) => props.airDateUtc && props.series && props,
    missingTitle: (row) => byClass('EpisodeTitleLink-link', row),
    unmonitored(episode, { series }) {
      if (!episode.monitored) return ['Not monitored', 'default', 'This episode isn’t monitored, so Sonarr won’t look for it'];
      return series.monitored ? null : ['Series not monitored', 'default', 'The series isn’t monitored, so Sonarr won’t look for it'];
    },
    notOut: ({ airDateUtc }) => (Date.now() - new Date(airDateUtc) < JUST_AIRED_MS ? ['Just aired', `Aired ${ago(airDateUtc)}`] : null),
  };

  const RADARR = {
    name: 'Radarr',
    itemId: 'movieId',
    unknownItems: 'includeUnknownMovieItems',
    searchCommand: (ids) => ({ name: 'MoviesSearch', movieIds: ids }),
    isSearch: (query) => /(^|&)movieId=/.test(query),

    target: async (params) => ({ media: await api(`movie/${params.get('movieId')}`) }),

    query(indexer, { media: movie }) {
      const year = movie.year && !fieldOf(indexer, 'removeYear') ? ` ${movie.year}` : '';
      return withCategories(fieldOf(indexer, 'categories') || [], { t: 'search', q: cleanTitle(movie.title) + year });
    },

    row(parsed, { media: movie }) {
      const info = parsed.parsedMovieInfo;
      if (!info) return null;
      const problems = [];
      if (!parsed.movie?.id) problems.push('Unknown Movie. Unable to match to correct movie using release title.');
      else if (parsed.movie.id !== movie.id) problems.push('Wrong movie');
      return { info, problems, fields: {
        indexerFlags: [], movieTitles: info.movieTitles || [], edition: info.edition,
        mappedMovieId: parsed.movie?.id, movieRequested: !problems.length, downloadAllowed: Boolean(parsed.movie?.id),
      } };
    },

    owned: async ({ media: movie }) => (release) => (release.mappedMovieId === movie.id && movie.movieFile ? { files: [movie.movieFile], added: 0 } : null),

    history: async (id) => (await api(`history/movie?movieId=${id}`)).sort((a, b) => new Date(b.date) - new Date(a.date)),
    missingRow: (props) => props.titleSlug && props.columns && props.onSelectedChange && props,
    missingTitle: (row) => row.querySelector('a[href*="/movie/"]'),
    unmonitored: (movie) => (movie.monitored ? null : ['Not monitored', 'default', 'This movie isn’t monitored, so Radarr won’t look for it']),
    notOut({ isAvailable, inCinemas, digitalRelease, physicalRelease }) {
      const day = (date) => new Date(date).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
      const dates = [['In cinemas', inCinemas], ['Digital', digitalRelease], ['Physical', physicalRelease]]
        .filter(([, date]) => date).map(([name, date]) => `${name}: ${day(date)}`).join('\n') || 'No release dates yet';
      if (!isAvailable) return ['Not out yet', dates];
      const homeRelease = [digitalRelease, physicalRelease].filter(Boolean);
      return homeRelease.length && homeRelease.every((date) => new Date(date) > Date.now()) ? ['Only in cinemas', dates] : null;
    },
  };

  const APP = page.Radarr ? RADARR : SONARR;

  /** What a search is for, with its quality profile. */
  async function loadTarget(params) {
    const target = await APP.target(params);
    target.profile = await api(`qualityprofile/${target.media.qualityProfileId}`);
    return target;
  }

  /** Where a quality stands in a profile; higher is better, -1 when it isn't there. */
  const rankOf = ({ items }, quality) => items.findIndex((item) => (item.quality ? [item] : item.items).some((each) => each.quality.id === quality.quality.id));

  async function searchProwlarr(entry, onsent) {
    const [indexers, target] = await Promise.all([api('indexer'), loadTarget(entry.params)]);
    const { media } = target;

    const jobs = indexers
      .filter((indexer) => indexer.enableInteractiveSearch && (!indexer.tags.length || indexer.tags.some((tag) => media.tags.includes(tag))))
      // Prowlarr adds its indexers with addresses that end in its own id: http://prowlarr:9696/12/
      .map((indexer) => ({ indexer, id: String(fieldOf(indexer, 'baseUrl') || '').match(/\/(\d+)\/?$/)?.[1], query: APP.query(indexer, target) }))
      .filter((job) => job.id && job.query);
    if (!jobs.length) return;

    entry.progress = { answered: 0, failed: 0, total: jobs.length };
    refresh();
    const answers = jobs.map(async ({ indexer, id, query }) => {
      try {
        const found = await askIndexer(id, query);
        const fresh = found.filter((release) => !entry.early.has(release.guid));
        const items = await Promise.all(fresh.map((release) => parseSlot(async () => (running(entry) ? earlyItem(release, indexer, target) : null))));
        for (const item of items) if (item && !entry.early.has(item.guid)) entry.early.set(item.guid, item);
      } catch (error) {
        entry.progress.failed += 1;
        if (error.fatal) entry.problem = error.message;
      }
      entry.progress.answered += 1;
      showEarly(entry);
      refresh();
    });
    setTimeout(onsent, 100);
    await Promise.all(answers);
  }

  async function askIndexer(id, query) {
    const { url, key } = prowlarr();
    const { status, data } = await MouraNet.request('GET', `${url}/${id}/api?${new URLSearchParams({ ...query, extended: 1, limit: 100 })}`, {
      headers: { 'X-Api-Key': key }, timeout: INDEXER_TIMEOUT_MS, responseType: 'text',
    }).catch(() => { throw Object.assign(new Error('Couldn’t reach Prowlarr'), { fatal: true }); });
    if (status === 401 || status === 403) throw Object.assign(new Error('Prowlarr refused the API key'), { fatal: true });
    const xml = new DOMParser().parseFromString(String(data), 'text/xml');
    if (status !== 200 || !xml.querySelector('rss')) throw new Error(`Indexer answered ${status}`);

    return [...xml.querySelectorAll('item')].map((item) => {
      const text = (tag) => item.getElementsByTagName(tag)[0]?.textContent || '';
      const attrs = {};
      for (const node of item.getElementsByTagName('*')) if (node.localName === 'attr') attrs[node.getAttribute('name')] = node.getAttribute('value');
      const seeders = attrs.seeders === undefined ? undefined : Number(attrs.seeders);
      return {
        guid: text('guid'),
        title: text('title'),
        downloadUrl: text('link'),
        infoHash: attrs.infohash,
        infoUrl: text('comments').replace(/#comments$/, ''),
        publishDate: new Date(text('pubDate')),
        size: Number(text('size')) || 0,
        seeders,
        leechers: attrs.peers === undefined ? undefined : Math.max(0, Number(attrs.peers) - (seeders || 0)),
      };
    }).filter((release) => release.guid && release.title);
  }

  /** A release the way the app's table expects it. The app itself reads the title, so quality and formats are real. */
  async function earlyItem(release, indexer, target) {
    const parsed = await api(`parse?${new URLSearchParams({ title: release.title })}`).catch(() => null);
    const row = parsed && APP.row(parsed, target);
    if (!row) return null;
    const { quality } = row.info;
    const { items } = target.profile;
    const position = rankOf(target.profile, quality);
    const rejections = [...row.problems];
    if (!items[position]?.allowed) rejections.push(`${quality.quality.name} is not wanted in profile`);

    const minutes = Math.max(0, (Date.now() - release.publishDate) / 60000) || 0;
    return {
      ...release,
      publishDate: Number.isNaN(+release.publishDate) ? new Date().toISOString() : release.publishDate.toISOString(),
      age: Math.floor(minutes / 1440), ageHours: minutes / 60, ageMinutes: minutes,
      indexerId: indexer.id, indexer: indexer.name, protocol: indexer.protocol,
      quality, qualityWeight: position * 100 + quality.revision.real * 10 + quality.revision.version,
      languages: parsed.languages || row.info.languages || [], languageWeight: 0,
      customFormats: parsed.customFormats || [], customFormatScore: parsed.customFormatScore || 0,
      rejections, rejected: rejections.length > 0, approved: !rejections.length,
      ...row.fields,
    };
  }

  // ---------------- The app's release requests ----------------

  const calls = new WeakMap(); // request -> { method, url }
  const { open, send } = page.XMLHttpRequest.prototype;

  /** Ends a request that was never sent, with an answer that's already here. */
  function respond(xhr, { status, text }) {
    const values = { readyState: 4, status, statusText: status === 200 ? 'OK' : '', responseText: text, response: text };
    for (const [name, value] of Object.entries(values)) Object.defineProperty(xhr, name, { value, configurable: true });
    xhr.getAllResponseHeaders = () => 'content-type: application/json\r\n';
    xhr.dispatchEvent(new page.Event(status ? 'load' : 'error'));
  }

  function answerSearch(xhr, key) {
    const entry = findSearch(key) || startSearch(key);
    if (!running(entry)) {
      setTimeout(() => respond(xhr, entry.answer));
      return;
    }
    entry.requests.add(xhr);
    // Closing the dialog only lets go of the search: it goes on, and reopening the dialog joins it.
    xhr.abort = () => {
      if (entry.requests.delete(xhr)) xhr.dispatchEvent(new page.Event('abort'));
    };
    setTimeout(() => showEarly(entry));
  }

  /** The app can only grab what its own search found, so grabbing an early result waits for that search. */
  async function answerGrab(xhr, body) {
    let release = {};
    try { release = JSON.parse(body); } catch { /* sent on as it is */ }
    const entries = [...searches.values()];
    const early = entries.find((entry) => running(entry) && entry.early.has(release.guid));
    if (early) {
      waitingGrabs += 1;
      early.grabs = (early.grabs || 0) + 1;
      refresh();
      await early.finished;
      waitingGrabs -= 1;
      // The same release can come from two indexers, and the app keeps only one of them.
      const final = early.items?.find((item) => item.guid === release.guid);
      if (final) release.indexerId = final.indexerId;
      store()?.dispatch({ type: 'releases/updateRelease', payload: { guid: release.guid, isGrabbing: true } });
      body = JSON.stringify(release);
    }
    xhr.addEventListener('load', () => {
      for (const entry of searches.values()) {
        const item = entry.items?.find((each) => releaseKey(each) === releaseKey(release));
        if (!item) continue;
        if (xhr.status === 404) searches.delete(entry.key); // the app forgot this search, so a new one is needed
        else if (xhr.status < 300) {
          Object.assign(item, { isGrabbed: true });
          entry.answer = { ...entry.answer, text: JSON.stringify(entry.items) };
        }
      }
    });
    send.call(xhr, body);
  }

  page.XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    calls.set(this, { method: String(method).toUpperCase(), url: String(url) });
    return open.call(this, method, url, ...rest);
  };
  page.XMLHttpRequest.prototype.send = function (body) {
    const { method, url } = calls.get(this) || {};
    const [path, query = ''] = (url || '').split('?');
    if (path === `${apiRoot}/release` && (enabled('liveResults') || enabled('cache'))) {
      if (method === 'GET' && APP.isSearch(query)) return answerSearch(this, query);
      if (method === 'POST') return void answerGrab(this, body);
    }
    return send.call(this, body);
  };
  page.addEventListener('beforeunload', (event) => {
    if (waitingGrabs) event.preventDefault();
  });

  // ---------------- The line above the results ----------------

  function drawSearchBar() {
    const container = byClass('InteractiveSearch-filterMenuContainer');
    if (!container) return;
    const payload = fromReact(container, (props) => props.searchPayload);
    const key = payload && new URLSearchParams(payload).toString();
    const entry = key && searches.get(key);
    let bar = container.querySelector('.moura-search');
    if (!bar) {
      bar = el('div', { className: 'moura-search', role: 'status' });
      container.prepend(bar);
    }

    let text = '';
    let action = null;
    if (entry && running(entry)) {
      const { answered, failed, total } = entry.progress || {};
      if (total) {
        text = answered < total ? `${answered} of ${total} indexers answered` : `All indexers answered, ${APP.name} is checking the releases`;
        if (failed) text += ` · ${failed} failed`;
      }
      if (entry.problem) text = `${entry.problem}, so results come at the end`;
      if (entry.grabs) text += ' · grabbing when the search ends';
      if (enabled('liveResults') && (!hasProwlarr() || entry.problem)) action = ['Set up Prowlarr to see results as they arrive', setUpProwlarr];
    } else if (entry && enabled('cache')) {
      text = `Searched ${ago(entry.doneAt)}`;
      action = ['Search again', () => searchAgain(entry, bar)];
    }

    const signature = `${key}|${text}|${action?.[0]}`;
    if (bar.dataset.signature === signature) return;
    bar.dataset.signature = signature;
    bar.replaceChildren(...[text && el('span', {}, text), action && el('button', { type: 'button', className: 'moura-link', onclick: action[1] }, action[0])].filter(Boolean));
  }

  // ---------------- Each release: compared with what you have, and a copy button ----------------

  const ownedBy = new WeakMap(); // results on screen -> what's owned, read again each time the search opens

  function ownedFor(container, payload) {
    let known = ownedBy.get(container);
    if (!known) {
      known = { find: null };
      ownedBy.set(container, known);
      loadTarget(new URLSearchParams(payload)).then(async (target) => {
        known.profile = target.profile;
        known.find = await APP.owned(target);
        refresh();
      }).catch(() => null); // without it there's just nothing to compare
    }
    return known.find && known;
  }

  /** "+2.1 GiB, 720p → 1080p", or null when there's no file to compare with. */
  function compare(release, { find, profile }) {
    const { files = [], added = 0 } = find(release) || {};
    if (!files.length) return null;
    const total = files.reduce((sum, file) => sum + file.size, 0);
    const change = release.size - total;
    const parts = [`${change < 0 ? '−' : '+'}${sizeText(Math.abs(change))}`];

    const names = [...new Set(files.map((file) => file.quality.quality.name))];
    const heights = new Set(files.map((file) => file.quality.quality.resolution));
    const { name, resolution } = release.quality.quality;
    if (names.length === 1 && names[0] === name) parts.push('same quality');
    else if (heights.size > 1) parts.push(`mixed → ${resolution}p`);
    else if (resolution && !heights.has(resolution) && !heights.has(0)) parts.push(`${[...heights][0]}p → ${resolution}p`);
    else parts.push(`${names.length > 1 ? 'mixed' : names[0]} → ${name}`);

    const score = files.length === 1 ? (release.customFormatScore || 0) - (files[0].customFormatScore || 0) : 0;
    if (score) parts.push(`score ${score > 0 ? '+' : '−'}${Math.abs(score)}`);
    if (added) parts.push(`adds ${added} episode${added === 1 ? '' : 's'}`);

    const ranks = files.map((file) => rankOf(profile, file.quality));
    const rank = rankOf(profile, release.quality);
    const kind = rank > Math.max(...ranks) ? 'better' : rank < Math.min(...ranks) ? 'worse' : 'same';
    return { text: parts.join(', '), kind, title: `You have: ${names.join(', ')}, ${sizeText(total)}` };
  }

  /**
   * What to copy for a release. Links that go through Prowlarr or a private indexer carry the user's
   * API key, so those are never copied; the release's page is copied instead.
   */
  function linkOf({ magnetUrl, infoHash, downloadUrl, infoUrl, title }) {
    if (/^magnet:/i.test(magnetUrl || '')) return ['magnet', magnetUrl];
    if (/^magnet:/i.test(downloadUrl || '')) return ['magnet', downloadUrl];
    if (/^([0-9a-f]{40}|[a-z2-7]{32})$/i.test(infoHash || '')) return ['magnet', `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(title)}`];
    if (/^https?:/.test(infoUrl || '')) return ['link to the release page', infoUrl];
    return null;
  }

  function copyButton(release, className) {
    const link = linkOf(release);
    if (!link) return null;
    const label = `Copy ${link[0]}`;
    const button = el('button', { type: 'button', className: `${className} moura-copy`, title: label, 'aria-label': label, onclick(event) {
      event.preventDefault();
      event.stopPropagation();
      GM_setClipboard(link[1]);
      button.title = 'Copied';
      button.replaceChildren(svgIcon(CHECK, { class: 'moura-icon' }));
      setTimeout(() => {
        button.title = label;
        button.replaceChildren(svgIcon(COPY, { class: 'moura-icon' }));
      }, 1500);
    } }, svgIcon(COPY, { class: 'moura-icon' }));
    return button;
  }

  function drawReleases() {
    const container = byClass('InteractiveSearch-filterMenuContainer');
    if (!container) return;
    const payload = fromReact(container, (props) => props.searchPayload);
    const owned = enabled('compare') && payload && ownedFor(container, payload);
    for (const row of container.parentElement.querySelectorAll('tbody tr')) {
      const release = fromReact(row, (props) => props.guid && props.quality && props, 6);
      if (!release) continue;

      const difference = owned && compare(release, owned);
      let note = row.querySelector('.moura-compare');
      if (!difference) note?.remove();
      else if (note?.textContent !== difference.text) {
        note?.remove();
        note = el('div', { className: 'moura-compare', title: difference.title }, difference.text);
        note.dataset.kind = difference.kind;
        byClass('InteractiveSearchRow-titleContent', row)?.after(note);
      }

      const cell = byClass('InteractiveSearchRow-download', row);
      const old = cell?.querySelector('.moura-copy');
      const target = enabled('copyLink') && linkOf(release)?.[1];
      if (!target) old?.remove();
      else if (cell && old?.dataset.link !== target) { // the final results can know a magnet the early ones didn't
        old?.remove();
        const button = copyButton(release, cell.querySelector('button')?.className || '');
        button.dataset.link = target;
        cell.classList.add('moura-actions');
        cell.prepend(button);
      }
    }
  }

  // ---------------- Quick search (Ctrl+K) ----------------
  // Each app is remembered when it's opened, so the other one can search it without any setup.

  const home = page.location.origin + (page[APP.name].urlBase || '');
  const LIBRARIES = {
    Sonarr: {
      list: 'series', title: 'Shows', path: (show) => `/series/${show.titleSlug}`, add: 'Add a show',
      command: (id) => ({ name: 'SeriesSearch', seriesId: id }), search: 'Find and grab monitored episodes',
      about: ({ year, monitored, statistics = {} }) => [year, `${statistics.episodeFileCount || 0} of ${statistics.episodeCount || 0} episodes`, !monitored && 'not monitored'],
    },
    Radarr: {
      list: 'movie', title: 'Movies', path: (movie) => `/movie/${movie.titleSlug}`, add: 'Add a movie',
      command: (id) => ({ name: 'MoviesSearch', movieIds: [id] }), search: 'Find and grab this movie',
      about: ({ year, monitored, hasFile, isAvailable }) => [year, hasFile ? 'downloaded' : isAvailable ? 'missing' : 'not out yet', !monitored && 'not monitored'],
    },
  };
  const PAGES = [['Calendar', '/calendar'], ['Queue', '/activity/queue'], ['History', '/activity/history'], ['Blocklist', '/activity/blocklist'],
    ['Missing', '/wanted/missing'], ['Cutoff Unmet', '/wanted/cutoffunmet'], ['Indexers', '/settings/indexers'], ['Profiles', '/settings/profiles'],
    ['Settings', '/settings'], ['Status', '/system/status'], ['Logs', '/system/events']];

  const knownApps = () => GM_getValue('apps', {});
  const known = knownApps()[APP.name];
  if (known?.url !== home || known?.key !== apiKey) GM_setValue('apps', { ...knownApps(), [APP.name]: { url: home, key: apiKey } });

  /** An API call to either app: the open one directly, the other one across origins. */
  async function appApi(name, path, body) {
    if (name === APP.name) return api(path, body && { method: 'POST', body });
    const { url, key } = knownApps()[name];
    const { status, data } = await MouraNet.request(body ? 'POST' : 'GET', `${url}/api/v3/${path}`, {
      headers: { 'X-Api-Key': key, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body),
    }).catch(() => { throw new Error(`Couldn’t reach ${name}`); });
    if (status >= 300) throw new Error(`${name} answered ${status}`);
    return data;
  }

  const libraries = {}; // name -> { at, items, error }
  async function loadLibrary(name) {
    if (Date.now() - libraries[name]?.at < 5 * 60 * 1000 && !libraries[name].error) return;
    try {
      const items = await appApi(name, LIBRARIES[name].list);
      if (!Array.isArray(items)) throw new Error(`${name} asked for a sign-in`);
      libraries[name] = { at: Date.now(), items };
    } catch (error) {
      libraries[name] = { at: Date.now(), items: [], error: error.message };
    }
  }

  const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  /** 0 when it doesn't match; exact titles first, then ones that start with it, then the rest. */
  function matchScore(title, words) {
    const text = plain(title);
    const all = words.join(' ');
    if (!words.every((word) => text.includes(word))) return 0;
    if (text === all) return 4;
    if (text.startsWith(all)) return 3;
    return words.every((word) => ` ${text}`.includes(` ${word}`)) ? 2 : 1;
  }

  /** Opens a page of the open app without reloading it. */
  function visit(path) {
    store()?.dispatch({ type: '@@router/CALL_HISTORY_METHOD', payload: { method: 'push', args: [(page[APP.name].urlBase || '') + path] } });
  }

  let closePalette = null;
  function openPalette() {
    const before = document.activeElement;
    const names = [APP.name, ...Object.keys(LIBRARIES).filter((name) => name !== APP.name)].filter((name) => name === APP.name || knownApps()[name]);
    const missing = Object.keys(LIBRARIES).filter((name) => !names.includes(name));
    let rows = [];
    let selected = 0;
    let indexerSearch = null; // { query, answered, total, releases, error }

    const input = el('input', { type: 'text', className: 'moura-query', placeholder: `Search ${[...names, hasProwlarr() && 'Prowlarr'].filter(Boolean).join(', ')}`, autocomplete: 'off', spellcheck: false,
      role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'moura-results', 'aria-label': 'Quick search' });
    const results = el('div', { className: 'moura-results', id: 'moura-results', role: 'listbox' });
    const hint = (key, text) => el('span', {}, el('kbd', {}, key), text);
    const dialog = el('div', { className: 'moura-dialog moura-palette', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Quick search' },
      input, results,
      el('div', { className: 'moura-footer' },
        el('a', { className: 'moura-sponsor', href: 'https://github.com/sponsors/RMoura98', target: '_blank', rel: 'noopener' }, svgIcon(HEART), 'Sponsor this project'),
        hint('Enter', 'open'), hint('Ctrl Enter', 'new tab'), hint('Shift Enter', 'find and grab')));
    // Sonarr's dialogs pull the focus back to themselves unless this attribute is there.
    const backdrop = el('div', { className: 'moura-backdrop top', 'data-no-focus-lock': 'true', onmousedown: (event) => event.target === backdrop && close() }, dialog);
    function close() {
      backdrop.remove();
      document.removeEventListener('keydown', onKey, true);
      indexerSearch = null;
      closePalette = null;
      before?.focus?.();
    }
    closePalette = close;

    function select(index) {
      if (!rows.length) return;
      selected = (index + rows.length) % rows.length;
      rows.forEach(({ node }, i) => {
        node.classList.toggle('selected', i === selected);
        node.setAttribute('aria-selected', i === selected);
      });
      input.setAttribute('aria-activedescendant', rows[selected].node.id);
      rows[selected].node.scrollIntoView({ block: 'nearest' });
    }

    /** One line: a link when it leads somewhere, a button when it does something. */
    function addRow({ title, about = [], app, path, href, run, search, extra }) {
      const url = href || (path && (app === APP.name ? home : knownApps()[app].url) + path);
      const note = el('span', { className: 'moura-about' }, about.filter(Boolean).join(' · '));
      const startSearch = search && (async () => {
        note.textContent = 'Starting…';
        note.textContent = await appApi(app, 'command', search.body).then(() => 'Search started', (error) => error.message);
      });
      const open = (event) => {
        if (run) {
          event.preventDefault();
          run();
        } else if (app === APP.name && path && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0) {
          event.preventDefault();
          close();
          visit(path);
        }
      };
      const node = el(url ? 'a' : 'div', { className: 'moura-result', role: 'option', id: `moura-result-${rows.length}`, onclick: open },
        el('span', { className: 'moura-name' }, title), note,
        startSearch && el('button', { type: 'button', className: 'moura-result-button', tabIndex: -1, title: search.label, 'aria-label': search.label, onclick(event) {
          event.preventDefault();
          event.stopPropagation();
          startSearch();
        } }, svgIcon(MAGNIFIER, { class: 'moura-icon' })), extra);
      if (url) {
        node.href = url;
        if (app !== APP.name) Object.assign(node, { target: '_blank', rel: 'noopener' });
      }
      const index = rows.length;
      node.addEventListener('mousemove', () => index !== selected && select(index));
      rows.push({ node, url, run, startSearch });
      results.append(node);
    }
    const addHeading = (text) => results.append(el('div', { className: 'moura-heading' }, text));

    function draw() {
      const query = input.value.trim();
      const words = plain(query).split(' ').filter(Boolean);
      const keep = selected;
      const scroll = results.scrollTop;
      rows = [];
      results.replaceChildren();

      if (indexerSearch) {
        const { answered, total, failed, releases, error } = indexerSearch;
        addHeading(error || (total === null ? 'Asking Prowlarr…' : answered < total ? `Prowlarr · ${answered} of ${total} indexers answered` : `Prowlarr · ${releases.length} releases${failed ? ` · ${failed} indexers failed` : ''}`));
        for (const release of [...releases].sort((a, b) => (b.seeders || 0) - (a.seeders || 0)).slice(0, 100)) {
          addRow({ title: release.title, about: [release.indexer, sizeText(release.size), release.seeders !== undefined && `${release.seeders} seeders`],
            href: /^https?:/.test(release.infoUrl) ? release.infoUrl : undefined, extra: copyButton(release, 'moura-result-button') });
        }
        select(Math.min(keep, rows.length - 1));
        results.scrollTop = scroll;
        return;
      }

      if (words.length) {
        for (const name of names) {
          const { title, path, about, command, search } = LIBRARIES[name];
          const library = libraries[name];
          const matches = (library?.items || [])
            .map((item) => ({ item, score: Math.max(matchScore(item.title, words), ...(item.alternateTitles || []).map((other) => Math.min(1, matchScore(other.title, words)))) }))
            .filter(({ score }) => score)
            .sort((a, b) => b.score - a.score || a.item.sortTitle.localeCompare(b.item.sortTitle)).slice(0, 8);
          if (matches.length || library?.error || !library) addHeading(`${title}${library?.error ? ` · ${library.error}` : library ? '' : ' · Loading…'}`);
          for (const { item } of matches) addRow({ title: item.title, about: about(item), app: name, path: path(item), search: { body: command(item.id), label: search } });
        }
      }
      const pages = names.flatMap((name) => PAGES.map(([title, path]) => ({ title, path, app: name })))
        .filter(({ title, app }) => (words.length ? matchScore(`${app} ${title}`, words) > 1 : ['Queue', 'Missing', 'Calendar'].includes(title)));
      if (pages.length) addHeading('Pages');
      for (const each of pages.slice(0, 8)) addRow({ ...each, about: [each.app] });

      if (query) {
        addHeading('More');
        if (hasProwlarr()) addRow({ title: `Search all indexers for “${query}”`, about: ['Prowlarr'], run: () => askIndexers(query) });
        for (const name of names) addRow({ title: `${LIBRARIES[name].add} called “${query}”`, about: [name], app: name, path: `/add/new?term=${encodeURIComponent(query)}` });
      }
      for (const name of missing) results.append(el('div', { className: 'moura-tip' }, `Open ${name} once with this script on, and its library shows up here too.`));
      select(Math.min(keep, rows.length - 1));
    }

    async function askIndexers(query) {
      const mine = { query, answered: 0, failed: 0, total: null, releases: [], error: null };
      indexerSearch = mine;
      selected = 0;
      draw();
      const update = () => indexerSearch === mine && draw();
      try {
        const { url, key } = prowlarr();
        const { status, data } = await MouraNet.request('GET', `${url}/api/v1/indexer`, { headers: { 'X-Api-Key': key } }).catch(() => { throw new Error('Couldn’t reach Prowlarr'); });
        if (!Array.isArray(data)) throw new Error(status === 401 ? 'Prowlarr refused the API key' : `Prowlarr answered ${status}`);
        const indexers = data.filter((indexer) => indexer.enable);
        mine.total = indexers.length;
        update();
        await Promise.all(indexers.map(async ({ id, name }) => {
          try {
            const seen = new Set(mine.releases.map((release) => release.guid));
            mine.releases.push(...(await askIndexer(id, { t: 'search', q: query })).filter((release) => !seen.has(release.guid)).map((release) => ({ ...release, indexer: name })));
          } catch { mine.failed += 1; }
          mine.answered += 1;
          update();
        }));
      } catch (error) {
        mine.error = error.message;
        update();
      }
    }

    function onKey(event) {
      const row = rows[selected];
      const act = {
        ArrowDown: () => select(selected + 1),
        ArrowUp: () => select(selected - 1),
        Escape: () => {
          if (!indexerSearch) return close();
          indexerSearch = null; // back to the libraries first
          selected = 0;
          return draw();
        },
        Enter: () => {
          if (!row) return;
          if (event.shiftKey) row.startSearch?.();
          else if ((event.ctrlKey || event.metaKey) && row.url) window.open(row.url, '_blank', 'noopener');
          else row.node.click();
        },
      }[event.key];
      if (!act || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      act();
    }
    input.addEventListener('input', () => {
      indexerSearch = null;
      selected = 0;
      draw();
    });

    document.body.append(backdrop);
    document.addEventListener('keydown', onKey, true);
    draw();
    input.focus();
    for (const name of names) loadLibrary(name).then(() => backdrop.isConnected && !indexerSearch && draw());
  }

  function togglePalette() {
    if (closePalette) closePalette();
    else openPalette();
  }
  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'k' || !enabled('palette')) return;
    event.preventDefault();
    event.stopPropagation();
    if (!document.querySelector('.moura-backdrop:not(.top)')) togglePalette();
  }, true);
  GM_registerMenuCommand('Quick search… (Ctrl+K)', () => closePalette || openPalette());

  // ---------------- Why is it missing? ----------------

  const historySlot = limiter(4);
  const reasons = new Map(); // "id|last search" -> { at, reason: Promise }
  const KNOWN_EVENTS = new Set(['grabbed', 'downloadFailed', 'downloadIgnored', 'episodeFileDeleted', 'movieFileDeleted', 'downloadFolderImported', 'seriesFolderImported', 'movieFolderImported']);

  async function findReason(item) {
    const { id, lastSearchTime } = item;
    const records = await historySlot(() => APP.history(id));
    const last = records.find((record) => KNOWN_EVENTS.has(record.eventType));
    const searched = lastSearchTime ? `Last searched ${ago(lastSearchTime)}` : 'Never searched';
    const details = (...lines) => [...lines, searched].filter(Boolean).join('\n');

    if (last) {
      const when = ago(last.date);
      switch (last.eventType) {
        case 'downloadFailed': return ['Download failed', 'danger', details(`${last.sourceTitle}`, `Failed ${when}${last.data.message ? `: ${last.data.message}` : ''}`)];
        case 'grabbed': return ['Grabbed, not imported', 'warning', details(last.sourceTitle, `Grabbed ${when}, but it's no longer in the queue`)];
        case 'downloadIgnored': return ['Download ignored', 'warning', details(last.sourceTitle, `Ignored ${when}`)];
        default: return last.data.reason === 'Manual'
          ? ['File deleted', 'warning', details(`Deleted in ${APP.name} ${when}`)]
          : ['File gone', 'danger', details(`It was imported, but the file is no longer on disk`, `Noticed ${when}`)];
      }
    }
    const notOut = APP.notOut(item);
    if (notOut) return [notOut[0], 'info', details(notOut[1])];
    if (lastSearchTime) return ['Nothing grabbed', 'default', details('Searched, but no release was good enough or none was found')];
    return ['Never searched', 'primary', `${APP.name} has only been waiting for new releases to show up`];
  }

  function reasonFor(item) {
    const key = `${item.id}|${item.lastSearchTime}`;
    const known = reasons.get(key);
    if (known && Date.now() - known.at < 5 * 60 * 1000) return known.reason;
    const reason = findReason(item).catch(() => null);
    reasons.set(key, { at: Date.now(), reason });
    return reason;
  }

  function drawReasons() {
    const on = enabled('missingReasons') && /\/wanted\/missing\/?$/.test(page.location.pathname);
    if (!on) {
      document.querySelectorAll('.moura-reason').forEach((node) => node.remove());
      return;
    }
    const state = store()?.getState();
    const queued = new Set((state?.queue.details.items || []).map((item) => item[APP.itemId]));
    const items = new Map((state?.wanted.missing.items || []).map((item) => [item.id, item]));
    for (const row of document.querySelectorAll('tbody tr')) {
      const props = fromReact(row, APP.missingRow, 6);
      const item = items.get(props?.id);
      const title = item && APP.missingTitle(row);
      if (!title) continue;
      const { id } = item;
      const unmonitored = APP.unmonitored(item, props);
      const signature = `${id}|${item.lastSearchTime}|${unmonitored?.[0]}|${queued.has(id)}`;
      let badge = row.querySelector('.moura-reason');
      if (badge?.dataset.signature === signature) continue;
      if (!badge) {
        badge = el('span', { className: 'moura-reason', hidden: true });
        title.after(badge);
      }
      badge.dataset.signature = signature;
      if (queued.has(id)) { // the app already shows its progress
        badge.hidden = true;
        continue;
      }
      Promise.resolve(unmonitored || reasonFor(item)).then((reason) => {
        if (badge.dataset.signature !== signature) return;
        badge.hidden = !reason;
        if (reason) [badge.textContent, badge.dataset.kind, badge.title] = reason;
      });
    }
  }

  // ---------------- Queue fixer ----------------

  // Releases that the app is holding back (delay profiles) aren't downloads yet, so they can't be stuck.
  const isStuck = (item) => Boolean(item.downloadId) && (item.status === 'failed' || item.status === 'warning'
    || ['warning', 'error'].includes(item.trackedDownloadStatus) || ['failed', 'failedPending', 'importBlocked'].includes(item.trackedDownloadState));
  const isDownloaded = (item) => item.status === 'completed' || /^import/.test(item.trackedDownloadState || '');

  /** Why the app or the download client says it's stuck. */
  function problemOf(item) {
    const messages = (item.statusMessages || []).flatMap(({ title, messages: lines }) => (lines?.length ? lines : [title]));
    return [...new Set([item.errorMessage, ...messages].filter(Boolean))].join(' · ') || `${APP.name} marked it as stuck`;
  }

  /** The stuck downloads in the whole queue. A season pack is one download with a queue item per episode. */
  async function stuckDownloads(downloadId) {
    const { records } = await api(`queue?pageSize=1000&${APP.unknownItems}=true`);
    const downloads = new Map();
    for (const item of records) {
      if (!item.downloadId || (downloadId && item.downloadId !== downloadId)) continue;
      const download = downloads.get(item.downloadId) || { id: item.id, title: item.title, itemIds: [], stuck: null };
      if (item[APP.itemId]) download.itemIds.push(item[APP.itemId]);
      if (isStuck(item)) download.stuck ||= item;
      downloads.set(item.downloadId, download);
    }
    return [...downloads.values()].filter((download) => download.stuck);
  }

  async function fixDownload({ id, itemIds }) {
    // The app's own retry depends on a setting, so it's skipped here and the search is asked for directly.
    await api(`queue/${id}?removeFromClient=true&blocklist=true&skipRedownload=true`, { method: 'DELETE' });
    if (itemIds.length) await api('command', { method: 'POST', body: APP.searchCommand(itemIds) });
  }

  async function openFixer(downloadId) {
    if (document.querySelector('.moura-backdrop')) return;
    const list = el('div', { className: 'moura-list' }, 'Loading…');
    const status = el('div', { className: 'moura-status', role: 'status' });
    const fix = el('button', { type: 'button', className: 'moura-button danger', disabled: true }, 'Fix');
    const close = () => {
      backdrop.remove();
      document.removeEventListener('keydown', onKey, true);
    };
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      close();
    };
    const dialog = el('div', { className: 'moura-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Fix stuck downloads' },
      el('div', { className: 'moura-header' }, 'Fix Stuck Downloads', el('button', { type: 'button', className: 'moura-close', 'aria-label': 'Close', onclick: close }, '×')),
      el('div', { className: 'moura-body' },
        el('p', {}, 'Each one is deleted from the download client with its files, blocklisted, and searched again.'), list, status),
      el('div', { className: 'moura-footer' },
        el('a', { className: 'moura-sponsor', href: 'https://github.com/sponsors/RMoura98', target: '_blank', rel: 'noopener' }, svgIcon(HEART), 'Sponsor this project'),
        el('button', { type: 'button', className: 'moura-button', onclick: close }, 'Cancel'), fix));
    const backdrop = el('div', { className: 'moura-backdrop', onmousedown: (event) => event.target === backdrop && close() }, dialog);
    document.body.append(backdrop);
    document.addEventListener('keydown', onKey, true);

    let rows = [];
    const update = () => {
      const count = rows.filter(({ box }) => box.checked).length;
      fix.disabled = !count;
      fix.textContent = count > 1 ? `Fix ${count} Downloads` : 'Fix Download';
    };
    try {
      rows = (await stuckDownloads(downloadId)).map((download) => {
        const downloaded = isDownloaded(download.stuck);
        const box = el('input', { type: 'checkbox', checked: Boolean(downloadId) || !downloaded, onchange: update });
        const note = !download.itemIds.length ? `Not matched to anything in ${APP.name}, so it won’t be searched again.`
          : downloaded && 'Already downloaded. A manual import may be all it needs.';
        return { download, box, node: el('label', { className: 'moura-row' }, box,
          el('div', {}, el('div', { className: 'moura-title' }, download.title), el('div', { className: 'moura-problem' }, problemOf(download.stuck)), note && el('div', { className: 'moura-note' }, note))) };
      });
    } catch (error) {
      list.replaceChildren(`Couldn’t read the queue: ${error.message}`);
      return;
    }
    list.replaceChildren(...(rows.length ? rows.map(({ node }) => node) : ['Nothing is stuck.']));
    update();
    fix.focus();

    fix.addEventListener('click', async () => {
      const chosen = rows.filter(({ box }) => box.checked);
      fix.disabled = true;
      rows.forEach(({ box }) => { box.disabled = true; });
      let failed = 0;
      for (const [index, row] of chosen.entries()) {
        status.textContent = `Fixing ${index + 1} of ${chosen.length}…`;
        try {
          await fixDownload(row.download);
          row.box.checked = false;
          row.node.remove();
        } catch (error) {
          failed += 1;
          row.node.querySelector('.moura-problem').textContent = `Couldn’t fix it: ${error.message}`;
        }
      }
      await api('command', { method: 'POST', body: { name: 'RefreshMonitoredDownloads' } }).catch(() => null);
      if (!failed) {
        close();
        return;
      }
      status.textContent = `${failed} couldn’t be fixed.`;
      rows = rows.filter(({ node }) => node.isConnected);
      rows.forEach(({ box }) => { box.disabled = false; });
      update();
    });
  }

  function drawQueueFixer() {
    const on = enabled('queueFixer') && /\/activity\/queue\/?$/.test(page.location.pathname);
    if (!on) {
      document.querySelectorAll('.moura-fix, .moura-fix-all').forEach((node) => node.remove());
      return;
    }
    const state = store()?.getState().queue;
    const items = new Map((state?.paged.items || []).map((item) => [item.id, item]));

    // Both buttons are copies of the app's own next to them, so they look and react the same.
    const toolbar = byClass('PageToolbarSection-left');
    const buttons = toolbar && [...toolbar.querySelectorAll('[class*="PageToolbarButton-toolbarButton-"]:not(.moura-fix-all)')];
    if (buttons?.length) {
      const last = buttons[buttons.length - 1];
      let button = toolbar.querySelector('.moura-fix-all');
      if (!button) {
        button = buttons[0].cloneNode(true);
        button.classList.add('moura-fix-all');
        button.type = 'button';
        button.querySelector('svg').replaceWith(svgIcon(WRENCH, { class: 'moura-icon large' }));
        byClass('PageToolbarButton-label', button.querySelector('[class*="PageToolbarButton-labelContainer-"]') || button).textContent = 'Fix Stuck';
        button.addEventListener('click', () => openFixer());
        last.after(button);
      }
      const { warnings, errors, unknownWarnings, unknownErrors } = state?.status?.item || {};
      const idle = !(warnings || errors || unknownWarnings || unknownErrors || [...items.values()].some(isStuck));
      if (button.disabled !== idle) button.disabled = idle;
      button.classList.toggle('moura-disabled', idle);
    }

    for (const row of document.querySelectorAll('tbody tr')) {
      const item = items.get(fromReact(row, (props) => props.trackedDownloadState !== undefined && props.id, 6));
      const cell = byClass('QueueRow-actions', row);
      const old = cell?.querySelector('.moura-fix');
      if (!cell || !item || !isStuck(item)) {
        old?.remove();
        continue;
      }
      if (old?.dataset.download === item.downloadId) continue;
      old?.remove();
      const remove = [...cell.querySelectorAll('button')].pop();
      if (!remove) continue;
      const button = el('button', { type: 'button', className: `${remove.className} moura-fix`, title: 'Remove, blocklist and search again', onclick: () => openFixer(item.downloadId) },
        svgIcon(WRENCH, { class: 'moura-icon' }));
      button.dataset.download = item.downloadId;
      cell.classList.add('moura-actions');
      cell.prepend(button);
    }
  }

  // ---------------- Drawing ----------------

  GM_addStyle(`
    .moura-search { flex: 1; align-self: center; display: flex; flex-wrap: wrap; gap: 4px 10px; color: var(--helpTextColor); }
    .moura-link { padding: 0; border: 0; background: none; color: var(--linkColor); font: inherit; cursor: pointer; }
    .moura-link:hover { color: var(--linkHoverColor); text-decoration: underline; }
    .moura-compare { margin-top: 2px; color: var(--helpTextColor); font-size: 12px; }
    .moura-compare[data-kind="better"] { color: var(--successColor); }
    .moura-compare[data-kind="worse"] { color: var(--warningColor); }
    .moura-backdrop.top { align-items: flex-start; padding-top: 12vh; }
    .moura-palette { max-height: 70vh; overflow: hidden; }
    .moura-query { flex: none; padding: 16px 20px; border: 0; border-bottom: 1px solid var(--borderColor); outline: 0; background: none; color: inherit; font: inherit; font-size: 18px; }
    .moura-query::placeholder { color: var(--helpTextColor); }
    .moura-results { flex: 1; min-height: 0; padding: 6px 0; overflow-y: auto; }
    .moura-heading { padding: 8px 20px 4px; color: var(--helpTextColor); font-size: 12px; }
    .moura-tip { padding: 8px 20px; color: var(--helpTextColor); font-size: 12px; }
    .moura-result, .moura-result:hover { display: flex; align-items: center; gap: 10px; padding: 7px 20px; color: inherit; text-decoration: none; cursor: pointer; }
    .moura-result.selected { background: color-mix(in srgb, var(--primaryColor) 15%, transparent); }
    .moura-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .moura-about { flex: none; margin-left: auto; color: var(--helpTextColor); font-size: 12px; }
    .moura-result-button { flex: none; width: 22px; padding: 0; border: 0; background: none; color: inherit; cursor: pointer; }
    .moura-result-button:hover { color: var(--iconButtonHoverColor); }
    .moura-palette .moura-footer { padding: 8px 20px; color: var(--helpTextColor); font-size: 12px; }
    .moura-palette kbd { margin-right: 5px; padding: 1px 5px; border: 1px solid var(--borderColor); border-radius: 3px; background: none; box-shadow: none; color: inherit; font: inherit; font-size: 11px; }
    .moura-reason { display: inline-block; margin: 2px 2px 2px 8px; padding: 1px 3px; border: 1px solid; border-radius: 2px; color: var(--white);
      font-size: 11px; line-height: 1; white-space: nowrap; vertical-align: middle; cursor: default; }
    .moura-reason[hidden] { display: none; }
    .moura-reason[data-kind="default"] { border-color: var(--themeLightColor); background-color: var(--themeLightColor); }
    .moura-reason[data-kind="primary"] { border-color: var(--primaryColor); background-color: var(--primaryColor); }
    .moura-reason[data-kind="info"] { border-color: var(--infoColor); background-color: var(--infoColor); color: var(--infoTextColor); }
    .moura-reason[data-kind="warning"] { border-color: var(--warningColor); background-color: var(--warningColor); }
    .moura-reason[data-kind="danger"] { border-color: var(--dangerColor); background-color: var(--dangerColor); }
    .moura-icon { width: 14px; height: 14px; fill: currentColor; vertical-align: -2px; }
    .moura-icon.large { width: 21px; height: 21px; vertical-align: -3px; }
    .moura-actions { white-space: nowrap; }
    .moura-disabled, .moura-disabled:hover { color: var(--disabledColor); cursor: not-allowed; }
    .moura-backdrop { position: fixed; inset: 0; z-index: 2000; display: flex; align-items: center; justify-content: center; background: var(--modalBackdropBackgroundColor); }
    .moura-dialog { display: flex; flex-direction: column; width: 720px; max-width: 90%; max-height: 80%; border-radius: 6px;
      background: var(--modalBackgroundColor); color: var(--textColor); box-shadow: 0 5px 15px rgba(0, 0, 0, .5); }
    .moura-header { display: flex; justify-content: space-between; padding: 15px 30px; border-bottom: 1px solid var(--borderColor); font-size: 18px; }
    .moura-close { padding: 0; border: 0; background: none; color: inherit; font-size: 24px; line-height: 1; cursor: pointer; }
    .moura-close:hover { color: var(--modalCloseButtonHoverColor); }
    .moura-body { padding: 20px 30px; overflow-y: auto; }
    .moura-body p { margin: 0 0 15px; }
    .moura-row { display: flex; gap: 12px; padding: 10px 0; border-top: 1px solid var(--borderColor); cursor: pointer; }
    .moura-row input { flex: none; width: 16px; height: 16px; margin: 2px 0 0; accent-color: var(--primaryColor); }
    .moura-title { word-break: break-all; }
    .moura-problem { color: var(--dangerColor); }
    .moura-note, .moura-status { color: var(--helpTextColor); }
    .moura-status:not(:empty) { margin-top: 10px; }
    .moura-footer { display: flex; align-items: center; gap: 10px; padding: 15px 30px; border-top: 1px solid var(--borderColor); }
    .moura-button { padding: 6px 16px; border: 1px solid var(--defaultBorderColor); border-radius: 4px; background: var(--defaultBackgroundColor);
      color: var(--textColor); font: inherit; line-height: 1.52857143; cursor: pointer; }
    .moura-button:hover { border-color: var(--defaultHoverBorderColor); background: var(--defaultHoverBackgroundColor); }
    .moura-button.danger { border-color: var(--dangerBorderColor); background: var(--dangerBackgroundColor); color: var(--white); }
    .moura-button.danger:hover { border-color: var(--dangerHoverBorderColor); background: var(--dangerHoverBackgroundColor); }
    .moura-button:disabled { opacity: .65; cursor: not-allowed; }
    .moura-sponsor { display: flex; align-items: center; gap: 5px; margin-right: auto; color: var(--helpTextColor); font-size: 12px; text-decoration: none; }
    .moura-sponsor:hover { text-decoration: underline; }
    .moura-sponsor svg { width: 12px; height: 12px; fill: currentColor; }
  `);

  function draw() {
    drawSearchBar();
    drawReleases();
    drawReasons();
    drawQueueFixer();
  }
  const schedule = MouraPage.watchPage(draw);
  function refresh() { schedule(); }

  setInterval(refresh, 30 * 1000); // keeps "Searched 2 minutes ago" right
})();
