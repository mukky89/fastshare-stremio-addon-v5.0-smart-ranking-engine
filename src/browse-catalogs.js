'use strict';

// Board rows of titles that are actually available on the viewer's
// FastShare/Webshare, in board order. "latest", "dub" and "4k" rows are served
// by catalog-finalizer (recently uploaded files matched to TMDB), concerts by
// the concert pipeline and the rest by curated-catalogs (a TMDB list checked
// title by title). All of them need TMDB, so they are only advertised when a
// TMDB key is configured; without one the rows would be empty.

const { TV_GROUPS } = require('./tv-channels');

const ROW_GROUPS = [
  { id: 'popular', label: '🔥 Populárne filmy a seriály' },
  { id: 'tv', label: '📺 TV stanice (JOJ, Markíza, STVR, TA3…)' },
  { id: 'latest', label: '🆕 Najnovšie dostupné filmy a seriály' },
  { id: 'xmas', label: '🎄 Vianočné filmy a CZ/SK vianočné rozprávky' },
  { id: 'dub', label: '🇨🇿🇸🇰 CZ/SK dabované filmy a seriály' },
  { id: 'local', label: '🎞️ České a slovenské filmy a seriály' },
  { id: '4k', label: '🎬 4K CZ/SK dabované filmy' },
  { id: 'genres', label: '🎭 Žánre: Akčné, Komédie, Romantické, Drámy, Thrillery, Horory' },
  { id: 'concerts', label: '🎵 Koncerty' }
];

const BROWSE_CATALOGS = [
  { id: 'unified-popular-movies', type: 'movie', name: '🔥 Populárne filmy', group: 'popular', genre: true },
  { id: 'unified-popular-series', type: 'series', name: '🔥 Populárne seriály', group: 'popular', genre: true },
  { id: 'unified-tv', type: 'tv', name: '📺 TV stanice', group: 'tv', genre: false, options: TV_GROUPS, needsTmdb: false },
  { id: 'unified-latest-movies', type: 'movie', name: '🆕 Najnovšie dostupné filmy', group: 'latest', genre: true },
  { id: 'unified-latest-series', type: 'series', name: '🆕 Najnovšie dostupné seriály', group: 'latest', genre: true },
  { id: 'unified-xmas-movies', type: 'movie', name: '🎄 Vianočné filmy', group: 'xmas', genre: true },
  { id: 'unified-xmas-czsk', type: 'movie', name: '🎄 CZ/SK vianočné rozprávky', group: 'xmas', genre: false },
  { id: 'unified-czsk-movies', type: 'movie', name: '🇨🇿🇸🇰 CZ/SK dabované filmy', group: 'dub', genre: true },
  { id: 'unified-czsk-series', type: 'series', name: '🇨🇿🇸🇰 CZ/SK dabované seriály', group: 'dub', genre: true },
  { id: 'unified-local-movies', type: 'movie', name: '🎞️ České a slovenské filmy', group: 'local', genre: true },
  { id: 'unified-local-series', type: 'series', name: '📺 České a slovenské seriály', group: 'local', genre: true },
  { id: 'unified-4k-czsk', type: 'movie', name: '🎬 4K CZ/SK dabované filmy', group: '4k', genre: true },
  { id: 'unified-genre-action', type: 'movie', name: '💥 Akčné filmy', group: 'genres', genre: false },
  { id: 'unified-genre-comedy', type: 'movie', name: '😂 Komédie', group: 'genres', genre: false },
  { id: 'unified-genre-romance', type: 'movie', name: '❤️ Romantické filmy', group: 'genres', genre: false },
  { id: 'unified-genre-drama', type: 'movie', name: '🎭 Drámy', group: 'genres', genre: false },
  { id: 'unified-genre-thriller', type: 'movie', name: '🔪 Thrillery', group: 'genres', genre: false },
  { id: 'unified-genre-horror', type: 'movie', name: '👻 Horory', group: 'genres', genre: false },
  { id: 'unified-concerts', type: 'movie', name: '🎵 Koncerty', group: 'concerts', genre: false }
];

// Slovak dropdown label -> genre names used by Cinemeta and TMDB metadata.
const GENRE_LABELS = {
  'Akčný': ['action'],
  'Animovaný': ['animation'],
  'Dobrodružný': ['adventure'],
  'Dokumentárny': ['documentary'],
  'Dráma': ['drama'],
  'Fantasy': ['fantasy'],
  'Historický': ['history'],
  'Horor': ['horror'],
  'Hudobný': ['music', 'musical'],
  'Komédia': ['comedy'],
  'Krimi': ['crime'],
  'Rodinný': ['family', 'kids'],
  'Romantický': ['romance'],
  'Sci-Fi': ['sci-fi', 'science fiction'],
  'Športový': ['sport', 'sports'],
  'Thriller': ['thriller'],
  'Vojnový': ['war'],
  'Western': ['western'],
  'Záhadný': ['mystery'],
  'Životopisný': ['biography']
};

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const GENRE_PATTERNS = Object.fromEntries(Object.entries(GENRE_LABELS).map(([label, names]) => [
  label,
  names.map(name => new RegExp(`(^|[^a-z])${escapeRegex(name)}([^a-z]|$)`, 'i'))
]));

function manifestCatalogs(searchCatalogs = [], { tmdb = false, hideRows = [] } = {}) {
  const hidden = new Set(hideRows || []);
  const browse = BROWSE_CATALOGS
    .filter(item => (tmdb || item.needsTmdb === false) && !hidden.has(item.group))
    .map(item => ({
      id: item.id,
      type: item.type,
      name: item.name,
      extra: [
        ...(item.genre ? [{ name: 'genre', options: Object.keys(GENRE_LABELS), isRequired: false }] : []),
        ...(item.options ? [{ name: 'genre', options: item.options, isRequired: false }] : []),
        { name: 'skip', isRequired: false }
      ]
    }));
  const search = searchCatalogs.map(item => ({
    id: item.id,
    type: item.type,
    name: item.name,
    extra: [
      { name: 'search', isRequired: true },
      { name: 'skip', isRequired: false }
    ]
  }));
  return [...browse, ...search];
}

function genreOf(extra) {
  if (!extra) return '';
  try {
    const value = String(new URLSearchParams(decodeURIComponent(extra)).get('genre') || '').trim();
    return Object.prototype.hasOwnProperty.call(GENRE_LABELS, value) ? value : '';
  } catch { return ''; }
}

function filterByGenre(metas, label) {
  const patterns = GENRE_PATTERNS[label];
  if (!patterns) return metas || [];
  return (metas || []).filter(meta => {
    const genres = [...(meta?.genres || []), ...(meta?.genre || [])].map(String);
    return genres.some(genre => patterns.some(pattern => pattern.test(genre)));
  });
}

module.exports = { BROWSE_CATALOGS, ROW_GROUPS, GENRE_LABELS, manifestCatalogs, genreOf, filterByGenre };
