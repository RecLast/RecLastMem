import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createGit } from '../git.js';

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

test('push uses the remote URL from settings when origin is missing', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-remote-'));
  try {
    const remote = path.join(root, 'remote.git');
    const work = path.join(root, 'work');
    fs.mkdirSync(work);

    git(root, ['init', '--bare', remote]);
    git(remote, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    git(work, ['init', '-b', 'main']);
    git(work, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-m', 'init']);
    fs.writeFileSync(path.join(work, 'note.md'), '# note\n');

    const repo = createGit({
      memoryRoot: work,
      settings: { git: { requirePrivateRemote: false, remoteUrl: remote } },
    });

    await repo.commit({ message: 'chore(memory): note' });
    const pushed = await repo.push();
    assert.equal(pushed.pushed, true);
    assert.equal(git(work, ['remote', 'get-url', 'origin']), remote);
    assert.match(git(remote, ['log', '--oneline', 'main']), /note/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an existing origin is updated to the configured URL', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-remote-'));
  try {
    const first = path.join(root, 'first.git');
    const second = path.join(root, 'second.git');
    const work = path.join(root, 'work');
    fs.mkdirSync(work);

    for (const remote of [first, second]) {
      git(root, ['init', '--bare', remote]);
      git(remote, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    }
    git(work, ['init', '-b', 'main']);
    git(work, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-m', 'init']);
    git(work, ['remote', 'add', 'origin', first]);

    const repo = createGit({
      memoryRoot: work,
      settings: { git: { requirePrivateRemote: false, remoteUrl: second } },
    });

    const summary = await repo.remoteSummary();
    assert.equal(summary.hasRemote, true);
    assert.equal(git(work, ['remote', 'get-url', 'origin']), second);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
