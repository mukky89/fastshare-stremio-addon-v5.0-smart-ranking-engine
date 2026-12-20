'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
// The app fetches through node-fetch: replace it before the app loads, so
// tests never reach fastshare.cz; `outside` answers chosen URLs.
const realNodeFetch = require('node-fetch');
let outside = () => null;
const offlineFetch = async (url, options) => {
  const answer = outside(String(url));
  if (answer) return answer;
  if (String(url).startsWith('http://127.0.0.1')) return realNodeFetch(url, options);
  throw new Error(`offline test: ${url}`);
};
require.cache[require.resolve('node-fetch')].exports = Object.assign(offlineFetch, realNodeFetch);
const runtime = require('../src/entrypoint');
const { addonPart } = require('../src/feature-flags');
const { savedConfig, prefsForPart } = require('../src/configure-fix');
const { concertStream } = require('../src/concert-stream-helper');
const { presentStreams, parsePrefs, cardInfoFor } = require('../src/stream-presenter');

const encode = cfg => Buffer.from(JSON.stringify(cfg), 'utf8').toString('base64url');
const decode = token => JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
const ROWS = encode({ username: 'fs', password: 'fp', lang: 'czsk' });
const SOURCES = encode({ username: 'fs', password: 'fp', lang: 'czsk', part: 'sources' });

async function withSplit(value, fn) {
  const before = process.env.SPLIT_SOURCES;
  if (value === undefined) delete process.env.SPLIT_SOURCES; else process.env.SPLIT_SOURCES = value;
  try { return await fn(); } finally {
    if (before === undefined) delete process.env.SPLIT_SOURCES; else process.env.SPLIT_SOURCES = before;
  }
}

