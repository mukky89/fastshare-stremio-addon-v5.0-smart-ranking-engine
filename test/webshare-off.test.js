'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const runtime = require('../src/entrypoint');

const token = cfg => Buffer.from(JSON.stringify(cfg), 'utf8').toString('base64url');
const withEnv = async (vars, fn) => {
  const saved = Object.fromEntries(Object.keys(vars).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { return await fn(); } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};
const OLD_TOKEN = token({ username: 'fs', password: 'fp', webshareUsername: 'ws', websharePassword: 'wp' });

test('an old token with Webshare credentials gets no Webshare login while Webshare is off', () =>
  withEnv({ WEBSHARE: undefined, WEBSHARE_USERNAME: undefined, WEBSHARE_PASSWORD: undefined }, () => {
    const cfg = runtime.unifiedConfig({ params: { config: OLD_TOKEN } });
    assert.deepEqual(cfg.webshare, { username: '', password: '' });
    assert.deepEqual(cfg.fastshare, { username: 'fs', password: 'fp' });
  }));

test('Webshare credentials from the server environment are ignored too while Webshare is off', () =>
  withEnv({ WEBSHARE: undefined, WEBSHARE_USERNAME: 'envws', WEBSHARE_PASSWORD: 'envwp' }, () => {
    assert.deepEqual(runtime.unifiedConfig({ params: {} }).webshare, { username: '', password: '' });
  }));

test('WEBSHARE=on brings Webshare back', () =>
  withEnv({ WEBSHARE: 'on' }, () => {
    assert.deepEqual(runtime.unifiedConfig({ params: { config: OLD_TOKEN } }).webshare, { username: 'ws', password: 'wp' });
  }));

test('the manifest and the settings page do not mention Webshare while it is off', () =>
  withEnv({ WEBSHARE: undefined }, async () => {
    const manifest = runtime.manifest(OLD_TOKEN, 'https://addon.example');
    assert.equal(manifest.name, 'FastShare');
    assert.doesNotMatch(manifest.description, /Webshare/);
    assert.equal(manifest.config.some(item => /webshare/i.test(item.key)), false);

    const server = runtime.app.listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const base = `http://127.0.0.1:${server.address().port}`;
      for (const path of ['/configure', `/${OLD_TOKEN}/configure`]) {
        const html = await (await fetch(base + path, { signal: AbortSignal.timeout(5000) })).text();
        assert.doesNotMatch(html, /name="webshareUsername"/, path);
        assert.doesNotMatch(html, /Webshare/, path);
      }
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }));

test('/health and /deploy-info do not list Webshare while it is off', () =>
  withEnv({ WEBSHARE: undefined }, async () => {
    const server = runtime.app.listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const base = `http://127.0.0.1:${server.address().port}`;
      const health = await (await fetch(`${base}/health`)).json();
      assert.equal(health.addon, 'FastShare');
      assert.deepEqual(health.providers, ['fastshare']);
      const info = await (await fetch(`${base}/deploy-info`)).json();
      assert.doesNotMatch(JSON.stringify(info), /webshare/i);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }));
