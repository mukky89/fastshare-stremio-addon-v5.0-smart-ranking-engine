'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CURATED_SOURCES,
  XMAS_CZSK,
  createLimiter,
  createCuratedStore,
  createCandidateLoader
} = require('../src/curated-catalogs');

const tick = () => new Promise(resolve => setImmediate(resolve));
const def = (id = 'unified-popular-movies') => ({ id, type: 'movie' });

test('every curated row has a TMDB source and the CZ/SK fairy tale list is non-trivial', () => {
  for (const id of ['unified-popular-movies', 'unified-popular-series', 'unified-xmas-movies', 'unified-xmas-czsk',
    'unified-local-movies', 'unified-local-series', 'unified-genre-action', 'unified-genre-comedy',
    'unified-genre-romance', 'unified-genre-drama', 'unified-genre-thriller', 'unified-genre-horror']) {
    assert.ok(CURATED_SOURCES[id], id);
  }
  assert.ok(XMAS_CZSK.length >= 25);
  assert.ok(XMAS_CZSK.some(t => /Popelku/.test(t.query) && t.year === 1973));
});

test('the limiter never runs more tasks at once than allowed', async () => {
  const limit = createLimiter(2);
  let running = 0, peak = 0;
  await Promise.all(Array.from({ length: 7 }, () => limit(async () => {
    running++; peak = Math.max(peak, running);
    await tick();
    running--;
  })));
  assert.equal(peak, 2);
});

test('a slow first build answers with what is ready and keeps filling in the background', async () => {
  const gates = [];
  const store = createCuratedStore({
    waitMs: 5,
    target: 10,
    limiter: createLimiter(1),
    loadCandidates: async () => [{ id: 'tt1' }, { id: 'tt2' }, { id: 'tt3' }],
    checkTitle: base => base.id === 'tt1'
      ? Promise.resolve({ id: 'tt1' })
      : new Promise(resolve => gates.push(() => resolve({ id: base.id })))
  });
  const first = await store.get('acct:popular', def(), {});
  assert.deepEqual(first.map(m => m.id), ['tt1'], 'partial answer after the wait');

  while (gates.length) { gates.shift()(); await tick(); await tick(); }
  await tick();
  const full = await store.get('acct:popular', def(), {});
  assert.deepEqual(full.map(m => m.id), ['tt1', 'tt2', 'tt3'], 'kept in candidate (popularity) order');
});

test('checking stops once the row is full and unavailable titles are skipped', async () => {
  const checked = [];
  const store = createCuratedStore({
    waitMs: 1000,
    target: 2,
    limiter: createLimiter(1),
    loadCandidates: async () => ['tt1', 'tt2', 'tt3', 'tt4', 'tt5'].map(id => ({ id })),
    checkTitle: async base => { checked.push(base.id); return base.id === 'tt2' ? null : { id: base.id }; }
  });
  const items = await store.get('k', def(), {});
  assert.deepEqual(items.map(m => m.id), ['tt1', 'tt3']);
  assert.deepEqual(checked, ['tt1', 'tt2', 'tt3']);
});

test('an expired row is served immediately and rebuilt once in the background', async () => {
  let clock = 0;
  let round = 0;
  const store = createCuratedStore({
    waitMs: 1000, ttlMs: 100, now: () => clock,
    limiter: createLimiter(2),
    loadCandidates: async () => { round++; return [{ id: `tt${round}` }]; },
    checkTitle: async base => ({ id: base.id })
  });
  assert.deepEqual((await store.get('k', def(), {})).map(m => m.id), ['tt1']);
  clock = 500;
  assert.deepEqual((await store.get('k', def(), {})).map(m => m.id), ['tt1'], 'stale copy, no waiting');
  await store.get('k', def(), {});
  await tick(); await tick(); await tick();
  assert.equal(round, 2, 'a single background rebuild');
  assert.deepEqual((await store.get('k', def(), {})).map(m => m.id), ['tt2']);
});

test('a failed login is not cached, so the next request tries again', async () => {
  let logins = 0;
  const store = createCuratedStore({
    waitMs: 1000,
    limiter: createLimiter(1),
    loadCandidates: async () => [{ id: 'tt1' }],
    checkTitle: async base => ({ id: base.id })
  });
  const ctx = { prepare: async () => { logins++; return logins === 1 ? null : {}; } };
  assert.deepEqual(await store.get('k', def(), ctx), []);
  assert.deepEqual((await store.get('k', def(), ctx)).map(m => m.id), ['tt1']);
});

