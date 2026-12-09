import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  ClientHookError,
  clientHookStatus,
  installClaudeHooks,
  installOpencodePlugin,
  removeClaudeHooks,
  removeOpencodePlugin,
} from '../client-hooks.js';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-hooks-'));
  const memoryRoot = path.join(root, 'memory');
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(memoryRoot, 'system'), { recursive: true });
  fs.writeFileSync(path.join(memoryRoot, 'system', 'INDEX.md'), '# Index\n', 'utf8');
  fs.mkdirSync(home, { recursive: true });
  return { root, memoryRoot, home };
}

function readSettings(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

test('claude hooks are installed once and keep unrelated hooks', async () => {
  const { root, memoryRoot, home } = setup();
  const settingsFile = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(
    settingsFile,
    JSON.stringify({
      permissions: { allow: ['Bash(ls)'] },
      hooks: {
        PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'echo done' }] }],
      },
    }),
    'utf8',
  );

  try {
    const first = await installClaudeHooks({ memoryRoot, home });
    assert.equal(first.installed, true);
    const settings = readSettings(settingsFile);
    assert.deepEqual(settings.permissions, { allow: ['Bash(ls)'] });
    assert.equal(settings.hooks.PostToolUse.length, 1);
    const session = settings.hooks.SessionStart.flatMap((group) => group.hooks);
    assert.equal(session.length, 1);
    assert.equal(session[0].command, 'node');
    assert.ok(session[0].args[0].endsWith('claude-session-start.mjs'));
    assert.ok(fs.existsSync(session[0].args[0]));
    const compact = settings.hooks.PreCompact.flatMap((group) => group.hooks);
    assert.ok(compact[0].args[0].endsWith('claude-precompact.mjs'));

    await installClaudeHooks({ memoryRoot, home });
    const again = readSettings(settingsFile);
    assert.equal(again.hooks.SessionStart.flatMap((group) => group.hooks).length, 1);
    assert.equal(again.hooks.PreCompact.flatMap((group) => group.hooks).length, 1);

    const status = await clientHookStatus({ memoryRoot, home });
    assert.equal(status.claude.installed, true);
    assert.equal(status.claude.scriptsExist, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('removing claude hooks keeps the other hooks and settings', async () => {
  const { root, memoryRoot, home } = setup();
  const settingsFile = path.join(home, '.claude', 'settings.json');

  try {
    await installClaudeHooks({ memoryRoot, home });
    const settings = readSettings(settingsFile);
    settings.hooks.Stop = [{ hooks: [{ type: 'command', command: 'echo stop' }] }];
    fs.writeFileSync(settingsFile, JSON.stringify(settings), 'utf8');

    await removeClaudeHooks({ memoryRoot, home });
    const after = readSettings(settingsFile);
    assert.equal(after.hooks.SessionStart, undefined);
    assert.equal(after.hooks.PreCompact, undefined);
    assert.equal(after.hooks.Stop.length, 1);
    assert.equal(after.hooks.Stop[0].hooks[0].command, 'echo stop');
    const status = await clientHookStatus({ memoryRoot, home });
    assert.equal(status.claude.installed, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('invalid settings JSON is refused instead of overwritten', async () => {
  const { root, memoryRoot, home } = setup();
  const settingsFile = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, '{ broken', 'utf8');

  try {
    await assert.rejects(
      () => installClaudeHooks({ memoryRoot, home }),
      (error) => error instanceof ClientHookError && error.code === 'settings-invalid',
    );
    assert.equal(fs.readFileSync(settingsFile, 'utf8'), '{ broken');
    const status = await clientHookStatus({ memoryRoot, home });
    assert.equal(status.claude.installed, false);
    assert.match(status.claude.error, /not valid JSON/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('opencode plugin hooks compaction and can be removed', async () => {
  const { root, memoryRoot, home } = setup();

  try {
    const installed = await installOpencodePlugin({ memoryRoot, home });
    const file = installed.settingsPath;
    assert.ok(fs.existsSync(file));
    const source = fs.readFileSync(file, 'utf8');
    assert.match(source, /experimental\.session\.compacting/);
    assert.match(source, /memory_log/);
    let status = await clientHookStatus({ memoryRoot, home });
    assert.equal(status.opencode.installed, true);

    await removeOpencodePlugin({ memoryRoot, home });
    status = await clientHookStatus({ memoryRoot, home });
    assert.equal(status.opencode.installed, false);
    assert.ok(!fs.existsSync(file));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
