import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { GitError, createGit } from '../git.js';

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function initRepo(dir) {
  git(dir, ['init', '-b', 'main']);
  git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-m', 'init']);
}

const quietSettings = { git: { requirePrivateRemote: false } };

test('status lists changes and commit clears them', async () => {
  const dir = tempDir('reclastmem-git-');
  try {
    initRepo(dir);
    fs.writeFileSync(path.join(dir, 'file.md'), '# one\n');

    const repo = createGit({ memoryRoot: dir, settings: quietSettings });
    const before = await repo.status();
    assert.equal(before.isRepo, true);
    assert.equal(before.changes.length, 1);
    assert.equal(before.clean, false);

    const result = await repo.commit({ message: 'chore(memory): test' });
    assert.equal(result.committed, true);

    const after = await repo.status();
    assert.equal(after.clean, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('commit refuses secret-like content', async () => {
  const dir = tempDir('reclastmem-git-');
  try {
    initRepo(dir);
    fs.writeFileSync(path.join(dir, 'leak.md'), `token: ghp_${'A'.repeat(36)}\n`);

    const repo = createGit({ memoryRoot: dir, settings: quietSettings });
    await assert.rejects(() => repo.commit({}), GitError);
    assert.match(git(dir, ['status', '--porcelain']), /leak\.md/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('push sends commits to a bare remote and reports up-to-date afterwards', async () => {
  const root = tempDir('reclastmem-git-');
  try {
    const remote = path.join(root, 'remote.git');
    const work = path.join(root, 'work');
    fs.mkdirSync(work);
    git(root, ['init', '--bare', remote]);
    git(remote, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    initRepo(work);
    git(work, ['remote', 'add', 'origin', remote]);
    git(work, ['push', 'origin', 'main']);

    fs.writeFileSync(path.join(work, 'file.md'), '# two\n');
    const repo = createGit({ memoryRoot: work, settings: quietSettings });
    await repo.commit({ message: 'chore(memory): two' });

    const pushed = await repo.push();
    assert.equal(pushed.pushed, true);
    assert.match(git(remote, ['log', '--oneline', 'main']), /two/);

    const again = await repo.push();
    assert.equal(again.pushed, false);
    assert.equal(again.reason, 'up-to-date');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('push refuses when the remote has commits we do not have', async () => {
  const root = tempDir('reclastmem-git-');
  try {
    const remote = path.join(root, 'remote.git');
    const work = path.join(root, 'work');
    const other = path.join(root, 'other');
    fs.mkdirSync(work);
    git(root, ['init', '--bare', remote]);
    git(remote, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    initRepo(work);
    git(work, ['remote', 'add', 'origin', remote]);
    git(work, ['push', 'origin', 'main']);

    git(root, ['clone', remote, other]);
    git(other, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-m', 'remote work']);
    git(other, ['push', 'origin', 'main']);

    fs.writeFileSync(path.join(work, 'local.md'), '# local\n');
    const repo = createGit({ memoryRoot: work, settings: quietSettings });
    await repo.commit({ message: 'chore(memory): local' });

    await assert.rejects(() => repo.push(), (error) => error.code === 'diverged');
    assert.equal(git(remote, ['log', '--oneline', 'main']).includes('local'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('push without a remote fails clearly', async () => {
  const dir = tempDir('reclastmem-git-');
  try {
    initRepo(dir);
    const repo = createGit({ memoryRoot: dir, settings: quietSettings });
    await assert.rejects(() => repo.push(), (error) => error.code === 'no-remote');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('remoteSummary reports divergence for reset warnings', async () => {
  const root = tempDir('reclastmem-git-');
  try {
    const remote = path.join(root, 'remote.git');
    const work = path.join(root, 'work');
    fs.mkdirSync(work);
    git(root, ['init', '--bare', remote]);
    git(remote, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    initRepo(work);
    git(work, ['remote', 'add', 'origin', remote]);
    git(work, ['push', 'origin', 'main']);

    const repo = createGit({ memoryRoot: work, settings: quietSettings });
    const summary = await repo.remoteSummary();
    assert.equal(summary.hasRemote, true);
    assert.equal(summary.differs, false);

    fs.writeFileSync(path.join(work, 'x.md'), '# x\n');
    await repo.commit({ message: 'chore(memory): x' });
    const after = await repo.remoteSummary();
    assert.equal(after.differs, true);
    assert.equal(after.ahead, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
