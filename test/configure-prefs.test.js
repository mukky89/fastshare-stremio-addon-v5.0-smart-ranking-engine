'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { prefsFromForm, credentialsFromForm, settingsFields } = require('../src/configure-fix');

test('form settings are stored as validated preferences', () => {
  assert.deepEqual(
    prefsFromForm({ cardStyle: 'nuvio', lang: 'czsk', maxQuality: '720p', maxSizeGB: '10', dedupe: '1' }),
    { cardStyle: 'nuvio', lang: 'czsk', maxQuality: '720p', maxSizeGB: 10, dedupe: true, hideRows: [] }
  );
  // An unchecked checkbox is simply missing from the form body.
  assert.equal(prefsFromForm({}).dedupe, false);
  assert.equal(prefsFromForm({ lang: '<script>' }).lang, 'all');
});

test('blank passwords keep the saved ones when the username is unchanged', () => {
  const saved = { username: 'fan', password: 'old-fs', webshareUsername: 'web', websharePassword: 'old-ws' };
  const before = process.env.WEBSHARE;
  process.env.WEBSHARE = 'on';
  let kept;
  try {
    kept = credentialsFromForm({ username: 'fan', password: '', webshareUsername: 'web', websharePassword: '' }, saved);
  } finally {
    if (before === undefined) delete process.env.WEBSHARE; else process.env.WEBSHARE = before;
  }
  assert.deepEqual(kept, {
    fast: { username: 'fan', password: 'old-fs' },
    web: { username: 'web', password: 'old-ws' }
  });
  // With Webshare off (the default) its fields are ignored.
  assert.deepEqual(credentialsFromForm({ webshareUsername: 'web', websharePassword: 'x' }, saved).web, { username: '', password: '' });

  const changedUser = credentialsFromForm({ username: 'someone-else', password: '' }, saved);
  assert.equal(changedUser.fast.password, '');

  const newPassword = credentialsFromForm({ username: 'fan', password: 'new-fs' }, saved);
  assert.equal(newPassword.fast.password, 'new-fs');
});

test('settings fields preselect the saved preferences', () => {
  const html = settingsFields({ cardStyle: 'nuvio', lang: 'dub', maxQuality: '1080p', maxSizeGB: 5, dedupe: false });
  assert.match(html, /<option value="nuvio" selected>/);
  assert.match(html, /<option value="dub" selected>/);
  assert.match(html, /<option value="1080p" selected>/);
  assert.match(html, /<option value="5" selected>/);
  assert.doesNotMatch(html, /name="dedupe" value="1" checked/);
  assert.match(settingsFields({ dedupe: true }), /name="dedupe" value="1" checked/);
});

test('unticked row groups are stored as hidden; an old form without row boxes hides nothing', () => {
  assert.deepEqual(prefsFromForm({ rowsShown: '1', rows: ['popular', 'latest', 'dub'] }).hideRows,
    ['tv', 'xmas', 'local', '4k', 'genres', 'concerts']);
  assert.deepEqual(prefsFromForm({ rowsShown: '1', rows: 'popular' }).hideRows,
    ['tv', 'latest', 'xmas', 'dub', 'local', '4k', 'genres', 'concerts']);
  assert.deepEqual(prefsFromForm({ rowsShown: '1', rows: 'tv' }).hideRows,
    ['popular', 'latest', 'xmas', 'dub', 'local', '4k', 'genres', 'concerts']);
  assert.deepEqual(prefsFromForm({}).hideRows, []);
  const html = settingsFields({ hideRows: ['xmas'] });
  assert.match(html, /name="rows" value="popular" checked/);
  assert.match(html, /name="rows" value="xmas">/);
  assert.match(html, /name="rowsShown" value="1"/);
});
