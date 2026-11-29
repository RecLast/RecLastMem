import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../app.js';
import { ensureMemoryRoot } from '../bootstrap.js';
import { createClientRegistry } from '../clients.js';
import { testClient } from './helpers.js';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
const baseDir = path.join(repoRoot, 'base');
const TOKEN = 'client-registry-token-0123456789';

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-clients-'));
  return { dir, file: path.join(dir, 'state', 'clients.json') };
}

test('registers a client once and counts later calls', async () => {
  const { dir, file } = tempFile();
  try {
    let clock = new Date('2026-11-29T10:00:00.000Z');
    const registry = createClientRegistry({ file, now: () => clock });

    await registry.record({ name: 'cursor', version: '1.7' });
    clock = new Date('2026-11-29T10:05:00.000Z');
    await registry.record({ name: 'cursor', version: '1.7', tool: 'memory_log' });

    const list = await registry.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'cursor');
    assert.equal(list[0].calls, 2);
    assert.equal(list[0].lastTool, 'memory_log');
    assert.equal(list[0].lastSeen, '2026-11-29T10:05:00.000Z');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('separate versions are separate entries and the list is bounded', async () => {
  const { dir, file } = tempFile();
  try {
    const registry = createClientRegistry({ file });
    await registry.record({ name: 'cursor', version: '1.0' });
    await registry.record({ name: 'cursor', version: '1.1' });
    assert.equal((await registry.list()).length, 2);

    for (let index = 0; index < 60; index += 1) {
      await registry.record({ name: `agent-${index}`, version: '1' });
    }
    assert.equal((await registry.list()).length, 50);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the API exposes clients and the obsidian state', async () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-clients-api-'));
  const root = path.join(parent, 'memory');
  await ensureMemoryRoot({ root, baseDir });

  const dirs = {
    configDir: path.join(parent, 'config'),
    configFile: path.join(parent, 'config', 'config.json'),
    logsDir: path.join(parent, 'config', 'logs'),
    secretsFile: path.join(parent, 'config', 'secrets.json'),
    lockFile: path.join(parent, 'config', 'instance.lock'),
    backupsDir: path.join(parent, 'config', 'backups'),
  };
  fs.mkdirSync(dirs.configDir, { recursive: true });

  const config = { version: 1, memoryRoot: root, port: 47866, host: '127.0.0.1' };
  const settings = JSON.parse(fs.readFileSync(path.join(root, 'system', 'settings.json'), 'utf8'));
  const opened = [];
  const app = createApp({
    memoryRoot: root,
    config,
    settings,
    dirs,
    repoRoot,
    apiToken: TOKEN,
    credentials: null,
    openExternal: async (value, kind) => { opened.push({ value, kind }); },
    selfTest: async () => ({
      ok: true,
      ms: 1,
      tools: [
        'memory_index',
        'memory_list',
        'memory_read',
        'memory_search',
        'memory_log',
        'memory_inbox_pending',
        'memory_read_batch',
        'memory_propose',
        'graph_summary',
      ],
    }),
  });
  const client = testClient(app, { token: TOKEN, port: 47866 });

  try {
    const mcp = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        host: '127.0.0.1:47866',
        authorization: `Bearer ${TOKEN}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'cursor', version: '9.9' },
        },
      },
    });
    assert.equal(mcp.statusCode, 200);

    // The registry write is fire-and-forget; give the event loop a tick.
    await new Promise((resolve) => setImmediate(resolve));

    const clients = await client.inject({ method: 'GET', url: '/api/clients' });
    const list = clients.json().clients;
    assert.equal(list.some((entry) => entry.name === 'cursor'), true);

    const selfTest = await client.inject({ method: 'POST', url: '/api/mcp/test', payload: {} });
    assert.equal(selfTest.json().ok, true);
    assert.equal(selfTest.json().tools.length, 9);
    assert.equal(selfTest.json().tools.includes('memory_log'), true);

    const unknownClient = await client.inject({
      method: 'POST',
      url: '/api/system/open-client',
      payload: { client: 'not-a-client' },
    });
    assert.equal(unknownClient.json().error, 'unknown-client');

    const knownClient = await client.inject({
      method: 'POST',
      url: '/api/system/open-client',
      payload: { client: 'cursor' },
    });
    assert.match(knownClient.json().folder, /\.cursor$/);
    assert.equal(opened.some((entry) => entry.kind === 'folder'), true);

    const obsidian = await client.inject({ method: 'GET', url: '/api/obsidian' });
    assert.equal(obsidian.json().enabled, false);
    assert.equal(typeof obsidian.json().installed, 'boolean');

    const openObsidian = await client.inject({
      method: 'POST',
      url: '/api/system/open',
      payload: { target: 'obsidian' },
    });
    // The base template contains .obsidian, so the call is accepted, and the
    // injected opener records it instead of launching Obsidian.
    assert.equal(openObsidian.json().error, undefined);
    assert.equal(opened.length, 2);
    assert.match(opened[1].value, /^obsidian:\/\/open\?path=/);
  } finally {
    await app.close();
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
