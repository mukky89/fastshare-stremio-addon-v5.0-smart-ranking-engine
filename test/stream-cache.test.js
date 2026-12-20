'use strict';

// A slow FastShare must not leave a film without sources for minutes: the
// search keeps running after the response timeout and caches its result, so
// the next request should find it.
process.env.PROVIDER_RESPONSE_TIMEOUT_MS = '50';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const installQualityEngine = require('../src/quality-engine');
const installStreamPresenter = require('../src/stream-presenter');

const film = { name: 'FastShare', title: 'FastShare\nFilm 2013 1080p.mkv', url: 'https://example.test/f', behaviorHints: { filename: 'Film 2013 1080p.mkv' } };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function engine(buildStreamResponse) {
  const app = express();
  app.get('/ping', (req, res) => res.end());
  return installQualityEngine({ app, buildStreamResponse, buildWebshareStreams: async () => ({ streams: [] }) });
}
const request = id => ({ params: { config: 'e30', type: 'movie', id } });

test('a film whose FastShare search timed out gets its sources on the next request', async () => {
  let slow = true;
  const runtime = engine(async () => {
    if (slow) await wait(150);
    return { streams: [film] };
  });
  const first = await runtime.buildQualityResponse(request('tt-timeout'));
  assert.equal(first.streams.length, 0);
  await wait(200);
  slow = false;
  const second = await runtime.buildQualityResponse(request('tt-timeout'));
  assert.equal(second.streams.length, 1);
});

test('a film with no sources is searched again on the next request', async () => {
  let calls = 0;
  const runtime = engine(async () => {
    calls += 1;
    return { streams: calls === 1 ? [] : [film] };
  });
  assert.equal((await runtime.buildQualityResponse(request('tt-empty'))).streams.length, 0);
  assert.equal((await runtime.buildQualityResponse(request('tt-empty'))).streams.length, 1);
});

test('found sources are still cached', async () => {
  let calls = 0;
  const runtime = engine(async () => {
    calls += 1;
    return { streams: [film] };
  });
  await runtime.buildQualityResponse(request('tt-found'));
  const again = await runtime.buildQualityResponse(request('tt-found'));
  assert.equal(again.cache, 'hit');
  assert.equal(calls, 1);
});

test('Stremio is told not to keep an empty source list, but may keep a full one', async () => {
  const app = express();
  app.get('/ping', (req, res) => res.end());
  installStreamPresenter({ app, buildQualityResponse: async req => ({ streams: req.params.id === 'tt-none' ? [] : [film] }) });
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}/e30/stream/movie`;
    const empty = await fetch(`${base}/tt-none.json`);
    assert.equal((await empty.json()).streams.length, 0);
    assert.match(empty.headers.get('cache-control'), /no-store/);
    const full = await fetch(`${base}/tt-some.json`);
    assert.equal((await full.json()).streams.length, 1);
    assert.equal(full.headers.get('cache-control'), 'private, max-age=60');
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('in the Nuvio style each source is named by its provider', async () => {
  const web = { ...film, name: 'Webshare', title: 'Webshare\nFilm 2013 720p.mkv', url: 'https://example.test/w' };
  const runtime = engine(async () => ({ streams: [film, web] }));
  const names = (await runtime.buildQualityResponse(request('tt-names'))).streams.map(stream => stream.name).sort();
  assert.deepEqual(names, ['FastShare', 'Webshare']);
});