// Starts the real app; outside requests fail at once unless `answer` answers them.
async function withServer(fn, answer = () => null) {
  outside = answer;
  const server = runtime.app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    outside = () => null;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
const fastshareOk = url => (url.startsWith('https://fastshare.cz/api')
  ? new realNodeFetch.Response(JSON.stringify({ user: { hash: 'test-hash' } }), { headers: { 'content-type': 'application/json' } })
  : null);
const page = async (base, path) => (await fetch(base + path, { signal: AbortSignal.timeout(5000) })).text();

const streamResource = manifest => manifest.resources.find(r => (typeof r === 'string' ? r : r.name) === 'stream');

test('addonPart: a sources token is always sources; other tokens are rows only while split is on', () =>
  withSplit('on', async () => {
    assert.equal(addonPart({ part: 'sources' }), 'sources');
    assert.equal(addonPart({}), 'rows');
    await withSplit(undefined, () => {
      assert.equal(addonPart({}), 'all');
      assert.equal(addonPart({ part: 'sources' }), 'sources');
    });
  }));

test('the sources addon has its own id and only film, series and concert streams', () =>
  withSplit('on', () => {
    const manifest = runtime.manifest(SOURCES, 'https://addon.example');
    assert.equal(manifest.id, 'community.fastshare.sources');
    assert.equal(manifest.name, '⚡ FastShare zdroje');
    assert.deepEqual(manifest.resources, [
      { name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt', 'concert', 'person-credit:'] }
    ]);
    assert.deepEqual(manifest.types, ['movie', 'series']);
    assert.deepEqual(manifest.catalogs, []);
    assert.equal(manifest.behaviorHints.configurable, true);
    assert.equal(manifest.behaviorHints.configurationRequired, false);
  }));

test('while split is on, the installed addon keeps its rows and streams only TV', () =>
  withSplit('on', () => {
    const manifest = runtime.manifest(ROWS, 'https://addon.example');
    assert.equal(manifest.id, 'community.fastshare.webshare.unified');
    assert.deepEqual(streamResource(manifest), { name: 'stream', types: ['tv'], idPrefixes: ['fstv:'] });
    assert.ok(manifest.catalogs.some(c => c.id === 'unified-tv'));
    assert.ok(manifest.resources.includes('catalog') && manifest.resources.includes('meta'));
  }));

test('without split, the installed addon is unchanged', () =>
  withSplit(undefined, () => {
    assert.equal(streamResource(runtime.manifest(ROWS, '')), 'stream');
  }));

test('while split is on, the rows addon answers film streams with an empty list', () =>
  withSplit('on', () => withServer(async base => {
    const res = await fetch(`${base}/${ROWS}/stream/movie/tt0111161.json`, { signal: AbortSignal.timeout(5000) });
    assert.deepEqual(await res.json(), { streams: [] });
  })));

test('while split is on, a TV channel from the rows addon still plays', () =>
  withSplit('on', () => withServer(async base => {
    // JOJ's live URL is built without any outside request.
    const res = await fetch(`${base}/${ROWS}/stream/tv/fstv:joj.json`, { signal: AbortSignal.timeout(5000) });
    const { streams } = await res.json();
    assert.equal(streams.length, 1);
    assert.equal(streams[0].name, '📺 JOJ');
  })));

test('the rows addon settings page offers a one-click install of the sources addon', () =>
  withSplit('on', () => withServer(async base => {
    const html = await (await fetch(`${base}/${ROWS}/configure`, { signal: AbortSignal.timeout(5000) })).text();
    const link = html.match(/href="stremio:\/\/[^"]*\/([A-Za-z0-9_-]+)\/manifest\.json"/);
    assert.ok(link, 'stremio:// install link');
    assert.deepEqual(decode(link[1]), { ...decode(ROWS), part: 'sources' });
    assert.match(html, /⚡ FastShare zdroje/);

    const own = await (await fetch(`${base}/${SOURCES}/configure`, { signal: AbortSignal.timeout(5000) })).text();
    assert.doesNotMatch(own, /Nainštalovať ⚡ FastShare zdroje/);
  })));

test('saving settings from the sources addon keeps it the sources addon', () => {
  const ok = { ok: true };
  const fastCreds = { username: 'fs', password: 'fp' };
  const webCreds = { username: '', password: '' };
  const prefs = { lang: 'czsk' };
  const fromSources = savedConfig({ saved: decode(SOURCES), fastCreds, webCreds, fastAuth: ok, webAuth: { ok: false }, prefs });
  assert.equal(fromSources.part, 'sources');
  assert.equal(fromSources.username, 'fs');
  const fromRows = savedConfig({ saved: decode(ROWS), fastCreds, webCreds, fastAuth: ok, webAuth: { ok: false }, prefs });
  assert.equal('part' in fromRows, false);
});

test('a concert from the sources addon gets the new card with the concert title', async () => {
  const file = { provider: 'FastShare', name: 'Metallica S&M2 2160p Atmos 5.1.mkv', size: 5 * 1024 ** 3, durationText: '2:40:00' };
  const stream = concertStream(file, 'https://addon.example/play/x');
  assert.deepEqual(stream._card, {
    provider: 'FastShare', quality: '4K', size: 5 * 1024 ** 3, duration: '2:40:00',
    badges: stream._card.badges, filename: file.name
  });
  assert.ok(stream._card.badges.includes('Atmos'));
  const id = 'concert:' + Buffer.from('Metallica – S&M2', 'utf8').toString('base64url');
  let metaCalls = 0;
  const info = await cardInfoFor(async () => { metaCalls += 1; return {}; }, 'movie', id);
  assert.deepEqual(info, { title: 'Metallica – S&M2', year: '', episode: '' });
  assert.equal(metaCalls, 0);
  const [card] = presentStreams([stream], parsePrefs({}), info);
  assert.equal(card.name, '⚡ FastShare ⭐');
  assert.deepEqual(card.title.split('\n').slice(0, 3), ['📖 Metallica – S&M2', '⏱ 2:40:00', '📺 4K']);
});

test('while split is on, each settings page shows only what that addon uses', () =>
  withSplit('on', () => withServer(async base => {
    const rows = await page(base, `/${ROWS}/configure`);
    assert.match(rows, /name="rows"/);
    assert.doesNotMatch(rows, /name="lang"|name="cardStyle"/);
    assert.match(rows, /Filtre a vzhľad zdrojov/);
    const sources = await page(base, `/${SOURCES}/configure`);
    assert.match(sources, /name="lang"/);
    assert.doesNotMatch(sources, /name="rows"/);
  })));

test('saving one addon keeps the settings that only the other addon shows', () =>
  withSplit('on', () => {
    const saved = { lang: 'dub', maxQuality: '1080p', hideRows: ['xmas'] };
    const rows = prefsForPart('rows', { rowsShown: '1', rows: ['popular'] }, saved);
    assert.equal(rows.lang, 'dub');
    assert.equal(rows.maxQuality, '1080p');
    assert.ok(rows.hideRows.includes('xmas'));
    const sources = prefsForPart('sources', { lang: 'czsk' }, saved);
    assert.equal(sources.lang, 'czsk');
    assert.deepEqual(sources.hideRows, ['xmas']);
  }));

test('saving the main addon warns that reinstalling moves its rows and offers the sources addon again', () =>
  withSplit('on', () => withServer(async base => {
    const body = new URLSearchParams({ existing: ROWS, username: 'fs', password: '', rowsShown: '1' });
    const html = await (await fetch(`${base}/configure`, { method: 'POST', body, signal: AbortSignal.timeout(5000) })).text();
    assert.match(html, /presunie na koniec/);
    assert.match(html, /Nainštalovať ⚡ FastShare zdroje/);
  }, fastshareOk)));

test('the sources install link drops old Webshare logins while Webshare is off', () =>
  withSplit('on', () => withServer(async base => {
    const old = encode({ username: 'fs', password: 'fp', webshareUsername: 'ws', websharePassword: 'wp' });
    const html = await page(base, `/${old}/configure`);
    const link = html.match(/href="stremio:\/\/[^"]*\/([A-Za-z0-9_-]+)\/manifest\.json"/);
    assert.ok(link);
    const cfg = decode(link[1]);
    assert.equal(cfg.part, 'sources');
    assert.equal('webshareUsername' in cfg || 'websharePassword' in cfg, false);
  })));

test('the sources install box also gives the address to copy into other apps', () =>
  withSplit('on', () => withServer(async base => {
    const html = await page(base, `/${ROWS}/configure`);
    const link = html.match(/href="stremio:\/\/([^"]+)"/);
    const copy = html.match(/<textarea readonly[^>]*>([^<]+)<\/textarea>/);
    assert.ok(link && copy);
    assert.equal(copy[1], `http://${link[1]}`);
    assert.equal(decode(copy[1].split('/').at(-2)).part, 'sources');
  })));
