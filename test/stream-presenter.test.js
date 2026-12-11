'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parsePrefs,
  formatLanguage,
  presentStreams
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

test('formatLanguage turns audio labels into flags and hides unknown audio', () => {
  assert.equal(formatLanguage('CZ Dabing'), '🇨🇿 Dabing');
  assert.equal(formatLanguage('CZ/SK Dabing • CZ titulky'), '🇨🇿🇸🇰 Dabing • 🇨🇿 titulky');
  assert.equal(formatLanguage('SK titulky'), '🇸🇰 titulky');
  assert.equal(formatLanguage('EN Audio'), '🇬🇧 EN');
  assert.equal(formatLanguage('Audio neznáme'), '');
  assert.equal(formatLanguage('Audio neoverené'), '❔ jazyk neoverený');
});

test('compact cards lead with provider icon and quality, without repeated tokens', () => {
  const [top, second] = presentStreams([fastStream(), webStream()], parsePrefs({}));
  assert.equal(top.name, '⚡ FastShare · 4K');
  assert.equal(second.name, '🌐 Webshare · 1080p');
  const lines = top.title.split('\n');
  assert.deepEqual(lines, [
    '⭐ Odporúčané • 🇨🇿 Dabing',
    'WEB-DL • DV • HEVC • Atmos • 5.1 • 7.3 GB • 42:09',
    '📄 Nocturne.S01E08.2160p.WEB-DL.DV.HEVC.Atmos.5.1.CZ.Dabing.mkv'
  ]);
  assert.deepEqual(second.title.split('\n'), [
    '🇬🇧 EN',
    'WEB-DL • HEVC • 1.9 GB',
    '📄 Nocturne.S01E08.1080p.WEB-DL.H265.ENG.mkv'
  ]);
  assert.equal('_card' in top, false);
  assert.equal(top.url, 'https://addon.example/play/token/file.mkv');
});

test('compact cards drop the language line when audio is unknown', () => {
  const [card] = presentStreams([webStream({ lang: 'Audio neznáme' })], parsePrefs({ dedupe: '0' }));
  assert.equal(card.title.split('\n')[0], '⭐ Odporúčané');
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
  assert.equal(merged[0].name, '⚡ FastShare · 1080p');
  assert.match(merged[0].title.split('\n')[0], /aj na 🌐 Webshare$/);

  const kept = presentStreams([fast, web, other], parsePrefs({ dedupe: '0' }));
  assert.equal(kept.length, 3);
});

test('streams without card data (concerts) pass through untouched', () => {
  const concert = { name: 'FastShare + Webshare', title: 'Koncert\nfile.mkv', url: 'https://x.example/a' };
  const [out] = presentStreams([concert], parsePrefs({}));
  assert.deepEqual(out, concert);
});
