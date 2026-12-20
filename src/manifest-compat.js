'use strict';

const { CATALOGS, preferredLocalizedTitle } = require('./catalogs');
const { VERSION, TMDB_API_KEY, TMDB_READ_ACCESS_TOKEN } = require('./config');
const { manifestCatalogs } = require('./browse-catalogs');
const { seasonalBackground } = require('./seasonal-theme');
const { decodeConfig, parsePrefs } = require('./stream-presenter');
const { webshareEnabled, addonPart } = require('./feature-flags');
require('./catalog-profile');

const VISIBLE_CATALOGS = new Set([
  'unified-search-movies',
  'unified-search-series',
  'unified-search-concerts'
]);

function installManifestCompat(runtime) {
  const app = runtime.app;
  if (!app?._router?.stack) return runtime;

  const paths = new Set([
    '/manifest.json', '/:config/manifest.json',
    '/meta/:type/:id.json', '/:config/meta/:type/:id.json'
  ]);
  app._router.stack = app._router.stack.filter(layer => !layer.route || !paths.has(layer.route.path));

  function publicBaseUrl(req) {
    const forwarded = String(req.get('x-forwarded-proto') || '').split(',')[0].trim();
    const protocol = forwarded || req.protocol || 'https';
    const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
    return host ? `${protocol}://${host}` : '';
  }

  function sourcesManifest(baseUrl) {
    return {
      id: 'community.fastshare.sources',
      version: VERSION,
      name: '⚡ FastShare zdroje',
      description: 'Zdroje z ⚡ FastShare k filmom, seriálom a koncertom. Riadky na hlavnej stránke a TV dáva hlavný addon FastShare.',
      logo: baseUrl ? `${baseUrl}/logo.png` : 'https://www.stremio.com/website/stremio-logo-small.png',
      background: seasonalBackground(baseUrl),
      resources: [{ name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt', 'concert', 'person-credit:'] }],
      types: ['movie', 'series'],
      catalogs: [],
      idPrefixes: ['tt', 'concert', 'person-credit:'],
      behaviorHints: { configurable: true, configurationRequired: false }
    };
  }

  function manifest(configToken = null, baseUrl = '') {
    const web = webshareEnabled();
    const part = addonPart(configToken ? decodeConfig(configToken) : {});
    if (part === 'sources') return sourcesManifest(baseUrl);
    return {
      id: 'community.fastshare.webshare.unified',
      version: VERSION,
      name: web ? 'FastShare + Webshare' : 'FastShare',
      description: web
        ? 'Filmy a seriály z ⚡ FastShare a 🌐 Webshare: CZ/SK vyhľadávanie, overený dabing, prehľadné zdroje a filtre podľa jazyka, kvality a veľkosti.'
        : 'Filmy, seriály a TV z ⚡ FastShare: CZ/SK vyhľadávanie, overený dabing, prehľadné zdroje a filtre podľa jazyka, kvality a veľkosti.',
      logo: baseUrl ? `${baseUrl}/logo.png` : 'https://www.stremio.com/website/stremio-logo-small.png',
      background: seasonalBackground(baseUrl),
      // While split, film and series streams come from the sources addon.
      resources: part === 'rows'
        ? ['catalog', 'meta', { name: 'stream', types: ['tv'], idPrefixes: ['fstv:'] }]
        : ['catalog', 'meta', 'stream'],
      types: ['movie', 'series', 'tv'],
      catalogs: manifestCatalogs(
        CATALOGS.filter(item => VISIBLE_CATALOGS.has(item.id)),
        { tmdb: Boolean(TMDB_API_KEY || TMDB_READ_ACCESS_TOKEN), hideRows: configToken ? parsePrefs(decodeConfig(configToken)).hideRows : [] }
      ),
      idPrefixes: ['tt', 'concert', 'person-credit:', 'fstv:'],
      behaviorHints: {
        configurable: true,
        configurationRequired: !configToken
      },
      config: [
        { key: 'username', type: 'text', title: 'FastShare username' },
        { key: 'password', type: 'password', title: 'FastShare password' },
        ...(web ? [
          { key: 'webshareUsername', type: 'text', title: 'Webshare username / email' },
          { key: 'websharePassword', type: 'password', title: 'Webshare password' }
        ] : [])
      ]
    };
  }

  app.get('/manifest.json', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(manifest(null, publicBaseUrl(req)));
  });

  app.get('/:config/manifest.json', (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json(manifest(req.params.config, publicBaseUrl(req)));
  });

  async function sendMeta(req, res) {
    try {
      const data = await runtime.getMeta(req.params.type, req.params.id);
      const raw = data?.raw || {};
      const meta = {
        ...raw,
        id: raw.id || data.imdbId || req.params.id,
        type: data?.bridgeTarget?.type || req.params.type,
        name: preferredLocalizedTitle(data, raw.name || raw.title || data.title || data.imdbId || req.params.id)
      };
      res.set('Cache-Control', 'public, max-age=900');
      res.json({ meta });
    } catch (error) {
      res.status(404).json({ meta: null });
    }
  }

  app.get('/meta/:type/:id.json', sendMeta);
  app.get('/:config/meta/:type/:id.json', sendMeta);

  return { ...runtime, manifest };
}

module.exports = installManifestCompat;
