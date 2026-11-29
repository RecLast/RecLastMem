import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../app.js';
import { ensureMemoryRoot } from '../bootstrap.js';
import { TOKEN_SECRET_NAME, ensureApiToken, tokensMatch } from '../api-token.js';
import { RelocateError, validateTarget } from '../relocate.js';
import { memoryCredentials } from './helpers.js';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
const baseDir = path.join(repoRoot, 'base');
const TOKEN = 'security-token-0123456789abcdef';
const PORT = 47855;
const HOST = `127.0.0.1:${PORT}`;

async function setup({ credentials } = {}) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-sec-'));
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

  const config = {
    version: 1,
    memoryRoot: root,
    port: PORT,
    host: '127.0.0.1',
    language: 'en',
    theme: 'dark',
  };

  const settings = JSON.parse(fs.readFileSync(path.join(root, 'system', 'settings.json'), 'utf8'));
  const app = createApp({
    memoryRoot: root,
    config,
    settings,
    dirs,
    repoRoot,
    apiToken: TOKEN,
    credentials: credentials ?? memoryCredentials(),
  });

  return {
    parent,
    root,
    dirs,
    config,
    app,
    async close() {
      await app.close();
      fs.rmSync(parent, { recursive: true, force: true });
    },
  };
}

const withToken = { host: HOST, 'x-reclastmem-token': TOKEN };

test('a foreign Host header is rejected with 421', async () => {
  const ctx = await setup();
  try {
    const read = await ctx.app.inject({
      method: 'GET',
      url: '/api/tree',
      headers: { host: 'evil.example:47855', 'x-reclastmem-token': TOKEN },
    });
    assert.equal(read.statusCode, 421);

    const mcp = await ctx.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { host: 'evil.example:47855', authorization: `Bearer ${TOKEN}` },
      payload: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    });
    assert.equal(mcp.statusCode, 421);
  } finally {
    await ctx.close();
  }
});

test('a foreign Origin header is rejected with 403', async () => {
  const ctx = await setup();
  try {
    const response = await ctx.app.inject({
      method: 'GET',
      url: '/api/tree',
      headers: { ...withToken, origin: 'https://evil.example' },
    });
    assert.equal(response.statusCode, 403);
  } finally {
    await ctx.close();
  }
});

test('the loopback origin is accepted', async () => {
  const ctx = await setup();
  try {
    const response = await ctx.app.inject({
      method: 'GET',
      url: '/api/tree',
      headers: { ...withToken, origin: `http://127.0.0.1:${PORT}` },
    });
    assert.equal(response.statusCode, 200);
  } finally {
    await ctx.close();
  }
});

test('GET routes require the token', async () => {
  const ctx = await setup();
  try {
    for (const url of ['/api/tree', '/api/settings', '/api/file?path=AGENTS.md', '/api/search?q=memory']) {
      const response = await ctx.app.inject({ method: 'GET', url, headers: { host: HOST } });
      assert.equal(response.statusCode, 401, url);
    }
  } finally {
    await ctx.close();
  }
});

test('health stays public', async () => {
  const ctx = await setup();
  try {
    const response = await ctx.app.inject({ method: 'GET', url: '/api/health', headers: { host: HOST } });
    assert.equal(response.statusCode, 200);
  } finally {
    await ctx.close();
  }
});

test('the MCP endpoint requires a bearer token', async () => {
  const ctx = await setup();
  try {
    const denied = await ctx.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { host: HOST, 'content-type': 'application/json' },
      payload: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    });
    assert.equal(denied.statusCode, 401);
    assert.match(denied.headers['www-authenticate'] ?? '', /Bearer/);

    const allowed = await ctx.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        host: HOST,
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
          clientInfo: { name: 'security-test', version: '1' },
        },
      },
    });
    assert.equal(allowed.statusCode, 200);
  } finally {
    await ctx.close();
  }
});

test('the session payload no longer contains the token', async () => {
  const ctx = await setup();
  try {
    const response = await ctx.app.inject({ method: 'GET', url: '/api/session', headers: withToken });
    const body = response.json();
    assert.equal(body.token, undefined);
    assert.equal(JSON.stringify(body).includes(TOKEN), false);
    assert.equal(body.settings !== undefined, true);
  } finally {
    await ctx.close();
  }
});

