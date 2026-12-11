'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  BROWSE_CATALOGS,
  ROW_GROUPS,
  GENRE_LABELS,
  manifestCatalogs,
  genreOf,
  filterByGenre
} = require('../src/browse-catalogs');

const SEARCH = [
  { id: 'unified-search-movies', type: 'movie', name: '🔎 Vyhľadávanie filmov' },
  { id: 'unified-search-series', type: 'series', name: '🔎 Vyhľadávanie seriálov' }
];

test('browse catalogs are only advertised when TMDB matching is available', () => {
  const without = manifestCatalogs(SEARCH, { tmdb: false });
  assert.deepEqual(without.map(c => c.id), ['unified-tv', 'unified-search-movies', 'unified-search-series'], 'TV needs no TMDB');
  assert.equal(without[1].extra.find(e => e.name === 'search').isRequired, true);

  const withTmdb = manifestCatalogs(SEARCH, { tmdb: true });
  assert.deepEqual(withTmdb.map(c => c.id), [
    'unified-popular-movies', 'unified-popular-series',
    'unified-tv',
    'unified-latest-movies', 'unified-latest-series',
    'unified-xmas-movies', 'unified-xmas-czsk',
    'unified-czsk-movies', 'unified-czsk-series',
    'unified-local-movies', 'unified-local-series',
    'unified-4k-czsk',
    'unified-genre-action', 'unified-genre-comedy', 'unified-genre-romance',
    'unified-genre-drama', 'unified-genre-thriller', 'unified-genre-horror',
    'unified-concerts',
    'unified-search-movies', 'unified-search-series'
  ]);
});

test('row groups switched off in the settings are left out of the manifest', () => {
  const ids = manifestCatalogs(SEARCH, { tmdb: true, hideRows: ['xmas', 'genres', 'bogus'] }).map(c => c.id);
  assert.equal(ids.includes('unified-xmas-movies'), false);
  assert.equal(ids.includes('unified-xmas-czsk'), false);
  assert.equal(ids.some(id => id.startsWith('unified-genre-')), false);
  assert.ok(ids.includes('unified-popular-movies'));
  assert.ok(ids.includes('unified-search-movies'), 'search is never hidden');
  assert.deepEqual(ROW_GROUPS.map(g => g.id), ['popular', 'tv', 'latest', 'xmas', 'dub', 'local', '4k', 'genres', 'concerts']);
});

test('genre rows and concerts get no genre filter, broad rows do', () => {
  const byId = Object.fromEntries(manifestCatalogs(SEARCH, { tmdb: true }).map(c => [c.id, c]));
  const hasGenre = id => byId[id].extra.some(e => e.name === 'genre');
  assert.ok(hasGenre('unified-popular-movies'));
  assert.ok(hasGenre('unified-xmas-movies'));
  assert.equal(hasGenre('unified-genre-romance'), false);
  assert.equal(hasGenre('unified-concerts'), false);
  assert.equal(hasGenre('unified-xmas-czsk'), false);
  assert.equal(byId['unified-genre-romance'].name, '❤️ Romantické filmy');
  assert.deepEqual(byId['unified-tv'].extra.find(e => e.name === 'genre').options, ['JOJ', 'Markíza', 'STVR', 'TA3', 'Nova', 'Prima']);
  assert.equal(byId['unified-tv'].type, 'tv');
});

test('browse catalogs show on the board with an optional Slovak genre filter', () => {
  const latest = manifestCatalogs(SEARCH, { tmdb: true }).find(c => c.id === 'unified-latest-movies');
  const genre = latest.extra.find(e => e.name === 'genre');
  assert.equal(genre.isRequired, false);
  assert.ok(genre.options.includes('Komédia'));
  assert.ok(genre.options.includes('Akčný'));
  assert.equal(latest.extra.some(e => e.name === 'search'), false);
  assert.equal(latest.extra.find(e => e.name === 'skip').isRequired, false);
  assert.equal(BROWSE_CATALOGS.length, 19);
});

test('genreOf reads the genre from the Stremio extra path segment', () => {
  assert.equal(genreOf('genre=Kom%C3%A9dia&skip=100'), 'Komédia');
  assert.equal(genreOf(encodeURIComponent('genre=Akčný')), 'Akčný');
  assert.equal(genreOf('skip=20'), '');
  assert.equal(genreOf(undefined), '');
  assert.equal(genreOf('genre=Neexistuje'), '');
});

test('filterByGenre matches Cinemeta English genres from the Slovak label', () => {
  const metas = [
    { id: 'tt1', genres: ['Comedy', 'Drama'] },
    { id: 'tt2', genre: ['Action'] },
    { id: 'tt3', genres: ['Science Fiction'] },
    { id: 'tt4' }
  ];
  assert.deepEqual(filterByGenre(metas, 'Komédia').map(m => m.id), ['tt1']);
  assert.deepEqual(filterByGenre(metas, 'Akčný').map(m => m.id), ['tt2']);
  assert.deepEqual(filterByGenre(metas, 'Sci-Fi').map(m => m.id), ['tt3']);
  assert.deepEqual(filterByGenre(metas, '').map(m => m.id), ['tt1', 'tt2', 'tt3', 'tt4']);
  for (const label of Object.keys(GENRE_LABELS)) assert.ok(GENRE_LABELS[label].length > 0, label);
});
