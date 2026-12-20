'use strict';

// Last stream layer: applies the viewer's preferences from the config token
// (language / quality / size filters, duplicate merging) and turns each
// stream into a short card. Sources attach structured data as `_card`; the
// language comes from the sanitized title, so strict-audio-fix's
// "Audio neoverené" downgrade is respected. `_card` never leaves the server.

const { bytesToHuman } = require('./utils');
const { ROW_GROUPS } = require('./browse-catalogs');
const { addonPart } = require('./feature-flags');
const { preferredLocalizedTitle } = require('./catalogs');
const { decodeConcertId } = require('./concert-stream-helper');

const ROW_GROUP_IDS = new Set(ROW_GROUPS.map(group => group.id));

const ICONS = { FastShare: '⚡', Webshare: '🌐' };
const LANGS = new Set(['all', 'czsk', 'dub']);
const QUALITY_LIMITS = { any: Infinity, '1080p': 3, '720p': 2 };
const GB = 1024 ** 3;

const LANGUAGE_LABELS = new Map([
  ['CZ/SK Dabing', '🇨🇿🇸🇰 Dabing'],
  ['CZ Dabing', '🇨🇿 Dabing'],
  ['SK Dabing', '🇸🇰 Dabing'],
  ['CZ/EN Audio', '🇨🇿🇬🇧 Audio'],
  ['SK/EN Audio', '🇸🇰🇬🇧 Audio'],
  ['CZ Audio', '🇨🇿 Audio'],
  ['SK Audio', '🇸🇰 Audio'],
  ['EN Audio', '🇬🇧 EN'],
  ['Multi Audio', '🌐 Multi'],
  ['Dabing – jazyk neznámy', 'Dabing (jazyk neznámy)'],
  ['CZ titulky', '🇨🇿 titulky'],
  ['SK titulky', '🇸🇰 titulky'],
  ['Audio neoverené', '❔ jazyk neoverený'],
  ['Audio neznáme', '']
]);
const CZSK_AUDIO = new Set(['CZ/SK Dabing', 'CZ Dabing', 'SK Dabing', 'CZ/EN Audio', 'SK/EN Audio', 'CZ Audio', 'SK Audio']);
const CZSK_SUBS = new Set(['CZ titulky', 'SK titulky']);

// Badges that the compact card already shows elsewhere (quality in the name,
// language on line 1, container in the file name) or that only exist as
// machine-readable tokens for Nuvio badge filters.
const HIDDEN_BADGES = new Set([
  '2160p', '1080p', '720p', '480p',
  '🇨🇿 CZ', 'CZ AUDIO', '🇸🇰 SK', 'SK AUDIO', '🇬🇧 EN', 'EN AUDIO', '🌐 MULTI', 'MULTI AUDIO',
  'DABING', 'CZ SUBS', 'SK SUBS', 'MKV', 'MP4'
]);

function decodeConfig(token) {
  try { return JSON.parse(Buffer.from(String(token || ''), 'base64url').toString('utf8')) || {}; }
  catch { return {}; }
}

function parsePrefs(cfg = {}) {
  const size = Number(cfg.maxSizeGB);
  return {
    cardStyle: cfg.cardStyle === 'nuvio' ? 'nuvio' : 'compact',
    lang: LANGS.has(cfg.lang) ? cfg.lang : 'all',
    maxQuality: Object.prototype.hasOwnProperty.call(QUALITY_LIMITS, cfg.maxQuality) ? cfg.maxQuality : 'any',
    maxSizeGB: Number.isFinite(size) && size > 0 ? size : 0,
    dedupe: !(cfg.dedupe === false || cfg.dedupe === '0' || cfg.dedupe === 0 || cfg.dedupe === 'off'),
    hideRows: Array.isArray(cfg.hideRows) ? [...new Set(cfg.hideRows.filter(id => ROW_GROUP_IDS.has(id)))] : []
  };
}

function languageParts(stream) {
  const lines = String(stream?.title || '').split('\n');
  const raw = lines.length >= 4 ? lines[lines.length - 1] : '';
  return raw.split('•').map(part => part.trim()).filter(Boolean);
}

