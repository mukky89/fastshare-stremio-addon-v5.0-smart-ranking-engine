'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const runtime = require('../src/entrypoint');
const { addonPart } = require('../src/feature-flags');
const { savedConfig } = require('../src/configure-fix');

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

// Starts the real app; outside requests fail at once unless `outside` answers them.
async function withServer(fn, outside = () => null) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, options);
    const answer = outside(String(url));
    if (answer) return answer;
    throw new Error(`offline test: ${url}`);
  };
  const server = runtime.app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    globalThis.fetch = realFetch;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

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
