'use strict';

// Board rows built from a TMDB list (trending, a genre, Czech/Slovak
// productions, Christmas films, a hand-picked fairy tale list), keeping only
// titles the viewer can actually play from FastShare/Webshare.
//
// Checking a title costs a few provider searches, so:
// - one shared limiter caps how many titles are checked at once,
// - a row stops checking once it has enough titles,
// - each title's availability is cached for every row,
// - a slow first build answers with what is ready and keeps filling in the
//   background, and an expired row is served at once while it is rebuilt.

const crypto = require('node:crypto');

const ROW_SIZE = Math.max(10, Math.min(60, Number(process.env.CURATED_ROW_SIZE || 30)));
const WAIT_MS = Math.max(1000, Number(process.env.CURATED_WAIT_MS || 15000));
const TTL_MS = Number(process.env.CURATED_TTL_MS || 12 * 60 * 60 * 1000);
const CANDIDATE_TTL_MS = 6 * 60 * 60 * 1000;
// Each title check runs up to two searches per provider, so 2 checks at once
// keep it to at most 4 concurrent searches on each account.
const CONCURRENCY = Math.max(1, Math.min(6, Number(process.env.CURATED_CONCURRENCY || 2)));
const PAGES = 3;

const discover = (params, pages = PAGES) => ({ kind: 'discover', params, pages });

const CURATED_SOURCES = {
  'unified-popular-movies': { kind: 'trending' },
  'unified-popular-series': { kind: 'trending' },
  'unified-xmas-movies': { kind: 'keyword', keyword: 'christmas', params: { sort_by: 'popularity.desc', 'vote_count.gte': 100 } },
  'unified-xmas-czsk': { kind: 'titles', keepAll: true },
  // Original language, not production country: many Hollywood films were shot
  // in Prague and count as Czech productions.
  'unified-local-movies': { kind: 'languages', languages: ['cs', 'sk'], params: { sort_by: 'popularity.desc', 'vote_count.gte': 10 } },
  'unified-local-series': { kind: 'languages', languages: ['cs', 'sk'], params: { sort_by: 'popularity.desc' } },
  'unified-genre-action': discover({ with_genres: 28, sort_by: 'popularity.desc', 'vote_count.gte': 300 }),
  'unified-genre-comedy': discover({ with_genres: 35, sort_by: 'popularity.desc', 'vote_count.gte': 300 }),
  'unified-genre-romance': discover({ with_genres: 10749, sort_by: 'popularity.desc', 'vote_count.gte': 300 }),
  'unified-genre-drama': discover({ with_genres: 18, sort_by: 'popularity.desc', 'vote_count.gte': 300 }),
  'unified-genre-thriller': discover({ with_genres: 53, sort_by: 'popularity.desc', 'vote_count.gte': 300 }),
  'unified-genre-horror': discover({ with_genres: 27, sort_by: 'popularity.desc', 'vote_count.gte': 300 })
};

// Christmas TV classics in Czechia and Slovakia, roughly by how well known
// they are. Resolved through TMDB search; the year may be off by one.
const XMAS_CZSK = [
  { query: 'Tři oříšky pro Popelku', year: 1973 },
  { query: 'S čerty nejsou žerty', year: 1984 },
  { query: 'Mrazík', alt: ['Морозко', 'Morozko', 'Jack Frost'], year: 1964 },
  { query: 'Pyšná princezna', year: 1952 },
  { query: 'Princezna se zlatou hvězdou', year: 1959 },
  { query: 'Perinbaba', year: 1985 },
  { query: 'Soľ nad zlato', alt: ['Sůl nad zlato'], year: 1982 },
  { query: 'Pelíšky', year: 1999 },
  { query: 'Anděl Páně', year: 2005 },
  { query: 'Byl jednou jeden král', year: 1954 },
  { query: 'Šíleně smutná princezna', year: 1968 },
  { query: 'Popolvár najväčší na svete', year: 1982 },
  { query: 'Kráľ Drozdia brada', year: 1984 },
  { query: 'Čertova nevěsta', year: 2011 },
  { query: 'Anděl Páně 2', year: 2016 },
  { query: 'Princezna ze mlejna', year: 1994 },
  { query: 'Císařův pekař', alt: ['Císařův pekař - Pekařův císař'], year: 1951 },
  { query: 'Hrátky s čertem', year: 1956 },
  { query: 'Jak se budí princezny', year: 1977 },
  { query: 'Princ a Večernice', year: 1978 },
  { query: 'Popelka', year: 1969 },
  { query: 'Zlatovláska', year: 1973 },
  { query: 'Tři veteráni', year: 1983 },
  { query: 'Lotrando a Zubejda', year: 1997 },
  { query: 'Z pekla štěstí', year: 1999 },
  { query: 'Nesmrtelná teta', year: 1993 },
  { query: 'O princezně Jasněnce a létajícím ševci', year: 1987 },
  { query: 'Čarovné dědictví', year: 1985 },
  { query: 'Kouzelný měšec', year: 1996 },
  { query: 'Obušku, z pytle ven!', year: 1955 },
  { query: 'Pohádka o Honzíkovi a Mařence', year: 1980 },
  { query: 'Tajemství staré bambitky', year: 2011 },
  { query: 'Tři bratři', year: 2014 },
  { query: 'Čertí brko', year: 2018 },
  { query: 'Perinbaba a dva svety', year: 2022 },
  { query: 'S tebou mě baví svět', year: 1982 },
  { query: 'Ať žijí duchové!', year: 1977 },
  { query: 'Vánoce s Alžbětou', year: 1968 }
];

