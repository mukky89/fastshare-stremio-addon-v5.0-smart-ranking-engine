'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parsePrefs,
  presentStreams,
  cardInfoFor
} = require('../src/stream-presenter');

function fastStream(overrides = {}) {
  const card = {
    provider: 'FastShare',
    quality: '4K',
    size: 7.3 * 1024 ** 3,
    duration: '42:09',
    badges: ['WEB-DL', '2160p', 'DV', 'HEVC', 'Atmos', '5.1', '🇨🇿 CZ', 'CZ AUDIO', 'DABING', 'MKV'],
    filename: 'Nocturne.S01E08.2160p.WEB-DL.DV.HEVC.Atmos.5.1.CZ.Dabing.mkv',
    ...(overrides.card || {})
  };
  return {
    name: 'FastShare + Webshare',
    title: `FastShare • ${card.badges.join(' • ')}\n${card.filename}\n4K • 7.3 GB • MKV • 42:09\n${overrides.lang ?? 'CZ Dabing'}`,
    url: 'https://addon.example/play/token/file.mkv',
    behaviorHints: { filename: card.filename, videoSize: card.size },
    _card: card
  };
}

function webStream(overrides = {}) {
  const card = {
    provider: 'Webshare',
    quality: '1080p',
    size: 1.9 * 1024 ** 3,
    duration: '',
    badges: ['WEB-DL', '1080p', 'HEVC', 'MKV'],
    filename: 'Nocturne.S01E08.1080p.WEB-DL.H265.ENG.mkv',
    ...(overrides.card || {})
  };
  return {
    name: 'FastShare + Webshare',
    title: `Webshare • ${card.badges.join(' • ')}\n${card.filename}\n1080p • 1.9 GB • MKV\n${overrides.lang ?? 'EN Audio'}`,
    url: 'https://webshare.example/file.mkv',
    behaviorHints: { filename: card.filename, videoSize: card.size },
    _card: card
  };
}

test('parsePrefs falls back to safe defaults for old config tokens', () => {
  assert.deepEqual(parsePrefs({}), { cardStyle: 'compact', lang: 'all', maxQuality: 'any', maxSizeGB: 0, dedupe: true, hideRows: [] });
  assert.deepEqual(
    parsePrefs({ cardStyle: 'nuvio', lang: 'dub', maxQuality: '1080p', maxSizeGB: '5', dedupe: '0' }),
    { cardStyle: 'nuvio', lang: 'dub', maxQuality: '1080p', maxSizeGB: 5, dedupe: false, hideRows: [] }
  );
  assert.equal(parsePrefs({ lang: 'nonsense', maxQuality: '8K', maxSizeGB: '-3' }).lang, 'all');
  assert.equal(parsePrefs({ maxQuality: '8K' }).maxQuality, 'any');
  assert.equal(parsePrefs({ maxSizeGB: '-3' }).maxSizeGB, 0);
});

const HOBIT = { title: 'Hobit: Šmakova dračí poušť', year: '2013' };

test('cards read like Stream Cinema: title, year and length, video, size, audio, file', () => {
  const [top, second] = presentStreams([fastStream(), webStream()], parsePrefs({}), HOBIT);
  assert.equal(top.name, '⚡ FastShare ⭐');
  assert.deepEqual(top.title.split('\n'), [
    '📖 Hobit: Šmakova dračí poušť',
    '📅 2013 ⏱ 42:09',
    '📺 4K DV HEVC WEB-DL',
    '💾 7.3 GB',
    '🔊 CZ · Atmos 5.1',
    '📄 Nocturne.S01E08.2160p.WEB-DL.DV.HEVC.Atmos.5.1.CZ.Dabing.mkv'
  ]);
  assert.equal(second.name, '🌐 Webshare');
  assert.deepEqual(second.title.split('\n'), [
    '📖 Hobit: Šmakova dračí poušť',
    '📅 2013',
    '📺 1080p HEVC WEB-DL',
    '💾 1.9 GB',
    '🔊 EN',
    '📄 Nocturne.S01E08.1080p.WEB-DL.H265.ENG.mkv'
  ]);
  assert.equal('_card' in top, false);
  assert.equal(top.url, 'https://addon.example/play/token/file.mkv');
});

test('an episode adds SxxEyy to the title line', () => {
  const [card] = presentStreams([fastStream()], parsePrefs({}), { title: 'Nocturne', year: '2025', episode: 'S01E08' });
  assert.equal(card.title.split('\n')[0], '📖 Nocturne · S01E08');
});

test('without title data the card starts with the length and keeps the rest', () => {
  const [card] = presentStreams([fastStream()], parsePrefs({}));
  assert.deepEqual(card.title.split('\n').slice(0, 2), ['⏱ 42:09', '📺 4K DV HEVC WEB-DL']);
});

test('the audio line lists languages and subtitles, marks unverified audio and is dropped when nothing is known', () => {
  const opts = parsePrefs({ dedupe: '0' });
  const line = (lang, card = {}) => presentStreams([webStream({ lang, card })], opts, HOBIT)[0].title.split('\n').find(l => l.startsWith('🔊'));
  assert.equal(line('EN Audio • CZ titulky'), '🔊 EN, CZ titulky');
  assert.equal(line('CZ/SK Dabing'), '🔊 CZ, SK');
  assert.equal(line('Audio neoverené'), '🔊 ❔ neoverené');
  assert.equal(line('Audio neznáme'), undefined);
  assert.equal(line('Audio neznáme', { badges: ['1080p', 'TrueHD', '7.1'] }), '🔊 TrueHD 7.1');
});

