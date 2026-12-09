import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../app.js';
import { testClient } from './helpers.js';
import { ensureMemoryRoot } from '../bootstrap.js';
import { writeManifest } from '../manifest.js';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
const baseDir = path.join(repoRoot, 'base');
const TOKEN = 'test-token-0123456789';

function frontmatter(type, owner) {
  return `---
type: ${type}
scope: project
owner: ${owner}
status: active
updated: 2026-01-01
depends_on: []
tags: []
---
`;
}

async function setup() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-api-'));
  const root = path.join(parent, 'memory');
  await ensureMemoryRoot({ root, baseDir });

  fs.mkdirSync(path.join(root, 'projects', 'demo'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'projects', 'demo', 'index.md'),
    `${frontmatter('index', 'demo')}\n# Demo\n\n## Goal\nShip it.\n`,
  );
  fs.writeFileSync(
    path.join(root, 'projects', 'demo', 'decisions.md'),
    `${frontmatter('decisions', 'demo')}\n# Decisions\n\n## Auth\n- Use sessions.\n`,
  );
  await writeManifest(root);

  const dirs = {
    configDir: parent,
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
  const settings = JSON.parse(fs.readFileSync(path.join(root, 'system', 'settings.json'), 'utf8'));

  const app = createApp({
    memoryRoot: root,
    config,
    settings,
    version: '0.1.0',
    dirs,
    repoRoot,
    apiToken: TOKEN,
    credentials: {
      async list() {
        return ['github.token'];
      },
      async set() {
        return undefined;
      },
      async remove() {
        return true;
      },
      async get() {
        return null;
      },
    },
  });

  return {
    root,
    app,
    dirs,
    client: testClient(app, { token: TOKEN, port: config.port }),
    async close() {
      await app.close();
      fs.rmSync(parent, { recursive: true, force: true });
    },
  };
}

test('GET /api/tree lists the memory tree with the token', async () => {
  const ctx = await setup();
  try {
    const response = await ctx.client.inject({ method: 'GET', url: '/api/tree' });
    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.ok(body.entries.some((entry) => entry.name === 'system' && entry.type === 'dir'));
    assert.ok(body.entries.some((entry) => entry.name === 'AGENTS.md'));
  } finally {
    await ctx.close();
  }
});

test('mutating requests require the token', async () => {
  const ctx = await setup();
  try {
    const response = await ctx.client.injectRaw({
      method: 'PUT',
      url: '/api/file',
      payload: { path: 'system/INDEX.md', content: '# x\n' },
    });
    assert.equal(response.statusCode, 401);
  } finally {
    await ctx.close();
  }
});

test('saving a file updates mtime and rejects a stale write', async () => {
  const ctx = await setup();
  try {
    const read = await ctx.client.inject({
      method: 'GET',
      url: '/api/file?path=projects/demo/decisions.md',
    });
    const { mtimeMs } = read.json();

    const saved = await ctx.client.inject({
      method: 'PUT',
      url: '/api/file',

      payload: { path: 'projects/demo/decisions.md', content: '# Changed\n', mtimeMs },
    });
    assert.equal(saved.statusCode, 200);
    assert.equal(saved.json().saved, true);

    const stale = await ctx.client.inject({
      method: 'PUT',
      url: '/api/file',

      payload: { path: 'projects/demo/decisions.md', content: '# Again\n', mtimeMs },
    });
    assert.equal(stale.statusCode, 200);
    assert.equal(stale.json().conflict, true);
  } finally {
    await ctx.close();
  }
});

