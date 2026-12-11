'use strict';

// Live TV from the broadcasters' own free web players. The channel list and
// the way each stream is looked up are ported from sleduj-tv/
// plugin.video.freeview.sk (Apache-2.0, logos in public/tv-logos come from
// it too). Only channels that play from a Slovak connection are listed:
// Nova, Prima and ČT are limited to Czech viewers apart from the two below.
// Nothing here works around DRM or country limits; a blocked channel simply
// has no stream.

const path = require('node:path');
const { seasonalBackground } = require('./seasonal-theme');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const JOJ_REFERER = 'https://media.joj.sk/';
const MARKIZA = 'https://media.cms.markiza.sk/';
const NOVA = 'https://media.cms.nova.cz/';
const LINK_TTL_MS = 5 * 60 * 1000;

const TV_GROUPS = ['JOJ', 'Markíza', 'STVR', 'TA3', 'Nova', 'Prima'];

const channel = (key, name, group, logo, source) => ({ id: `fstv:${key}`, key, name, group, logo, ...source });
const ALL_TV_CHANNELS = [
  channel('joj', 'JOJ', 'JOJ', 'joj.png', { kind: 'joj', slug: 'joj' }),
  channel('joj_plus', 'JOJ Plus', 'JOJ', 'plus.png', { kind: 'joj', slug: 'plus' }),
  channel('joj_krimi', 'JOJ Krimi', 'JOJ', 'wau.png', { kind: 'joj', slug: 'wau' }),
  channel('joj_24', 'JOJ 24', 'JOJ', 'joj24.png', { kind: 'joj', slug: 'joj_news' }),
  channel('markiza', 'Markíza', 'Markíza', 'markiza.png', { kind: 'cms', base: MARKIZA, slug: 'markiza-live', autoplay: 'any', skServerOnly: true }),
  channel('markiza_doma', 'Doma', 'Markíza', 'doma.png', { kind: 'cms', base: MARKIZA, slug: 'doma-live', autoplay: 'any', skServerOnly: true }),
  channel('markiza_dajto', 'Dajto', 'Markíza', 'dajto.png', { kind: 'cms', base: MARKIZA, slug: 'dajto-live', autoplay: 'any', skServerOnly: true }),
  channel('markiza_krimi', 'Markíza Krimi', 'Markíza', 'krimi.png', { kind: 'cms', base: MARKIZA, slug: 'krimi-live', autoplay: 'any', skServerOnly: true }),
  channel('markiza_klasik', 'Markíza Klasik', 'Markíza', 'klasik.png', { kind: 'cms', base: MARKIZA, slug: 'klasik-live', autoplay: 'any' }),
  channel('markiza_tn', 'TN Live', 'Markíza', 'markizatnlive.png', { kind: 'cms', base: MARKIZA, slug: 'BQeGg0uPHJP', autoplay: 'any', skServerOnly: true }),
  channel('stvr_1', 'Jednotka', 'STVR', 'stv1.png', { kind: 'stvr', number: 1 }),
  channel('stvr_2', 'Dvojka', 'STVR', 'stv2.png', { kind: 'stvr', number: 2 }),
  channel('stvr_24', 'STVR 24', 'STVR', 'spravy.png', { kind: 'stvr', number: 3 }),
  channel('stvr_sport', 'STVR Šport', 'STVR', 'stv3.png', { kind: 'stvr', number: 15 }),
  channel('ta3', 'TA3', 'TA3', 'ta3.png', { kind: 'ta3' }),
  channel('nova_cinema', 'Nova Cinema', 'Nova', 'novacinema.png', { kind: 'cms', base: NOVA, slug: 'nova-cinema-live', autoplay: '1', referer: NOVA }),
  channel('prima_news', 'CNN Prima NEWS', 'Prima', 'primanews.png', { kind: 'prima', product: 'id-p650443' })
];
// Markíza's player refuses to hand out these channels to a server outside
// Slovakia (the stream itself then plays fine for a Slovak viewer). The addon
// runs in Amsterdam, so they are only listed when it runs on a Slovak
// connection (TV_SK_SERVER=1). Markíza Klasik has no such check.
const TV_CHANNELS = ALL_TV_CHANNELS.filter(item => !item.skServerOnly || process.env.TV_SK_SERVER === '1');
const BY_ID = new Map(TV_CHANNELS.map(item => [item.id, item]));

function httpUrl(value) {
  if (typeof value !== 'string') return null;
  const url = value.startsWith('//') ? `https:${value}` : value;
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) && parsed.hostname ? url : null;
  } catch { return null; }
}

