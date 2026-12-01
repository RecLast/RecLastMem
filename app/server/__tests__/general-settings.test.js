import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../app.js';
import { ensureMemoryRoot } from '../bootstrap.js';
import {
  ensureGeneralSettings,
  updateGeneralSettings,
  validateGeneral,
} from '../general-settings.js';
import { testClient } from './helpers.js';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
const baseDir = path.join(repoRoot, 'base');
const TOKEN = 'general-settings-token-0123456789';

function readSettings(root) {
  return JSON.parse(fs.readFileSync(path.join(root, 'system', 'settings.json'), 'utf8'));
}

function writeSettings(root, value) {
  fs.writeFileSync(
    path.join(root, 'system', 'settings.json'),
    `${JSON.stringify(value, null, 2)}\n`,
    'utf8',
  );
}

async function tempRoot() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-general-'));
  const root = path.join(parent, 'memory');
  await ensureMemoryRoot({ root, baseDir });
  return { parent, root };
}

test('validateGeneral accepts known values and rejects others', () => {
  assert.deepEqual(validateGeneral({ language: 'tr', theme: 'light' }), {
    language: 'tr',
    theme: 'light',
  });
  assert.throws(() => validateGeneral({ language: 'de' }));
  assert.throws(() => validateGeneral({ theme: 'blue' }));
});

test('ensureGeneralSettings keeps existing values', async () => {
  const { parent, root } = await tempRoot();
  try {
    writeSettings(root, { general: { language: 'tr', theme: 'light' } });
    let saved = null;

    const settings = await ensureGeneralSettings({
      memoryRoot: root,
      config: { port: 47831 },
      saveConfig: (next) => {
        saved = next;
      },
    });

    assert.equal(settings.general.language, 'tr');
    assert.equal(settings.general.theme, 'light');
    assert.equal(saved, null);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('ensureGeneralSettings upgrades the old 200-line default', async () => {
  const { parent, root } = await tempRoot();
  try {
    writeSettings(root, {
      general: { language: 'tr', theme: 'dark', alerts: 'popup' },
      distill: { autoApply: 'conflicts-only', confirmConflicts: true, maxFileLines: 200 },
      routines: {
        daily: { enabled: false, time: '03:00', tasks: ['manifest', 'health'] },
        weekly: { enabled: false, day: 'sunday', time: '04:00', tasks: ['backup'] },
      },
    });

    const settings = await ensureGeneralSettings({
      memoryRoot: root,
      config: { port: 47831 },
      saveConfig: () => {},
    });

    assert.equal(settings.distill.maxFileLines, 300);
    assert.equal(settings.distill.autoApply, 'conflicts-only');
    assert.equal(settings.routines.daily.tasks, undefined);
    assert.equal(settings.routines.daily.time, '03:00');
    assert.equal(settings.routines.weekly.day, 'sunday');
    const stored = readSettings(root);
    assert.equal(stored.distill.maxFileLines, 300);
    assert.equal(stored.routines.daily.tasks, undefined);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('ensureGeneralSettings migrates language and theme out of the machine config', async () => {
  const { parent, root } = await tempRoot();
  try {
    writeSettings(root, { general: {} });
    let saved = null;

    const settings = await ensureGeneralSettings({
      memoryRoot: root,
      config: { port: 47831, language: 'tr', theme: 'light' },
      saveConfig: (next) => {
        saved = next;
      },
    });

    assert.equal(settings.general.language, 'tr');
    assert.equal(settings.general.theme, 'light');
    assert.equal('language' in saved, false);
    assert.equal('theme' in saved, false);
    assert.equal(readSettings(root).general.language, 'tr');
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('updateGeneralSettings writes a single field and keeps the rest', async () => {
  const { parent, root } = await tempRoot();
  try {
    const before = readSettings(root);

    const updated = await updateGeneralSettings({ memoryRoot: root, patch: { theme: 'light' } });
    assert.equal(updated.general.theme, 'light');
    assert.equal(updated.general.language, before.general.language);
    assert.deepEqual(updated.distill, before.distill);

    const stored = readSettings(root);
    assert.equal(stored.general.theme, 'light');
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('PATCH /api/settings/general persists and normalises', async () => {
  const { parent, root } = await tempRoot();
  const dirs = {
    configDir: path.join(parent, 'config'),
    configFile: path.join(parent, 'config', 'config.json'),
    logsDir: path.join(parent, 'config', 'logs'),
    secretsFile: path.join(parent, 'config', 'secrets.json'),
    lockFile: path.join(parent, 'config', 'instance.lock'),
    backupsDir: path.join(parent, 'config', 'backups'),
  };
  fs.mkdirSync(dirs.configDir, { recursive: true });

  const config = { version: 1, memoryRoot: root, port: 47858, host: '127.0.0.1' };
  const settings = readSettings(root);
  const app = createApp({
    memoryRoot: root,
    config,
    settings,
    dirs,
    repoRoot,
    apiToken: TOKEN,
    credentials: null,
  });
  const client = testClient(app, { token: TOKEN, port: 47858 });

  try {
    const saved = await client.inject({
      method: 'PATCH',
      url: '/api/settings/general',
      payload: { language: 'tr' },
    });
    assert.equal(saved.statusCode, 200);
    assert.equal(saved.json().general.language, 'tr');

    const session = await client.inject({ method: 'GET', url: '/api/session' });
    assert.equal(session.json().settings.general.language, 'tr');

    const stored = readSettings(root);
    assert.equal(stored.general.language, 'tr');

    const invalid = await client.inject({
      method: 'PATCH',
      url: '/api/settings/general',
      payload: { language: 'xx' },
    });
    assert.equal(invalid.json().error, 'invalid-general-settings');
    assert.equal(readSettings(root).general.language, 'tr');
  } finally {
    await app.close();
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('PUT /api/settings rejects an invalid language', async () => {
  const { parent, root } = await tempRoot();
  const dirs = {
    configDir: path.join(parent, 'config'),
    configFile: path.join(parent, 'config', 'config.json'),
    logsDir: path.join(parent, 'config', 'logs'),
    secretsFile: path.join(parent, 'config', 'secrets.json'),
    lockFile: path.join(parent, 'config', 'instance.lock'),
    backupsDir: path.join(parent, 'config', 'backups'),
  };
  fs.mkdirSync(dirs.configDir, { recursive: true });

  const config = { version: 1, memoryRoot: root, port: 47859, host: '127.0.0.1' };
  const app = createApp({
    memoryRoot: root,
    config,
    settings: readSettings(root),
    dirs,
    repoRoot,
    apiToken: TOKEN,
    credentials: null,
  });
  const client = testClient(app, { token: TOKEN, port: 47859 });

  try {
    const response = await client.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { settings: { general: { language: 'xx', theme: 'dark' } } },
    });
    assert.equal(response.json().error, 'invalid-general-settings');
  } finally {
    await app.close();
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
