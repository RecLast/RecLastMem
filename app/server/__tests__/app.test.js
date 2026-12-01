import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../app.js';
import { testClient } from './helpers.js';

const config = { port: 47831, host: '127.0.0.1', language: 'en', theme: 'dark' };
const settings = { general: { language: 'en', theme: 'dark' } };

test('health endpoint reports a running service', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-app-'));
  const app = createApp({ memoryRoot: root, config, settings, version: '0.1.0', apiToken: 'test-token' });
  try {
    const response = await testClient(app, { port: config.port }).inject({ method: 'GET', url: '/api/health' });
    assert.equal(response.statusCode, 200);

    const body = response.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.version, '0.1.0');
    assert.equal(body.host, '127.0.0.1');
    assert.equal(body.port, config.port);
    assert.equal(body.memoryRoot, undefined);
    assert.equal(body.manifest, null);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('health endpoint includes manifest counts when present', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-app-'));
  try {
    fs.writeFileSync(
      path.join(root, 'manifest.json'),
      JSON.stringify({ generatedAt: '2026-01-01T00:00:00.000Z', counts: { files: 7, projects: 1 } }),
      'utf8',
    );
    const app = createApp({ memoryRoot: root, config, settings, version: '0.1.0', apiToken: 'test-token' });
    try {
      const body = (await testClient(app, { port: config.port }).inject({ method: 'GET', url: '/api/health' })).json();
      assert.deepEqual(body.manifest.counts, { files: 7, projects: 1 });
    } finally {
      await app.close();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('unknown routes return 404', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-app-'));
  const app = createApp({ memoryRoot: root, config, settings, version: '0.1.0', apiToken: 'test-token' });
  try {
    const response = await testClient(app, { token: 'test-token', port: config.port }).inject({ method: 'GET', url: '/api/nope' });
    assert.equal(response.statusCode, 404);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('tray strings follow the dashboard language', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-app-'));
  const trSettings = { general: { language: 'tr', theme: 'dark' } };
  const app = createApp({
    memoryRoot: root,
    config,
    settings: trSettings,
    version: '0.1.0',
    apiToken: 'test-token',
  });
  try {
    const client = testClient(app, { token: 'test-token', port: config.port });
    const response = await client.inject({ method: 'GET', url: '/api/tray/strings' });
    assert.equal(response.statusCode, 200);

    const body = response.json();
    assert.equal(body.language, 'tr');
    assert.equal(body.strings.open, 'Paneli aç');
    assert.equal(body.strings.quit, 'Durdur ve çık');

    const unauthorized = await client.injectRaw({ method: 'GET', url: '/api/tray/strings' });
    assert.equal(unauthorized.statusCode, 401);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('tray strings fall back to English', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-app-'));
  const app = createApp({
    memoryRoot: root,
    config,
    settings: { general: { language: 'de', theme: 'dark' } },
    version: '0.1.0',
    apiToken: 'test-token',
  });
  try {
    const body = (
      await testClient(app, { token: 'test-token', port: config.port }).inject({
        method: 'GET',
        url: '/api/tray/strings',
      })
    ).json();
    assert.equal(body.language, 'en');
    assert.equal(body.strings.open, 'Open dashboard');
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
