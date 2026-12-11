'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  BROWSE_CATALOGS,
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
  assert.deepEqual(without.map(c => c.id), ['unified-search-movies', 'unified-search-series']);
  assert.equal(without[0].extra.find(e => e.name === 'search').isRequired, true);

  const withTmdb = manifestCatalogs(SEARCH, { tmdb: true });
  assert.deepEqual(withTmdb.map(c => c.id), [
    'unified-latest-movies', 'unified-latest-series',
    'unified-czsk-movies', 'unified-czsk-series', 'unified-4k-czsk',
    'unified-search-movies', 'unified-search-series'
  ]);
});

test('browse catalogs show on the board with an optional Slovak genre filter', () => {
  const [latest] = manifestCatalogs(SEARCH, { tmdb: true });
  const genre = latest.extra.find(e => e.name === 'genre');
  assert.equal(genre.isRequired, false);
  assert.ok(genre.options.includes('Komédia'));
  assert.ok(genre.options.includes('Akčný'));
  assert.equal(latest.extra.some(e => e.name === 'search'), false);
  assert.equal(latest.extra.find(e => e.name === 'skip').isRequired, false);
  assert.equal(BROWSE_CATALOGS.length, 5);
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
