import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createGit } from '../git.js';

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

test('reports no connection when the memory root is not a repository', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-git-status-'));
  try {
    const repo = createGit({ memoryRoot: root, settings: { git: { requirePrivateRemote: false } } });
    const status = await repo.remoteStatus();
    assert.deepEqual(status, {
      connected: false,
      dirtyCount: 0,
      branch: null,
      ahead: 0,
      behind: 0,
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('reports a connected remote and the number of local changes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-git-status-'));
  try {
    const remote = path.join(root, 'remote.git');
    const work = path.join(root, 'work');
    fs.mkdirSync(work);

    git(root, ['init', '--bare', remote]);
    git(remote, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    git(work, ['init', '-b', 'main']);
    git(work, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-m', 'init']);
    git(work, ['remote', 'add', 'origin', remote]);

    const repo = createGit({ memoryRoot: work, settings: { git: { requirePrivateRemote: false } } });
    const clean = await repo.remoteStatus();
    assert.equal(clean.connected, true);
    assert.equal(clean.branch, 'main');
    assert.equal(clean.dirtyCount, 0);

    fs.writeFileSync(path.join(work, 'note.md'), '# note\n');
    const dirty = await repo.remoteStatus();
    assert.equal(dirty.dirtyCount, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
