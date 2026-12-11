'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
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
} = require('../src/tv-channels');

test('only channels that play from a Slovak connection are listed, each with a logo and group', () => {
  assert.equal(ALL_TV_CHANNELS.length, 17);
  const names = ALL_TV_CHANNELS.map(c => c.name);
  for (const name of ['JOJ', 'JOJ Plus', 'Markíza', 'Jednotka', 'TA3', 'Nova Cinema', 'CNN Prima NEWS']) assert.ok(names.includes(name), name);
  for (const name of ['Nova', 'Prima', 'ČT1']) assert.equal(names.includes(name), false, name);
  for (const channel of ALL_TV_CHANNELS) {
    assert.match(channel.id, /^fstv:[a-z0-9_]+$/);
    assert.ok(TV_GROUPS.includes(channel.group), channel.group);
    assert.match(channel.logo, /^[a-z0-9]+\.png$/);
  }
});

test('Markíza channels that refuse a server outside Slovakia are hidden unless the addon runs in Slovakia', () => {
  const visible = TV_CHANNELS.map(c => c.name);
  assert.equal(TV_CHANNELS.length, 12);
  for (const name of ['Markíza', 'Doma', 'Dajto', 'Markíza Krimi', 'TN Live']) assert.equal(visible.includes(name), false, name);
  assert.ok(visible.includes('Markíza Klasik'));
});

test('STVR answers with the HLS source unless the broadcast is blocked', () => {
  const ok = { clip: { sources: [{ src: 'https://n1.stv.livebox.sk/a.mpd', type: 'application/dash+xml' }, { src: 'https://n1.stv.livebox.sk/stv1.smil/playlist.m3u8?auth=x', type: 'application/x-mpegurl' }] } };
  assert.equal(parseStvr(ok), 'https://n1.stv.livebox.sk/stv1.smil/playlist.m3u8?auth=x');
  assert.throws(() => parseStvr({ clip: { isBlocked: true, sources: ok.clip.sources } }), /nie je dostupn/);
  assert.throws(() => parseStvr({ clip: { internet: 'N' } }), /nie je dostupn/);
});

test('Markíza and Nova embed pages give the first HLS link, or a clear geo-block error', () => {
  const html = '<script>var p = {"src":"https:\\/\\/cmesk-ott.cdn.cra.cz\\/tok==,123\\/channels\\/markiza\\/playlist\\/slo.m3u8?a=1\\u0026b=2"}</script>';
  assert.equal(parseCmsEmbed(html), 'https://cmesk-ott.cdn.cra.cz/tok==,123/channels/markiza/playlist/slo.m3u8?a=1&b=2');
  assert.throws(() => parseCmsEmbed('Sorry, this video is not available in your country'), /krajine/);
  assert.throws(() => parseCmsEmbed('<html></html>'), /stream/);
});

test('TA3 reads the source list from its player script', () => {
  const js = 'var my = {}; my.embedurl = [{"src":"//n15.stv.livebox.sk/ta3/1.smil/playlist.m3u8?auth=z"}]; my.other = 1;';
  assert.equal(parseTa3(js), 'https://n15.stv.livebox.sk/ta3/1.smil/playlist.m3u8?auth=z');
});

test('Prima skips DRM streams and prefers the HD playlist', () => {
  const data = { streamInfos: [
    { url: 'https://p.cdn.cra.cz/x/playlist-live_lq.m3u8' },
    { url: 'https://p.cdn.cra.cz/x/playlist-live_hd.m3u8', drm: [{ type: 'widevine' }] },
    { url: 'https://p.cdn.cra.cz/x/playlist-live_hq.m3u8', quality: 'hd' }
  ] };
  assert.equal(parsePrima(data), 'https://p.cdn.cra.cz/x/playlist-live_hq.m3u8');
  assert.throws(() => parsePrima({ streamInfos: [{ url: 'https://x/hd.m3u8', drm: [{}] }] }), /stream/);
});

test('resolved links are reused for a few minutes; JOJ needs no lookup at all', async () => {
  let clock = 0;
  const calls = [];
  const resolve = createResolver({
    now: () => clock,
    fetchText: async url => { calls.push(url); return JSON.stringify({ clip: { sources: [{ src: `https://n1.stv.livebox.sk/s.m3u8?auth=${calls.length}`, type: 'application/x-mpegurl' }] } }); }
  });
  const joj = await resolve(TV_CHANNELS.find(c => c.name === 'JOJ'));
  assert.equal(joj.url, 'https://live.cdn.joj.sk/live/andromeda/joj-1080.m3u8');
  assert.equal(joj.referer, 'https://media.joj.sk/');
  assert.equal(calls.length, 0);

  const jednotka = TV_CHANNELS.find(c => c.name === 'Jednotka');
  assert.match((await resolve(jednotka)).url, /auth=1/);
  clock = 60 * 1000;
  assert.match((await resolve(jednotka)).url, /auth=1/, 'cached');
  clock = 10 * 60 * 1000;
  assert.match((await resolve(jednotka)).url, /auth=2/, 'refreshed');
  assert.match(calls[0], /live5f\.json\?c=1&/);
});

test('a channel that needs a Referer plays through the Stremio streaming server with that header', () => {
  const channel = TV_CHANNELS.find(c => c.name === 'JOJ');
  const stream = tvStream(channel, { url: 'https://live.cdn.joj.sk/live/andromeda/joj-1080.m3u8', referer: 'https://media.joj.sk/' });
  assert.equal(stream.url, 'https://live.cdn.joj.sk/live/andromeda/joj-1080.m3u8');
  assert.equal(stream.behaviorHints.notWebReady, true);
  assert.equal(stream.behaviorHints.proxyHeaders.request.Referer, 'https://media.joj.sk/');
  assert.match(stream.name, /JOJ/);

  const plain = tvStream(TV_CHANNELS.find(c => c.name === 'TA3'), { url: 'https://n15.stv.livebox.sk/ta3.m3u8' });
  assert.equal(plain.behaviorHints?.proxyHeaders, undefined);
});

test('the TV catalog lists every channel with its logo and filters by group', () => {
  const all = tvCatalog('https://addon.example');
  assert.equal(all.length, 12);
  assert.equal(all[0].type, 'tv');
  assert.equal(all[0].poster, `https://addon.example/tv-logos/${TV_CHANNELS[0].logo}`);
  assert.equal(all[0].posterShape, 'landscape');
  const joj = tvCatalog('https://addon.example', 'JOJ');
  assert.deepEqual(joj.map(m => m.name), ['JOJ', 'JOJ Plus', 'JOJ Krimi', 'JOJ 24']);

  const meta = tvMeta(TV_CHANNELS[0], 'https://addon.example');
  assert.equal(meta.behaviorHints.defaultVideoId, TV_CHANNELS[0].id);
  assert.equal(tvMeta(null, ''), null);
});
