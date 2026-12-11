'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SnapshotCache } = require('../src/catalog-order');

const tick = () => new Promise(resolve => setImmediate(resolve));

test('an expired snapshot is served at once while one background rebuild runs', async () => {
  const cache = new SnapshotCache(1000, 80);
  let calls = 0;
  let release;
  const slow = () => { calls++; return new Promise(resolve => { release = resolve; }); };
  assert.deepEqual(await cache.get('k', async () => { calls++; return ['old']; }), ['old']);
  cache.entries.get('k').at -= 5000;

  assert.deepEqual(await cache.get('k', slow), ['old']);
  assert.deepEqual(await cache.get('k', slow), ['old']);
  assert.equal(calls, 2, 'only one refresh starts for concurrent stale reads');

  release(['new']);
  await tick(); await tick();
  assert.deepEqual(await cache.get('k', slow), ['new']);
  assert.equal(calls, 2);
});

test('a failed background rebuild keeps the previous snapshot', async () => {
  const cache = new SnapshotCache(1000, 80);
  await cache.get('k', async () => ['old']);
  cache.entries.get('k').at -= 5000;
  assert.deepEqual(await cache.get('k', async () => { throw new Error('provider down'); }), ['old']);
  await tick(); await tick();
  assert.deepEqual(await cache.get('k', async () => ['new']), ['old'], 'still stale, so it refreshes again in the background');
  await tick(); await tick();
  assert.deepEqual(await cache.get('k', async () => ['newer']), ['new']);
});
