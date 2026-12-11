'use strict';

// Board/Discover catalogs of titles that are actually available on the
// viewer's FastShare/Webshare. They are served by catalog-finalizer through
// the provider-recent path (a few "recently uploaded" searches matched to
// TMDB), so they are only advertised when a TMDB key is configured; without
// one every match fails and the rows would be empty.

const BROWSE_CATALOGS = [
  { id: 'unified-latest-movies', type: 'movie', name: '🆕 Najnovšie dostupné filmy' },
  { id: 'unified-latest-series', type: 'series', name: '🆕 Najnovšie dostupné seriály' },
  { id: 'unified-czsk-movies', type: 'movie', name: '🇨🇿🇸🇰 CZ/SK dabované filmy' },
  { id: 'unified-czsk-series', type: 'series', name: '🇨🇿🇸🇰 CZ/SK dabované seriály' },
  { id: 'unified-4k-czsk', type: 'movie', name: '🎬 4K CZ/SK dabované filmy' }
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

function manifestCatalogs(searchCatalogs = [], { tmdb = false } = {}) {
  const browse = tmdb
    ? BROWSE_CATALOGS.map(item => ({
      id: item.id,
      type: item.type,
      name: item.name,
      extra: [
        { name: 'genre', options: Object.keys(GENRE_LABELS), isRequired: false },
        { name: 'skip', isRequired: false }
      ]
    }))
    : [];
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

module.exports = { BROWSE_CATALOGS, GENRE_LABELS, manifestCatalogs, genreOf, filterByGenre };
