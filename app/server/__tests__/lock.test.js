import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  InstanceLockedError,
  acquireInstanceLock,
  isPortFree,
  isProcessAlive,
} from '../lock.js';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-lock-'));
}

test('a second instance cannot take the lock', () => {
  const dir = tempDir();
  try {
    const lockFile = path.join(dir, 'instance.lock');
    const first = acquireInstanceLock(lockFile);
    assert.throws(() => acquireInstanceLock(lockFile), InstanceLockedError);
    first.release();
    assert.equal(fs.existsSync(lockFile), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a stale lock is replaced', () => {
  const dir = tempDir();
  try {
    const lockFile = path.join(dir, 'instance.lock');
    fs.writeFileSync(lockFile, '999999', 'utf8');
    const lock = acquireInstanceLock(lockFile);
    assert.equal(fs.readFileSync(lockFile, 'utf8'), String(process.pid));
    lock.release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('isProcessAlive recognises the current process', () => {
  assert.equal(isProcessAlive(process.pid), true);
  assert.equal(isProcessAlive(999999), false);
  assert.equal(isProcessAlive(Number.NaN), false);
});

test('isPortFree reports an occupied port', async () => {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  assert.equal(await isPortFree(port), false);

  await new Promise((resolve) => server.close(resolve));
  assert.equal(await isPortFree(port), true);
});