function createLimiter(max) {
  let active = 0;
  const queue = [];
  const pump = () => {
    while (active < max && queue.length) {
      const { task, resolve, reject } = queue.shift();
      active++;
      Promise.resolve().then(task).then(resolve, reject).finally(() => { active--; pump(); });
    }
  };
  return task => new Promise((resolve, reject) => { queue.push({ task, resolve, reject }); pump(); });
}

function waitOrTimeout(promise, ms) {
  let timer;
  const timeout = new Promise(resolve => { timer = setTimeout(resolve, ms); timer.unref?.(); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function createCuratedStore({
  loadCandidates, checkTitle, limiter = createLimiter(CONCURRENCY),
  waitMs = WAIT_MS, ttlMs = TTL_MS, target = ROW_SIZE, now = Date.now, maxEntries = 300
}) {
  const states = new Map();
  const ordered = found => found.slice().sort((a, b) => a.rank - b.rank).map(entry => entry.item);

  function startBuild(key, def, ctx) {
    const state = states.get(key) || { items: null, at: 0, building: null, run: null };
    const run = { found: [] };
    state.run = run;
    state.building = (async () => {
      const prepared = ctx?.prepare ? await ctx.prepare() : ctx;
      if (!prepared) throw new Error('provider login failed');
      const candidates = await loadCandidates(def);
      const want = CURATED_SOURCES[def.id]?.keepAll ? candidates.length : target;
      await Promise.all(candidates.map((base, rank) => limiter(async () => {
        if (run.found.length >= want) return;
        try {
          const item = await checkTitle(base, def, prepared);
          if (item && run.found.length < want) run.found.push({ rank, item });
        } catch (error) {
          // A title that cannot be checked is skipped.
          console.error('[curated-title-error]', JSON.stringify({ id: def.id, title: base?.id, error: String(error?.message || error) }));
        }
      })));
      state.items = ordered(run.found);
      state.at = now();
    })().catch(error => {
      console.error('[curated-catalog-error]', JSON.stringify({ id: def.id, error: String(error?.message || error) }));
    }).finally(() => {
      state.building = null;
      state.run = null;
    });
    states.delete(key);
    states.set(key, state);
    if (states.size > maxEntries) states.delete(states.keys().next().value);
    return state;
  }

  async function get(key, def, ctx) {
    let state = states.get(key);
    if (state?.items) {
      if (now() - state.at >= ttlMs && !state.building) startBuild(key, def, ctx);
      return state.items;
    }
    if (!state?.building) state = startBuild(key, def, ctx);
    const run = state.run;
    await waitOrTimeout(state.building, waitMs);
    return state.items || ordered(run?.found || []);
  }

  return { get, states };
}

function yearOf(row) {
  return Number(String(row?.release_date || row?.first_air_date || '').slice(0, 4)) || 0;
}

function createCandidateLoader({ fetchJson, tmdbUrl, tmdbHeaders, now = Date.now, limit = 60 }) {
  const lists = new Map();
  const imdbIds = new Map();
  const keywordIds = new Map();
  const get = (path, params = {}) => fetchJson(tmdbUrl(path, { language: 'cs-CZ', include_adult: 'false', ...params }), { headers: tmdbHeaders() });
  const pages = async (path, params, count) => {
    const out = [];
    for (let page = 1; page <= count; page++) {
      const data = await get(path, { ...params, page });
      out.push(...(Array.isArray(data?.results) ? data.results : []));
    }
    return out;
  };

  async function keywordId(name) {
    if (keywordIds.has(name)) return keywordIds.get(name);
    const data = await get('/search/keyword', { query: name });
    const hit = (data?.results || []).find(row => String(row?.name || '').trim().toLowerCase() === name);
    if (hit?.id) keywordIds.set(name, hit.id);
    return hit?.id || null;
  }

  async function titleRows() {
    const rows = [];
    for (const title of XMAS_CZSK) {
      let found = null;
      for (const query of [title.query, ...(title.alt || [])]) {
        const data = await get('/search/movie', { query });
        found = (data?.results || []).find(row => Math.abs(yearOf(row) - title.year) <= 1);
        if (found) break;
      }
      if (found) rows.push(found);
    }
    return rows;
  }

  async function rowsFor(def, source) {
    const media = def.type === 'series' ? 'tv' : 'movie';
    if (source.kind === 'trending') return pages(`/trending/${media}/week`, {}, PAGES);
    if (source.kind === 'discover') return pages(`/discover/${media}`, source.params, source.pages || PAGES);
    if (source.kind === 'keyword') {
      const id = await keywordId(source.keyword);
      return id ? pages(`/discover/${media}`, { ...source.params, with_keywords: id }, PAGES) : [];
    }
    if (source.kind === 'titles') return titleRows();
    if (source.kind === 'languages') {
      const lists = [];
      for (const language of source.languages) lists.push(...await pages(`/discover/${media}`, { ...source.params, with_original_language: language }, PAGES));
      return lists.sort((a, b) => Number(b?.popularity || 0) - Number(a?.popularity || 0));
    }
    return [];
  }

  async function toItem(def, row) {
    const media = def.type === 'series' ? 'tv' : 'movie';
    const cacheKey = `${media}:${row.id}`;
    let imdb = imdbIds.get(cacheKey);
    if (imdb === undefined) {
      try {
        const data = await get(`/${media}/${row.id}/external_ids`);
        imdb = /^tt\d+$/.test(String(data?.imdb_id || '')) ? data.imdb_id : '';
        imdbIds.set(cacheKey, imdb);
      } catch { return null; }
    }
    if (!imdb) return null;
    const date = row.release_date || row.first_air_date || '';
    return {
      id: imdb,
      type: def.type,
      name: row.title || row.name || row.original_title || row.original_name || imdb,
      poster: row.poster_path ? `https://image.tmdb.org/t/p/w500${row.poster_path}` : undefined,
      background: row.backdrop_path ? `https://image.tmdb.org/t/p/original${row.backdrop_path}` : undefined,
      description: row.overview || '',
      releaseInfo: date ? date.slice(0, 4) : '',
      year: date ? Number(date.slice(0, 4)) : undefined,
      _releaseDate: date,
      _tmdbId: row.id
    };
  }

  return async function loadCandidates(def) {
    const source = CURATED_SOURCES[def.id];
    if (!source) return [];
    const hit = lists.get(def.id);
    if (hit && now() - hit.at < CANDIDATE_TTL_MS) return hit.value;
    const seen = new Set();
    const rows = (await rowsFor(def, source)).filter(row => row?.id && !seen.has(row.id) && seen.add(row.id)).slice(0, source.keepAll ? 200 : limit);
    const items = [];
    for (const row of rows) {
      const item = await toItem(def, row);
      if (item && !items.some(existing => existing.id === item.id)) items.push(item);
    }
    lists.set(def.id, { at: now(), value: items });
    return items;
  };
}

const CATALOG_PATHS = [
  '/catalog/:type/:id.json', '/catalog/:type/:id/:extra.json',
  '/:config/catalog/:type/:id.json', '/:config/catalog/:type/:id/:extra.json'
];

function publicMeta(meta) {
  return Object.fromEntries(Object.entries(meta || {}).filter(([key, value]) => !key.startsWith('_') && value !== undefined));
}

function runChain(handlers, req, res, done) {
  let index = 0;
  const step = error => {
    if (error || index >= handlers.length) return done(error);
    const handler = handlers[index++];
    try { return handler(req, res, step); } catch (err) { return done(err); }
  };
  step();
}

function install(runtime) {
  const app = runtime.app;
  if (!app?._router?.stack) return runtime;

  const catalogs = require('./catalogs');
  const { getMeta } = require('./metadata');
  const { fetchJson } = require('./utils');
  const { BROWSE_CATALOGS, genreOf, filterByGenre } = require('./browse-catalogs');

  const defs = new Map(BROWSE_CATALOGS.filter(item => CURATED_SOURCES[item.id]).map(item => [`${item.type}:${item.id}`, item]));
  const loadCandidates = createCandidateLoader({ fetchJson, tmdbUrl: catalogs.tmdbUrl, tmdbHeaders: catalogs.tmdbHeaders });
  const CHECK_DEF = { id: 'curated', source: 'curated', requireDub: false };
  const availability = new Map();

  async function checkTitle(base, def, ctx) {
    const key = `${ctx.accountKey}:${def.type}:${base.id}`;
    let hit = availability.get(key);
    if (!hit || Date.now() - hit.at >= TTL_MS) {
      const meta = await getMeta(def.type, base.id);
      const match = await catalogs.availabilityForMeta(meta, def.type, CHECK_DEF, ctx.auth, base);
      hit = { at: Date.now(), value: match ? { meta, match } : null };
      availability.delete(key);
      availability.set(key, hit);
      if (availability.size > 5000) availability.delete(availability.keys().next().value);
    }
    if (!hit.value) return null;
    const { meta, match } = hit.value;
    const raw = meta?.raw || meta || {};
    const item = catalogs.metaToCatalogItem({
      ...base,
      poster: base.poster || raw.poster,
      background: base.background || raw.background,
      imdbRating: raw.imdbRating,
      genres: raw.genres || raw.genre || []
    }, match, def.type, CHECK_DEF, meta);
    return item;
  }

  const store = createCuratedStore({ loadCandidates, checkTitle });

  const previous = new Map();
  app._router.stack = app._router.stack.filter(layer => {
    if (!layer.route || !CATALOG_PATHS.includes(layer.route.path)) return true;
    previous.set(layer.route.path, [...(previous.get(layer.route.path) || []), ...layer.route.stack.map(item => item.handle)]);
    return false;
  });

  for (const path of CATALOG_PATHS) {
    const handlers = previous.get(path) || [];
    app.get(path, async (req, res, next) => {
      const def = defs.get(`${req.params.type}:${req.params.id}`);
      if (!def) return runChain(handlers, req, res, next);
      const started = Date.now();
      try {
        const cfg = runtime.unifiedConfig ? runtime.unifiedConfig(req) : {};
        const accountKey = crypto.createHash('sha256').update(JSON.stringify({ f: cfg?.fastshare || {}, w: cfg?.webshare || {} })).digest('hex');
        const ctx = {
          prepare: async () => {
            const auth = await catalogs.authProviders(cfg);
            return auth.fastshare.ok || auth.webshare.ok ? { auth, accountKey } : null;
          }
        };
        const items = await store.get(`${accountKey}:${def.id}`, def, ctx);
        const genre = genreOf(req.params.extra);
        const list = genre ? filterByGenre(items, genre) : items;
        const skip = Math.max(0, Number(new URLSearchParams(decodeURIComponent(req.params.extra || '')).get('skip')) || 0);
        const metas = list.slice(skip, skip + 100).map(publicMeta);
        console.log('[curated-catalog]', JSON.stringify({ id: def.id, count: metas.length, genre: genre || null, ms: Date.now() - started }));
        res.set('Cache-Control', 'no-store, max-age=0');
        return res.json({ metas });
      } catch (error) {
        console.error('[curated-catalog-error]', JSON.stringify({ id: def.id, error: String(error?.message || error) }));
        res.set('Cache-Control', 'no-store, max-age=0');
        return res.json({ metas: [] });
      }
    });
  }

  // Shows which TMDB titles a row starts from (no account data involved).
  app.get('/debug/curated/:type/:id.json', async (req, res) => {
    const def = defs.get(`${req.params.type}:${req.params.id}`);
    if (!def) return res.status(404).json({ ok: false, error: 'unknown catalog' });
    try {
      const items = await loadCandidates(def);
      return res.json({ ok: true, id: def.id, count: items.length, titles: items.map(item => `${item.name} (${item.releaseInfo || '?'}) ${item.id}`) });
    } catch (error) {
      return res.status(502).json({ ok: false, error: String(error?.message || error) });
    }
  });

  return { ...runtime, curatedCatalogs: store };
}

module.exports = install;
Object.assign(module.exports, {
  CURATED_SOURCES,
  XMAS_CZSK,
  createLimiter,
  createCuratedStore,
  createCandidateLoader
});