function formatLanguage(text) {
  const out = [];
  for (const part of String(text || '').split('•').map(p => p.trim()).filter(Boolean)) {
    const label = LANGUAGE_LABELS.has(part) ? LANGUAGE_LABELS.get(part) : part;
    if (label && !out.includes(label)) out.push(label);
  }
  return out.join(' • ');
}

function qualityRank(quality) {
  const q = String(quality || '').toLowerCase();
  if (q === '4k' || q === '2160p') return 4;
  if (q === '1080p') return 3;
  if (q === '720p') return 2;
  if (q === '480p') return 1;
  return 0;
}

function passesFilters(stream, prefs) {
  const card = stream._card;
  if (!card) return true;
  const parts = languageParts(stream);
  const czskAudio = parts.some(p => CZSK_AUDIO.has(p));
  const czskSubs = parts.some(p => CZSK_SUBS.has(p));
  if (prefs.lang === 'dub' && !czskAudio) return false;
  if (prefs.lang === 'czsk' && !czskAudio && !czskSubs) return false;
  const rank = qualityRank(card.quality);
  if (rank && rank > QUALITY_LIMITS[prefs.maxQuality]) return false;
  const size = Number(card.size || 0);
  if (prefs.maxSizeGB && size && size > prefs.maxSizeGB * GB) return false;
  return true;
}

function sameFile(a, b) {
  const key = name => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!a || !b || key(a.filename) !== key(b.filename)) return false;
  const x = Number(a.size || 0);
  const y = Number(b.size || 0);
  if (!x || !y) return true;
  return Math.abs(x - y) <= Math.max(x, y) * 0.01;
}

function mergeDuplicates(streams) {
  const kept = [];
  for (const stream of streams) {
    const card = stream._card;
    const twin = card && kept.find(other => other._card && sameFile(other._card, card));
    if (!twin) {
      kept.push(stream);
      continue;
    }
    if (card.provider !== twin._card.provider) {
      twin._alsoOn = [...new Set([...(twin._alsoOn || []), card.provider])];
    }
  }
  return kept;
}

// Card lines follow Stream Cinema's layout. Badges are sorted into the video
// line (picture, codec, source) and the audio line (format, channels).
const VIDEO_ORDER = ['IMAX Enhanced', 'IMAX', 'DV', 'HDR10+', 'HDR10', 'HDR', '10bit', '3D', 'AV1', 'HEVC', 'AVC', 'REMUX', 'BluRay', 'WEB-DL', 'HDTV'];
const AUDIO_FORMATS = new Set(['Atmos', 'TrueHD', 'DTS:X', 'DTS-HD MA', 'DTS-HD', 'DTS', 'DD+', 'DD', 'AAC']);
const AUDIO_LANGS = new Map([
  ['CZ/SK Dabing', ['CZ', 'SK']],
  ['CZ Dabing', ['CZ']],
  ['SK Dabing', ['SK']],
  ['CZ/EN Audio', ['CZ', 'EN']],
  ['SK/EN Audio', ['SK', 'EN']],
  ['CZ Audio', ['CZ']],
  ['SK Audio', ['SK']],
  ['EN Audio', ['EN']],
  ['Multi Audio', ['Multi']],
  ['Dabing – jazyk neznámy', ['dabing']],
  ['CZ titulky', ['CZ titulky']],
  ['SK titulky', ['SK titulky']],
  ['Audio neoverené', ['❔ neoverené']],
  ['Audio neznáme', []]
]);

function audioLine(stream, badges) {
  const langs = [...new Set(languageParts(stream).flatMap(part => AUDIO_LANGS.get(part) || [part]))];
  const formats = badges.filter(tag => AUDIO_FORMATS.has(tag) || /^[2-8]\.[01]$/.test(tag));
  const text = [langs.join(', '), formats.join(' ')].filter(Boolean).join(' · ');
  return text ? `🔊 ${text}` : '';
}

