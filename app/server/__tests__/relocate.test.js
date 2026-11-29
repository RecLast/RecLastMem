import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../app.js';
import { ensureMemoryRoot } from '../bootstrap.js';
import { testClient } from './helpers.js';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
const baseDir = path.join(repoRoot, 'base');
const TOKEN = 'relocate-token-0123456789';

async function setup() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-relocate-'));
  const root = path.join(parent, 'memory');
  await ensureMemoryRoot({ root, baseDir });

  fs.mkdirSync(path.join(parent, 'config'), { recursive: true });
  const dirs = {
    configDir: path.join(parent, 'config'),
    configFile: path.join(parent, 'config.json'),
    logsDir: path.join(parent, 'logs'),
    secretsFile: path.join(parent, 'secrets.json'),
    lockFile: path.join(parent, 'instance.lock'),
    backupsDir: path.join(parent, 'backups'),
  };

  const config = {
    version: 1,
    memoryRoot: root,
    port: 47831,
    host: '127.0.0.1',
    language: 'en',
    theme: 'dark',
    apiToken: TOKEN,
  };
  fs.writeFileSync(dirs.configFile, JSON.stringify(config), 'utf8');

  const settings = JSON.parse(fs.readFileSync(path.join(root, 'system', 'settings.json'), 'utf8'));
  const app = createApp({ memoryRoot: root, config, settings, dirs, repoRoot, apiToken: TOKEN });

  return {
    parent,
    root,
    dirs,
    app,
    client: testClient(app, { token: TOKEN, port: config.port }),
    async close() {
      await app.close();
      fs.rmSync(parent, { recursive: true, force: true });
    },
  };
}

test('move copies the memory and updates the config', async () => {
  const ctx = await setup();
  try {
    const target = path.join(ctx.parent, 'new-memory');
    const response = await ctx.client.inject({
      method: 'POST',
      url: '/api/memory/relocate',
      payload: { target, mode: 'move' },
    });

    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.equal(body.moved, true);
    assert.equal(body.restartRequired, true);

    assert.equal(fs.existsSync(path.join(target, 'AGENTS.md')), true);
    assert.equal(fs.existsSync(path.join(target, '.git')), true);
    assert.equal(fs.existsSync(path.join(ctx.root, 'AGENTS.md')), false);

    const stored = JSON.parse(fs.readFileSync(ctx.dirs.configFile, 'utf8'));
    assert.equal(stored.memoryRoot, target);
  } finally {
    await ctx.close();
  }
});

test('a non-empty target is refused', async () => {
  const ctx = await setup();
  try {
    const target = path.join(ctx.parent, 'occupied');
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, 'keep.txt'), 'x');

    const response = await ctx.client.inject({
      method: 'POST',
      url: '/api/memory/relocate',
      payload: { target, mode: 'move' },
    });

    assert.equal(response.json().error, 'target-not-empty');
    assert.equal(fs.existsSync(path.join(ctx.root, 'AGENTS.md')), true);
  } finally {
    await ctx.close();
  }
});

test('adopt accepts an existing memory folder without copying', async () => {
  const ctx = await setup();
  try {
    const target = path.join(ctx.parent, 'other-memory');
    fs.mkdirSync(path.join(target, 'system'), { recursive: true });
    fs.writeFileSync(path.join(target, 'AGENTS.md'), '# guide\n');

    const response = await ctx.client.inject({
      method: 'POST',
      url: '/api/memory/relocate',
      payload: { target, mode: 'adopt' },
    });

    assert.equal(response.json().adopted, true);
    assert.equal(JSON.parse(fs.readFileSync(ctx.dirs.configFile, 'utf8')).memoryRoot, target);
  } finally {
    await ctx.close();
  }
});

test('adopt rejects a folder without AGENTS.md', async () => {
  const ctx = await setup();
  try {
    const target = path.join(ctx.parent, 'empty');
    fs.mkdirSync(target);

    const response = await ctx.client.inject({
      method: 'POST',
      url: '/api/memory/relocate',
      payload: { target, mode: 'adopt' },
    });

    assert.equal(response.json().error, 'not-a-memory-folder');
  } finally {
    await ctx.close();
  }
});

test('relocating inside the current memory is refused', async () => {
  const ctx = await setup();
  try {
    const response = await ctx.client.inject({
      method: 'POST',
      url: '/api/memory/relocate',
      payload: { target: path.join(ctx.root, 'nested'), mode: 'move' },
    });
    assert.equal(response.statusCode, 400);
  } finally {
    await ctx.close();
  }
});
