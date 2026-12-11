'use strict';

// Production report (Dune: Part Three, 2026): the stream list offered
// "Scarlett-část třetí_1994_CZdabink_DVDRip-Lt.avi" as the recommended source
// and an IMAX teaser trailer as the 4K one.

const test = require('node:test');
const assert = require('node:assert/strict');
const { rankFiles, extractSequelNumber } = require('../src/ranking');

const MB = 1024 ** 2;
const duneThree = {
  imdbId: 'tt31378509', title: 'Dune: Part Three', year: 2026, releaseInfo: '2026', runtime: '151 min', type: 'movie',
  localizedTitleData: { aliasDetails: [
    { language: 'cs', title: 'Duna: Část třetí' },
    { language: 'sk', title: 'Duna: Časť tretia' },
    { language: 'original', title: 'Dune: Part Three' }
  ] }
};
const kept = (files, meta) => rankFiles(files, meta, 'movie').map(file => file.name);

test('a different film that only shares "part three" is not offered', () => {
  assert.deepEqual(kept([{ name: 'Scarlett-část třetí_1994_CZdabink_DVDRip-Lt.avi', size: 837 * MB }], duneThree), []);
});

test('trailers, teasers and samples are not offered as the film', () => {
  assert.deepEqual(kept([
    { name: 'DUNE - PART THREE (2026) - IMAX Teaser Trailer [Original 4K Ultra HD].mkv', size: 718 * MB },
    { name: 'Dune.Part.Three.2026.2160p.sample.mkv', size: 900 * MB }
  ], duneThree), []);
});

test('a film whose own title contains "trailer" still matches', () => {
  const meta = { title: 'Trailer Park Boys: The Movie', year: 2006, releaseInfo: '2006', type: 'movie' };
  assert.deepEqual(kept([{ name: 'Trailer.Park.Boys.The.Movie.2006.1080p.CZ.Dabing.mkv', size: 4000 * MB }], meta),
    ['Trailer.Park.Boys.The.Movie.2006.1080p.CZ.Dabing.mkv']);
});

test('the previous part of a series is not offered for the next one', () => {
  assert.deepEqual(kept([
    { name: 'Dune.Part.Two.2024.2160p.CZ.Dabing.mkv', size: 20000 * MB },
    { name: 'Duna.Cast.druha.2024.1080p.CZ.mkv', size: 6000 * MB }
  ], duneThree), []);
  assert.equal(extractSequelNumber('Duna: Část třetí'), 3);
  assert.equal(extractSequelNumber('Duna: Časť tretia'), 3);
  assert.equal(extractSequelNumber('Dune Part Two'), 2);
});

test('the right film under its Czech, Slovak or English title is kept', () => {
  assert.deepEqual(kept([
    { name: 'Duna: Část třetí (2026).mp4', size: 1300 * MB, duration: 9367 },
    { name: 'Duna.Cast.tretia.2026.1080p.SK.Dabing.mkv', size: 5000 * MB },
    { name: 'Dune.Part.Three.2026.2160p.WEB-DL.CZ.Dabing.mkv', size: 18000 * MB }
  ], duneThree).sort(), [
    'Duna.Cast.tretia.2026.1080p.SK.Dabing.mkv',
    'Duna: Část třetí (2026).mp4',
    'Dune.Part.Three.2026.2160p.WEB-DL.CZ.Dabing.mkv'
  ]);
});

test('a year between underscores counts, a resolution does not', () => {
  const meta = { title: 'Scarlett', year: 1994, releaseInfo: '1994', type: 'movie' };
  assert.deepEqual(kept([{ name: 'Scarlett_2011_CZ_dabing.avi', size: 900 * MB }], meta), []);
  assert.deepEqual(kept([{ name: 'Scarlett_1994_1920x1080_CZ_dabing.mkv', size: 4000 * MB }], meta), ['Scarlett_1994_1920x1080_CZ_dabing.mkv']);
});

test('a remake from another decade is not offered, even with Czech dubbing', () => {
  const dune2021 = { title: 'Dune', year: 2021, releaseInfo: '2021', type: 'movie' };
  assert.deepEqual(kept([
    { name: 'Dune.1984.1080p.BluRay.CZ.Dabing.mkv', size: 8000 * MB },
    { name: 'Dune.2021.1080p.CZ.Dabing.mkv', size: 8000 * MB }
  ], dune2021), ['Dune.2021.1080p.CZ.Dabing.mkv']);
});