function compactCard(stream, isTop, info = {}) {
  const card = stream._card;
  const icon = ICONS[card.provider] || '▶';
  const badges = card.badges || [];
  const video = [card.quality, ...VIDEO_ORDER.filter(tag => badges.includes(tag))].filter(Boolean).join(' ');
  const alsoOn = (stream._alsoOn || []).map(p => `aj na ${ICONS[p] || ''} ${p}`.replace(/\s+/g, ' '));
  const size = [bytesToHuman(card.size), ...alsoOn].filter(Boolean).join(' · ');
  const when = [info.year ? `📅 ${info.year}` : '', card.duration ? `⏱ ${card.duration}` : ''].filter(Boolean).join(' ');
  const lines = [
    info.title ? `📖 ${[info.title, info.episode].filter(Boolean).join(' · ')}` : '',
    when,
    video ? `📺 ${video}` : '',
    size ? `💾 ${size}` : '',
    audioLine(stream, badges),
    card.filename ? `📄 ${card.filename}` : ''
  ];
  return {
    ...stream,
    name: `${icon} ${card.provider}${isTop ? ' ⭐' : ''}`,
    title: lines.filter(Boolean).join('\n')
  };
}

// Title, year and episode for the 📖 and 📅 lines. Concert ids carry their
// title; for films and series the metadata is already cached by the stream
// search, and cards simply skip these lines without it.
async function cardInfoFor(getMeta, type, id) {
  const concert = decodeConcertId(id);
  if (concert) return { title: concert, year: '', episode: '' };
  try {
    const meta = await getMeta(type, id);
    const title = preferredLocalizedTitle(meta, meta?.title);
    const pad = n => String(n).padStart(2, '0');
    return {
      title: title && title !== meta?.imdbId ? title : '',
      year: meta?.year || '',
      episode: meta?.season && meta?.episode ? `S${pad(meta.season)}E${pad(meta.episode)}` : ''
    };
  } catch {
    return {};
  }
}

function strip({ _card, _alsoOn, ...stream }) {
  return stream;
}

function presentStreams(streams, prefs, info = {}) {
  const input = (streams || []).map(stream => ({ ...stream }));
  const filtered = input.filter(stream => passesFilters(stream, prefs));
  const visible = filtered.length ? filtered : input;
  const unique = prefs.dedupe ? mergeDuplicates(visible) : visible;
  if (prefs.cardStyle === 'nuvio') return unique.map(strip);
  return unique.map((stream, index) => strip(stream._card ? compactCard(stream, index === 0, info) : stream));
}

function installStreamPresenter(runtime) {
  const app = runtime.app;
  if (!app?._router?.stack || typeof runtime.buildQualityResponse !== 'function') return runtime;
  const paths = new Set(['/stream/:type/:id.json', '/:config/stream/:type/:id.json']);
  app._router.stack = app._router.stack.filter(layer => !layer.route || !paths.has(layer.route.path));

  async function send(req, res) {
    if (req.params.config) res.set('Cache-Control', 'private, max-age=60');
    // TV streams are answered before this route; film and series streams
    // belong to the sources addon while the addon is split.
    if (addonPart(decodeConfig(req.params.config)) === 'rows') return res.json({ streams: [] });
    try {
      const result = await runtime.buildQualityResponse(req);
      const prefs = parsePrefs(decodeConfig(req.params.config));
      const carded = prefs.cardStyle !== 'nuvio' && (result?.streams || []).some(stream => stream._card);
      const info = carded && typeof runtime.getMeta === 'function'
        ? await cardInfoFor(runtime.getMeta, req.params.type, req.params.id)
        : {};
      const streams = presentStreams(result?.streams, prefs, info);
      // An empty list may only mean FastShare was slow: Stremio must ask again.
      if (!streams.length) res.set('Cache-Control', 'no-store');
      res.json({ ...result, streams });
    } catch (error) {
      res.set('Cache-Control', 'no-store');
      res.json({ streams: [], error: String(error?.message || error) });
    }
  }

  app.get('/stream/:type/:id.json', send);
  app.get('/:config/stream/:type/:id.json', send);
  return { ...runtime, presentStreams, parseStreamPrefs: parsePrefs };
}

module.exports = installStreamPresenter;
module.exports.parsePrefs = parsePrefs;
module.exports.formatLanguage = formatLanguage;
module.exports.presentStreams = presentStreams;
module.exports.decodeConfig = decodeConfig;
module.exports.cardInfoFor = cardInfoFor;
