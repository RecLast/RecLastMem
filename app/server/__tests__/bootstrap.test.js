import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ensureMemoryRoot, isGitAvailable } from '../bootstrap.js';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
const baseDir = path.join(repoRoot, 'base');

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

test('first run creates the memory root from base', async () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-boot-'));
  const root = path.join(parent, 'memory');
  try {
    const result = await ensureMemoryRoot({ root, baseDir });

    assert.equal(result.created, true);
    assert.equal(fs.existsSync(path.join(root, 'AGENTS.md')), true);
    assert.equal(fs.existsSync(path.join(root, 'system', 'INDEX.md')), true);
    assert.equal(fs.existsSync(path.join(root, 'system', 'settings.json')), true);
    assert.equal(fs.existsSync(path.join(root, 'manifest.json')), true);
    assert.equal(fs.existsSync(path.join(root, 'inbox', 'processing')), true);
    assert.equal(fs.existsSync(path.join(root, 'proposals')), true);
    assert.equal(result.manifest.counts.files > 0, true);

    if (isGitAvailable()) {
      assert.equal(fs.existsSync(path.join(root, '.git')), true);
      assert.equal(result.gitInitialized, true);
      assert.equal(git(root, ['status', '--porcelain']), '');
      assert.equal(git(root, ['log', '--oneline']).split('\n').length, 1);
    }
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('second run is idempotent', async () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-boot-'));
  const root = path.join(parent, 'memory');
  try {
    await ensureMemoryRoot({ root, baseDir });
    const second = await ensureMemoryRoot({ root, baseDir });

    assert.equal(second.created, false);
    assert.equal(second.gitInitialized, false);

    if (isGitAvailable()) {
      assert.equal(git(root, ['status', '--porcelain']), '');
    }
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('daily notes are never tracked by git', async () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-boot-'));
  const root = path.join(parent, 'memory');
  try {
    await ensureMemoryRoot({ root, baseDir });

    if (!isGitAvailable()) {
      return;
    }

    fs.writeFileSync(path.join(root, 'inbox', '2026-01-01.md'), '- private note\n', 'utf8');
    assert.equal(git(root, ['status', '--porcelain']), '');
    assert.equal(git(root, ['check-ignore', 'inbox/2026-01-01.md']), 'inbox/2026-01-01.md');
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('missing base directory is rejected', async () => {
  await assert.rejects(
    () => ensureMemoryRoot({ root: path.join(os.tmpdir(), 'x'), baseDir: path.join(os.tmpdir(), 'nope') }),
    /base template not found/,
  );
});