test('nuvio style keeps the machine-readable titles and only strips private data', () => {
  const original = fastStream();
  const [card] = presentStreams([original], parsePrefs({ cardStyle: 'nuvio' }));
  assert.equal(card.name, original.name);
  assert.equal(card.title, original.title);
  assert.equal('_card' in card, false);
});

test('language filter keeps CZ/SK audio or subtitles, and dub keeps only CZ/SK audio', () => {
  const czDub = fastStream();
  const skSubs = webStream({ lang: 'SK titulky', card: { filename: 'b.mkv' } });
  const en = webStream({ card: { filename: 'c.mkv' } });
  const czsk = presentStreams([czDub, skSubs, en], parsePrefs({ lang: 'czsk', cardStyle: 'nuvio' }));
  assert.deepEqual(czsk.map(s => s.behaviorHints.filename), [czDub.behaviorHints.filename, 'b.mkv']);
  const dub = presentStreams([czDub, skSubs, en], parsePrefs({ lang: 'dub', cardStyle: 'nuvio' }));
  assert.deepEqual(dub.map(s => s.behaviorHints.filename), [czDub.behaviorHints.filename]);
});

test('quality and size limits hide bigger files but keep unknown values', () => {
  const big = fastStream();
  const small = webStream();
  const unknown = webStream({ card: { quality: '', size: 0, filename: 'u.mkv' } });
  const capped = presentStreams([big, small, unknown], parsePrefs({ maxQuality: '1080p', cardStyle: 'nuvio' }));
  assert.deepEqual(capped.map(s => s.behaviorHints.filename), [small.behaviorHints.filename, 'u.mkv']);
  const sized = presentStreams([big, small], parsePrefs({ maxSizeGB: '5', cardStyle: 'nuvio' }));
  assert.deepEqual(sized.map(s => s.behaviorHints.filename), [small.behaviorHints.filename]);
});

test('filters fall back to the full list instead of showing nothing', () => {
  const en = webStream();
  const result = presentStreams([en], parsePrefs({ lang: 'dub', cardStyle: 'nuvio' }));
  assert.equal(result.length, 1);
});

test('the same file on FastShare and Webshare is shown once and says it is on both', () => {
  const name = 'Movie.2026.1080p.BluRay.CZ.Dabing.mkv';
  const fast = fastStream({ card: { filename: name, size: 4 * 1024 ** 3, quality: '1080p', badges: ['BluRay', '1080p'] } });
  const web = webStream({ lang: 'CZ Dabing', card: { filename: name.replace(/\./g, ' '), size: 4 * 1024 ** 3 + 1234 } });
  const other = webStream({ card: { filename: 'Other.mkv', size: 1024 ** 3 } });

  const merged = presentStreams([fast, web, other], parsePrefs({}));
  assert.equal(merged.length, 2);
  assert.equal(merged[0].name, '⚡ FastShare ⭐');
  assert.ok(merged[0].title.split('\n').includes('💾 4.0 GB · aj na 🌐 Webshare'), merged[0].title);

  const kept = presentStreams([fast, web, other], parsePrefs({ dedupe: '0' }));
  assert.equal(kept.length, 3);
});

test('streams without card data (concerts) pass through untouched', () => {
  const concert = { name: 'FastShare + Webshare', title: 'Koncert\nfile.mkv', url: 'https://x.example/a' };
  const [out] = presentStreams([concert], parsePrefs({}));
  assert.deepEqual(out, concert);
});

test('a special episode keeps its season 0 number on the card', async () => {
  const info = await cardInfoFor(async () => ({ title: 'Show', imdbId: 'tt1', year: '2011', season: 0, episode: 5 }), 'series', 'tt1:0:5');
  assert.equal(info.episode, 'S00E05');
});

test('card info gives up when the metadata does not come in time', async () => {
  const started = Date.now();
  const info = await cardInfoFor(() => new Promise(() => {}), 'movie', 'tt1', 50);
  assert.deepEqual(info, {});
  assert.ok(Date.now() - started < 1000);
});

test('card info hides a bare IMDb id and survives a metadata error', async () => {
  assert.equal((await cardInfoFor(async () => ({ title: 'tt7', imdbId: 'tt7', year: '2020' }), 'movie', 'tt7')).title, '');
  assert.deepEqual(await cardInfoFor(async () => { throw new Error('down'); }, 'movie', 'tt7'), {});
});

test('a hybrid release shows HYBRID on the picture line', () => {
  const stream = { name: 'x', title: 'x', url: 'https://x.example/h', _card: { provider: 'FastShare', quality: '4K', size: 0, badges: ['DV', 'HDR10', 'HYBRID', 'HEVC'], filename: 'f.mkv' } };
  const [card] = presentStreams([stream], parsePrefs({}));
  assert.ok(card.title.split('\n').includes('📺 4K DV HDR10 HYBRID HEVC'));
});