test('the dashboard HTML carries the token in a meta tag', async () => {
  const ctx = await setup();
  try {
    const response = await ctx.app.inject({ method: 'GET', url: '/', headers: { host: HOST } });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /<meta name="reclastmem-token" content="/);
    assert.match(response.body, new RegExp(TOKEN));
  } finally {
    await ctx.close();
  }
});

test('machine config cannot change the token', async () => {
  const ctx = await setup();
  try {
    const response = await ctx.app.inject({
      method: 'PUT',
      url: '/api/machine-config',
      headers: withToken,
      payload: { config: { apiToken: 'attacker-token', port: 47856 } },
    });
    assert.equal(response.statusCode, 200);

    const stored = JSON.parse(fs.readFileSync(ctx.dirs.configFile, 'utf8'));
    assert.equal(stored.apiToken, undefined);

    const stillOld = await ctx.app.inject({ method: 'GET', url: '/api/tree', headers: withToken });
    assert.equal(stillOld.statusCode, 200);
  } finally {
    await ctx.close();
  }
});

test('the reserved token secret cannot be listed, written or removed', async () => {
  const credentials = memoryCredentials({ [TOKEN_SECRET_NAME]: TOKEN });
  const ctx = await setup({ credentials });
  try {
    const listed = await ctx.app.inject({ method: 'GET', url: '/api/secrets', headers: withToken });
    assert.equal(listed.json().names.includes(TOKEN_SECRET_NAME), false);

    const written = await ctx.app.inject({
      method: 'PUT',
      url: '/api/secrets',
      headers: withToken,
      payload: { name: TOKEN_SECRET_NAME, value: 'x' },
    });
    assert.equal(written.json().error, 'reserved-name');

    const removed = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/secrets/${encodeURIComponent(TOKEN_SECRET_NAME)}`,
      headers: withToken,
    });
    assert.equal(removed.json().error, 'reserved-name');
    assert.equal(await credentials.get(TOKEN_SECRET_NAME), TOKEN);
  } finally {
    await ctx.close();
  }
});

test('tokensMatch compares safely', () => {
  assert.equal(tokensMatch(TOKEN, TOKEN), true);
  assert.equal(tokensMatch('short', TOKEN), false);
  assert.equal(tokensMatch(undefined, TOKEN), false);
  assert.equal(tokensMatch(TOKEN, ''), false);
});

test('ensureApiToken migrates a legacy plain-text token into the secret store', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-token-'));
  try {
    const credentials = memoryCredentials();
    const config = { port: 47831, host: '127.0.0.1', apiToken: 'legacy-token-0123456789' };
    let saved = null;

    const result = await ensureApiToken({
      credentials,
      config,
      saveConfig: (next) => {
        saved = next;
      },
    });

    assert.equal(result.token, 'legacy-token-0123456789');
    assert.equal(result.storage, 'secret-store');
    assert.equal(await credentials.get(TOKEN_SECRET_NAME), 'legacy-token-0123456789');
    assert.equal(saved.apiToken, undefined);

    const again = await ensureApiToken({ credentials, config: { ...saved }, saveConfig: () => {} });
    assert.equal(again.token, 'legacy-token-0123456789');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ensureApiToken creates a new token when none exists', async () => {
  const credentials = memoryCredentials();
  const result = await ensureApiToken({
    credentials,
    config: { port: 47831, host: '127.0.0.1' },
    saveConfig: () => {},
  });
  assert.equal(result.storage, 'secret-store');
  assert.match(result.token, /^[0-9a-f]{48}$/);
  assert.equal(await credentials.get(TOKEN_SECRET_NAME), result.token);
});

test('relocate target validation blocks unsafe paths', () => {
  const current = path.join(os.tmpdir(), 'memory-a');
  const configDir = path.join(os.tmpdir(), 'config');
  const base = { currentRoot: current, configDir };

  assert.throws(() => validateTarget({ ...base, raw: 'relative/path' }), RelocateError);
  assert.throws(() => validateTarget({ ...base, raw: 'C:\\' }), RelocateError);
  assert.throws(() => validateTarget({ ...base, raw: path.join(current, 'nested') }), RelocateError);
  assert.throws(() => validateTarget({ ...base, raw: path.join(configDir, 'inside') }), RelocateError);
  assert.throws(
    () => validateTarget({ ...base, raw: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'memory') }),
    RelocateError,
  );

  const ok = validateTarget({ ...base, raw: path.join(os.tmpdir(), 'memory-b') });
  assert.equal(ok, path.resolve(os.tmpdir(), 'memory-b'));
});
