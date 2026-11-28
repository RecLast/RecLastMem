import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { atomicWrite } from '../atomic.js';
import { FileStore } from '../write-queue.js';

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-atomic-'));
}

test('atomicWrite creates the file and leaves no temp files', async () => {
  const root = tempRoot();
  try {
    const target = path.join(root, 'nested', 'file.md');
    await atomicWrite(target, 'hello');
    assert.equal(await fsp.readFile(target, 'utf8'), 'hello');
    const leftovers = (await fsp.readdir(path.dirname(target))).filter((name) => name.endsWith('.tmp'));
    assert.deepEqual(leftovers, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('50 concurrent appends keep every line', async () => {
  const root = tempRoot();
  try {
    const store = new FileStore(root);
    const writes = Array.from({ length: 50 }, (_, index) =>
      store.append('inbox/today.md', `line ${index}\n`),
    );
    await Promise.all(writes);

    const content = await fsp.readFile(path.join(root, 'inbox', 'today.md'), 'utf8');
    const lines = content.trimEnd().split('\n');
    assert.equal(lines.length, 50);
    assert.equal(new Set(lines).size, 50);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('append does not add a missing newline boundary twice', async () => {
  const root = tempRoot();
  try {
    const store = new FileStore(root);
    await store.write('x.md', 'first');
    await store.append('x.md', 'second');
    assert.equal(await store.read('x.md'), 'first\nsecond');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('appendBlock separates blocks with one blank line', async () => {
  const root = tempRoot();
  try {
    const store = new FileStore(root);
    await store.write('x.md', '# Title\n');
    await store.appendBlock('x.md', '### 10:00 | cursor | demo\n- note\n');
    const content = await store.read('x.md');
    assert.equal(content, '# Title\n\n### 10:00 | cursor | demo\n- note\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('FileStore refuses to write outside the root', async () => {
  const root = tempRoot();
  try {
    const store = new FileStore(root);
    await assert.rejects(() => store.write('../escape.md', 'x'), /escapes|not allowed/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