function fakeTmdb(routes) {
  const calls = [];
  const fetchJson = async url => {
    calls.push(url);
    const u = new URL(url);
    for (const [pattern, body] of routes) if (pattern.test(u.pathname + u.search)) return typeof body === 'function' ? body(u) : body;
    return { results: [] };
  };
  return { calls, fetchJson };
}

const loaderWith = fetchJson => createCandidateLoader({
  fetchJson,
  tmdbUrl: (path, params = {}) => {
    const url = new URL(`https://api.themoviedb.org/3${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    return url.toString();
  },
  tmdbHeaders: () => ({})
});

test('popular rows read TMDB trending and resolve IMDb ids in popularity order', async () => {
  const { calls, fetchJson } = fakeTmdb([
    [/\/trending\/movie\/week.*page=1/, { results: [
      { id: 10, title: 'Prvý', poster_path: '/a.jpg', release_date: '2026-11-01', overview: 'x' },
      { id: 11, title: 'Bez IMDb' },
      { id: 12, title: 'Druhý', release_date: '2025-01-01' }
    ] }],
    [/\/movie\/10\/external_ids/, { imdb_id: 'tt0000010' }],
    [/\/movie\/12\/external_ids/, { imdb_id: 'tt0000012' }]
  ]);
  const items = await loaderWith(fetchJson)({ id: 'unified-popular-movies', type: 'movie' });
  assert.deepEqual(items.map(i => i.id), ['tt0000010', 'tt0000012']);
  assert.equal(items[0].poster, 'https://image.tmdb.org/t/p/w500/a.jpg');
  assert.equal(items[0].releaseInfo, '2026');
  assert.ok(calls.some(u => u.includes('/trending/movie/week')));
});

test('the Christmas row looks up the keyword id by name before discovering', async () => {
  const { calls, fetchJson } = fakeTmdb([
    [/\/search\/keyword/, { results: [{ id: 5, name: 'christmas party' }, { id: 77, name: 'Christmas' }] }],
    [/\/discover\/movie/, u => ({ results: u.searchParams.get('with_keywords') === '77' && u.searchParams.get('page') === '1' ? [{ id: 1 }] : [] })],
    [/\/movie\/1\/external_ids/, { imdb_id: 'tt1' }]
  ]);
  const items = await loaderWith(fetchJson)({ id: 'unified-xmas-movies', type: 'movie' });
  assert.deepEqual(items.map(i => i.id), ['tt1']);
  assert.ok(calls.some(u => u.includes('sort_by=popularity.desc')));
});

test('genre rows pass their genre to TMDB discover', async () => {
  const { calls, fetchJson } = fakeTmdb([]);
  await loaderWith(fetchJson)({ id: 'unified-genre-romance', type: 'movie' });
  assert.ok(calls.some(u => u.includes('/discover/movie') && u.includes('with_genres=10749')));
});

test('CZ/SK rows take Czech and Slovak language originals (not foreign films shot in Prague), most popular first', async () => {
  const { calls, fetchJson } = fakeTmdb([
    [/\/discover\/movie.*with_original_language=cs.*page=1|\/discover\/movie.*page=1.*with_original_language=cs/, { results: [{ id: 1, popularity: 5 }, { id: 2, popularity: 30 }] }],
    [/\/discover\/movie.*with_original_language=sk.*page=1|\/discover\/movie.*page=1.*with_original_language=sk/, { results: [{ id: 3, popularity: 10 }] }],
    [/\/movie\/(\d+)\/external_ids/, u => ({ imdb_id: `tt${u.pathname.match(/movie\/(\d+)/)[1]}` })]
  ]);
  const items = await loaderWith(fetchJson)({ id: 'unified-local-movies', type: 'movie' });
  assert.deepEqual(items.map(i => i.id), ['tt2', 'tt3', 'tt1']);
  assert.equal(calls.some(u => u.includes('with_origin_country')), false);
});

test('the fairy tale row searches each title with its year and keeps the list order', async () => {
  const { fetchJson } = fakeTmdb([
    [/\/search\/movie/, u => {
      const q = u.searchParams.get('query');
      if (/Popelku/.test(q)) return { results: [{ id: 1, title: 'Tři oříšky pro Popelku', release_date: '1973-11-01' }] };
      if (/S čerty/.test(q)) return { results: [{ id: 2, title: 'S čerty nejsou žerty', release_date: '1985-01-01' }] };
      return { results: [] };
    }],
    [/\/movie\/1\/external_ids/, { imdb_id: 'tt0070832' }],
    [/\/movie\/2\/external_ids/, { imdb_id: 'tt0088054' }]
  ]);
  const items = await loaderWith(fetchJson)({ id: 'unified-xmas-czsk', type: 'movie' });
  assert.deepEqual(items.map(i => i.id), ['tt0070832', 'tt0088054']);
});
