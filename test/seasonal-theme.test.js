'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { isChristmasSeason, seasonalBackground, seasonalPageCss } = require('../src/seasonal-theme');

const at = value => new Date(value);

test('the Christmas look runs from 1 December to 6 January', () => {
  assert.equal(isChristmasSeason(at('2026-12-01T12:00:00Z'), {}), true);
  assert.equal(isChristmasSeason(at('2026-12-24T12:00:00Z'), {}), true);
  assert.equal(isChristmasSeason(at('2027-01-06T12:00:00Z'), {}), true);
  assert.equal(isChristmasSeason(at('2027-01-07T12:00:00Z'), {}), false);
  assert.equal(isChristmasSeason(at('2026-11-30T12:00:00Z'), {}), false);
  assert.equal(isChristmasSeason(at('2026-07-01T12:00:00Z'), {}), false);
});

test('XMAS_THEME=on or off overrides the dates', () => {
  assert.equal(isChristmasSeason(at('2026-07-01T12:00:00Z'), { XMAS_THEME: 'on' }), true);
  assert.equal(isChristmasSeason(at('2026-12-24T12:00:00Z'), { XMAS_THEME: 'off' }), false);
});

test('the background and the page styles are only given in season', () => {
  const xmas = at('2026-12-24T12:00:00Z');
  const summer = at('2026-07-01T12:00:00Z');
  assert.equal(seasonalBackground('https://addon.example', xmas, {}), 'https://addon.example/xmas-bg.png');
  assert.equal(seasonalBackground('https://addon.example', summer, {}), undefined);
  assert.equal(seasonalBackground('', xmas, {}), undefined);
  assert.match(seasonalPageCss(xmas, {}), /xmas-bg\.png/);
  assert.match(seasonalPageCss(xmas, {}), /prefers-reduced-motion/);
  assert.equal(seasonalPageCss(summer, {}), '');
});

test('in season the manifest, the TV pages and the settings page look like Christmas', async () => {
  const runtime = require('../src/entrypoint');
  const server = runtime.app.listen(0, '127.0.0.1');
  const previous = process.env.XMAS_THEME;
  try {
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`;
    const get = path => fetch(base + path, { signal: AbortSignal.timeout(5000) });

    process.env.XMAS_THEME = 'on';
    assert.equal((await (await get('/manifest.json')).json()).background, `${base}/xmas-bg.png`);
    const { meta } = await (await get('/meta/tv/fstv:joj.json')).json();
    assert.equal(meta.background, `${base}/xmas-bg.png`);
    assert.match(await (await get('/configure')).text(), /xmas-bg\.png/);
    const image = await get('/xmas-bg.png');
    assert.equal(image.status, 200);
    assert.match(image.headers.get('content-type'), /image\/png/);
    await image.arrayBuffer();

    process.env.XMAS_THEME = 'off';
    assert.equal((await (await get('/manifest.json')).json()).background, undefined);
    assert.equal((await (await get('/meta/tv/fstv:joj.json')).json()).meta.background, undefined);
    assert.doesNotMatch(await (await get('/configure')).text(), /xmas-bg\.png/);
  } finally {
    if (previous === undefined) delete process.env.XMAS_THEME;
    else process.env.XMAS_THEME = previous;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