function parseStvr(data) {
  const clip = data?.clip || {};
  if (data?.error || clip.internet === 'N' || clip.isBlocked) throw new Error('Vysielanie STVR teraz nie je dostupné.');
  for (const source of clip.sources || []) {
    const url = httpUrl(source?.src);
    if (url && (source.type === 'application/x-mpegurl' || (!source.type && new URL(url).pathname.endsWith('.m3u8')))) return url;
  }
  throw new Error('STVR nevrátila HLS stream.');
}

function parseCmsEmbed(text) {
  const clean = String(text || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/\\\//g, '/').replace(/\\u0026/gi, '&').replace(/\\u002F/gi, '/').replace(/\\u003d/gi, '=');
  if (/not available in your country/i.test(clean)) throw new Error('Vysielanie nie je dostupné v tejto krajine.');
  const match = clean.match(/(?:https?:)?\/\/[^\s"'<>\\]+?\.m3u8(?:\?[^\s"'<>\\]*)?/i);
  const url = match && httpUrl(match[0]);
  if (!url) throw new Error('V prehrávači stanice sa nenašiel HLS stream.');
  return url;
}

function parseTa3(text) {
  const marker = String(text || '').search(/my\.embedurl\s*=/);
  const start = marker < 0 ? -1 : text.indexOf('[', marker);
  if (start < 0) throw new Error('TA3 nevrátila zoznam streamov.');
  let depth = 0, inString = false, escaped = false, end = -1;
  for (let i = start; i < text.length && end < 0; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) end = i;
  }
  const sources = end > 0 ? JSON.parse(text.slice(start, end + 1)) : [];
  for (const source of sources) {
    const url = httpUrl(source?.src);
    if (url && new URL(url).pathname.endsWith('.m3u8')) return url;
  }
  throw new Error('TA3 nevrátila HLS stream.');
}

function parsePrima(data) {
  if (!data || data.error || data.isBlocked) throw new Error('Prima odmietla vysielanie.');
  const hasDrm = drm => Array.isArray(drm) ? drm.length > 0 : Boolean(drm);
  const candidates = [];
  for (const item of data.streamInfos || []) {
    const url = httpUrl(item?.url);
    if (!url || hasDrm(item.drm) || item.isBlocked) continue;
    const file = new URL(url).pathname.toLowerCase();
    if (!file.endsWith('.m3u8')) continue;
    const quality = String(item.quality || '').toLowerCase();
    const score = file.includes('hd.m3u8') || ['hd', '1080p', '720p'].includes(quality) ? 2 : file.includes('lq.m3u8') ? 0 : 1;
    candidates.push({ score, url });
  }
  if (!candidates.length) throw new Error('Prima nevrátila voľný HLS stream.');
  return candidates.sort((a, b) => b.score - a.score)[0].url;
}

function createResolver({ fetchText, now = Date.now, ttlMs = LINK_TTL_MS }) {
  const cache = new Map();
  async function lookup(item) {
    if (item.kind === 'joj') return { url: `https://live.cdn.joj.sk/live/andromeda/${item.slug}-1080.m3u8`, referer: JOJ_REFERER };
    if (item.kind === 'stvr') {
      const text = await fetchText(`https://www.stvr.sk/json/live5f.json?c=${item.number}&b=msie&p=win&v=11&f=0&d=1`, { Accept: 'application/json' });
      return { url: parseStvr(JSON.parse(text)) };
    }
    if (item.kind === 'ta3') return { url: parseTa3(await fetchText('https://embed.livebox.cz/ta3_v2/live-source.js', { Accept: 'application/javascript, */*' })) };
    if (item.kind === 'cms') {
      const url = parseCmsEmbed(await fetchText(`${item.base}embed/${item.slug}?autoplay=${item.autoplay || '1'}`, { Accept: 'text/html,application/xhtml+xml' }));
      return item.referer ? { url, referer: item.referer } : { url };
    }
    if (item.kind === 'prima') {
      const text = await fetchText(`https://api.play-backend.iprima.cz/api/v1/products/${item.product}/play`, { Accept: 'application/json' });
      return { url: parsePrima(JSON.parse(text)) };
    }
    throw new Error('Neznáma stanica.');
  }
  return async function resolve(item) {
    const hit = cache.get(item.id);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    const value = await lookup(item);
    cache.set(item.id, { at: now(), value });
    return value;
  };
}

function tvMeta(item, baseUrl = '') {
  if (!item) return null;
  const logo = `${baseUrl}/tv-logos/${item.logo}`;
  return {
    id: item.id,
    type: 'tv',
    name: item.name,
    poster: logo,
    posterShape: 'landscape',
    logo,
    background: seasonalBackground(baseUrl),
    genres: [item.group],
    description: `Živé vysielanie stanice ${item.name} z jej bezplatného webového prehrávača.`,
    behaviorHints: { defaultVideoId: item.id }
  };
}

function tvCatalog(baseUrl = '', group = '') {
  return TV_CHANNELS.filter(item => !group || item.group === group).map(item => {
    const { behaviorHints, ...meta } = tvMeta(item, baseUrl);
    return meta;
  });
}

function tvStream(item, resolved) {
  const stream = {
    name: `📺 ${item.name}`,
    title: `🔴 Živé vysielanie • ${item.group}`,
    url: resolved.url
  };
  // Referer-protected streams are played through Stremio's streaming server,
  // which is the only way to send the header.
  if (resolved.referer) stream.behaviorHints = { notWebReady: true, proxyHeaders: { request: { Referer: resolved.referer, 'User-Agent': UA } } };
  return stream;
}

function publicBaseUrl(req) {
  const proto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim() || req.protocol || 'https';
  const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  return host ? `${proto}://${host}` : '';
}

function groupOf(extra) {
  try {
    const value = String(new URLSearchParams(decodeURIComponent(extra || '')).get('genre') || '');
    return TV_GROUPS.includes(value) ? value : '';
  } catch { return ''; }
}

function install(runtime) {
  const app = runtime.app;
  if (!app?._router?.stack) return runtime;
  const express = require('express');
  const { fetchWithTimeout, mapWithConcurrency } = require('./utils');
  const { wrapRoutes } = require('./route-wrap');

  const fetchText = async (url, headers = {}) => {
    const res = await fetchWithTimeout(url, { headers: { 'User-Agent': UA, ...headers } }, 15000);
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status} ${text.slice(0, 80).replace(/\s+/g, ' ')}`);
    return text;
  };
  const resolve = createResolver({ fetchText });

  app.use('/tv-logos', express.static(path.join(__dirname, '..', 'public', 'tv-logos'), { maxAge: '7d' }));

  wrapRoutes(app, ['/catalog/:type/:id.json', '/catalog/:type/:id/:extra.json', '/:config/catalog/:type/:id.json', '/:config/catalog/:type/:id/:extra.json'],
    req => req.params.id === 'unified-tv',
    (req, res) => {
      const skip = Number(new URLSearchParams(decodeURIComponent(req.params.extra || '')).get('skip')) || 0;
      res.set('Cache-Control', 'public, max-age=3600');
      return res.json({ metas: skip ? [] : tvCatalog(publicBaseUrl(req), groupOf(req.params.extra)) });
    });

  wrapRoutes(app, ['/meta/:type/:id.json', '/:config/meta/:type/:id.json'],
    req => BY_ID.has(req.params.id),
    (req, res) => {
      res.set('Cache-Control', 'public, max-age=3600');
      return res.json({ meta: tvMeta(BY_ID.get(req.params.id), publicBaseUrl(req)) });
    });

  wrapRoutes(app, ['/stream/:type/:id.json', '/:config/stream/:type/:id.json'],
    req => BY_ID.has(req.params.id),
    async (req, res) => {
      const item = BY_ID.get(req.params.id);
      res.set('Cache-Control', 'no-store, max-age=0');
      try {
        const resolved = await resolve(item);
        console.log('[tv-stream]', JSON.stringify({ channel: item.key, ok: true, host: new URL(resolved.url).host }));
        return res.json({ streams: [tvStream(item, resolved)] });
      } catch (error) {
        console.error('[tv-stream]', JSON.stringify({ channel: item.key, ok: false, error: String(error?.message || error).slice(0, 160) }));
        return res.json({ streams: [] });
      }
    });

  // Resolves every channel from this server and opens each playlist, to see
  // which ones work from where the addon runs.
  app.get('/debug/tv.json', async (req, res) => {
    const rows = await mapWithConcurrency(TV_CHANNELS, 4, async item => {
      try {
        const resolved = await resolve(item);
        const check = await fetchWithTimeout(resolved.url, { headers: { 'User-Agent': UA, ...(resolved.referer ? { Referer: resolved.referer } : {}) } }, 15000);
        const head = (await check.text()).slice(0, 7);
        return { channel: item.key, name: item.name, ok: check.status === 200 && head === '#EXTM3U', playlist: check.status, url: resolved.url, referer: resolved.referer || null };
      } catch (error) {
        return { channel: item.key, name: item.name, ok: false, error: String(error?.message || error).slice(0, 160) };
      }
    });
    res.set('Cache-Control', 'no-store');
    return res.json({ ok: true, working: rows.filter(r => r.ok).length, channels: rows });
  });

  return { ...runtime, tvChannels: TV_CHANNELS };
}

module.exports = install;
Object.assign(module.exports, {
  ALL_TV_CHANNELS,
  TV_CHANNELS,
  TV_GROUPS,
  parseStvr,
  parseCmsEmbed,
  parseTa3,
  parsePrima,
  createResolver,
  tvMeta,
  tvCatalog,
  tvStream
});