test('distill start and apply work over HTTP', async () => {
  const ctx = await setup();
  try {
    fs.writeFileSync(
      path.join(ctx.root, 'inbox', '2026-11-27.md'),
      '### 10:00 | cursor | demo\n- Auth: keep sessions.\n',
    );

    const start = await ctx.client.inject({
      method: 'POST',
      url: '/api/distill/start',

      payload: {},
    });
    assert.equal(start.statusCode, 200);
    const { batches, prompt } = start.json();
    assert.equal(batches.length, 1);
    assert.match(prompt, /memory_propose/);

    const batch = batches[0].batch;
    fs.writeFileSync(
      path.join(ctx.root, 'proposals', `${batch}.json`),
      JSON.stringify({
        batch,
        status: 'pending',
        changes: [
          {
            action: 'append',
            target: 'projects/demo/decisions.md',
            anchor: '## Auth',
            content: '- Sessions expire after 7 days.',
          },
        ],
      }),
    );

    const applied = await ctx.client.inject({
      method: 'POST',
      url: `/api/distill/${batch}/apply`,

      payload: { decisions: {} },
    });
    assert.equal(applied.statusCode, 200);
    assert.equal(applied.json().complete, true);

    const file = fs.readFileSync(path.join(ctx.root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(file, /expire after 7 days/);
  } finally {
    await ctx.close();
  }
});

test('settings can be read and written', async () => {
  const ctx = await setup();
  try {
    const read = await ctx.client.inject({ method: 'GET', url: '/api/settings' });
    const settings = read.json().settings;
    settings.general.theme = 'light';

    const saved = await ctx.client.inject({
      method: 'PUT',
      url: '/api/settings',

      payload: { settings },
    });
    assert.equal(saved.statusCode, 200);

    const stored = JSON.parse(
      fs.readFileSync(path.join(ctx.root, 'system', 'settings.json'), 'utf8'),
    );
    assert.equal(stored.general.theme, 'light');
  } finally {
    await ctx.close();
  }
});

test('reset requires the confirmation phrase', async () => {
  const ctx = await setup();
  try {
    const denied = await ctx.client.inject({
      method: 'POST',
      url: '/api/reset/system',

      payload: { confirm: 'reset' },
    });
    assert.equal(denied.statusCode, 200);
    assert.equal(denied.json().error, 'confirmation-required');

    fs.writeFileSync(path.join(ctx.root, 'AGENTS.md'), '# Old agent guide\n', 'utf8');
    fs.writeFileSync(path.join(ctx.root, 'CLAUDE.md'), '# Old Claude guide\n', 'utf8');

    const accepted = await ctx.client.inject({
      method: 'POST',
      url: '/api/reset/system',

      payload: { confirm: 'RESET' },
    });
    assert.equal(accepted.statusCode, 200);
    assert.equal(accepted.json().reset, 'system');
    assert.ok(fs.existsSync(path.join(ctx.dirs.backupsDir)));
    assert.match(
      fs.readFileSync(path.join(ctx.root, 'AGENTS.md'), 'utf8'),
      /Board cards, routines and quick notes/,
    );
    assert.match(
      fs.readFileSync(path.join(ctx.root, 'CLAUDE.md'), 'utf8'),
      /Board cards, routines and quick notes/,
    );
  } finally {
    await ctx.close();
  }
});

test('full reset empties every working list and restores the base', async () => {
  const ctx = await setup();
  try {
    await ctx.client.inject({
      method: 'PATCH',
      url: '/api/settings/general',

      payload: { language: 'tr', theme: 'light' },
    });
    await ctx.client.inject({
      method: 'PUT',
      url: '/api/machine-config',

      payload: { config: { projectPaths: { demo: 'D:\\demo' } } },
    });
    await ctx.client.inject({
      method: 'POST',
      url: '/api/board/cards',

      payload: { title: 'Clean me' },
    });
    await ctx.client.inject({
      method: 'POST',
      url: '/api/board/routines',

      payload: { title: 'Clean routine', schedule: { type: 'daily', time: '09:00' } },
    });
    await ctx.client.inject({
      method: 'POST',
      url: '/api/quick',

      payload: { text: 'Clean note' },
    });
    fs.mkdirSync(path.join(ctx.root, 'data', 'demo'), { recursive: true });
    fs.writeFileSync(path.join(ctx.root, 'data', 'demo', 'data.json'), '[]');

    const reset = await ctx.client.inject({
      method: 'POST',
      url: '/api/reset/full',

      payload: { confirm: 'RESET ALL' },
    });
    assert.equal(reset.statusCode, 200);
    assert.equal(reset.json().reset, 'full');

    const board = await ctx.client.inject({ method: 'GET', url: '/api/board' });
    assert.equal(board.json().cards.length, 0);
    const routines = await ctx.client.inject({ method: 'GET', url: '/api/board/routines' });
    assert.equal(routines.json().routines.length, 0);
    const quick = await ctx.client.inject({ method: 'GET', url: '/api/quick' });
    assert.equal(quick.json().notes.length, 0);
    const machine = await ctx.client.inject({ method: 'GET', url: '/api/machine-config' });
    assert.deepEqual(machine.json().config.projectPaths ?? {}, {});

    assert.equal(fs.existsSync(path.join(ctx.root, 'tasks')), false);
    assert.equal(fs.existsSync(path.join(ctx.root, 'data', 'demo')), false);
    assert.ok(fs.existsSync(path.join(ctx.root, 'departments', 'software', '_base.md')));
    const settings = JSON.parse(
      fs.readFileSync(path.join(ctx.root, 'system', 'settings.json'), 'utf8'),
    );
    // Device preferences stay; working settings return to the shipped defaults.
    assert.equal(settings.general.language, 'tr');
    assert.equal(settings.general.theme, 'light');
    assert.equal(settings.routines?.daily?.enabled ?? false, false);
    assert.ok(fs.existsSync(path.join(ctx.dirs.backupsDir)));
  } finally {
    await ctx.close();
  }
});

test('health checkup returns the report', async () => {
  const ctx = await setup();
  try {
    const response = await ctx.client.inject({
      method: 'POST',
      url: '/api/health/checkup',

      payload: {},
    });
    assert.equal(response.statusCode, 200);
    assert.equal(typeof response.json().summary.files, 'number');
  } finally {
    await ctx.close();
  }
});

test('an import proposal is readable without a frozen inbox batch', async () => {
  const ctx = await setup();
  try {
    const batch = '2026-12-08-900';
    fs.mkdirSync(path.join(ctx.root, 'proposals'), { recursive: true });
    fs.writeFileSync(
      path.join(ctx.root, 'proposals', `${batch}.json`),
      JSON.stringify({
        batch,
        createdAt: new Date().toISOString(),
        status: 'pending',
        changes: [
          {
            action: 'create',
            target: 'projects/demo/imported.md',
            anchor: null,
            content: '# Imported\n',
            reason: 'imported file',
            sources: ['_import/batch/a.md'],
            conflict: null,
          },
          {
            action: 'append',
            target: 'projects/demo/index.md',
            anchor: '## Goal',
            content: '- Imported note.',
            reason: 'append note',
            sources: ['_import/batch/a.md'],
            conflict: null,
          },
        ],
      }),
    );

    const response = await ctx.client.inject({
      method: 'GET',
      url: `/api/distill/${batch}`,
    });
    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.equal(body.proposal.changes.length, 2);
    assert.equal(body.file, null);
    assert.equal(body.contexts[1].exists, true);
    assert.match(body.contexts[1].section, /## Goal/);
  } finally {
    await ctx.close();
  }
});

test('graphify status reports detection and projects', async () => {
  const ctx = await setup();
  try {
    const response = await ctx.client.inject({ method: 'GET', url: '/api/graphify/status' });
    assert.equal(response.statusCode, 200);
    assert.equal(Array.isArray(response.json().projects), true);
    assert.equal(typeof response.json().detection.available, 'boolean');
  } finally {
    await ctx.close();
  }
});
