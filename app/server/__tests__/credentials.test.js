import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CredentialError, createCredentialStore } from '../credentials.js';

const windowsOnly = process.platform === 'win32' ? false : 'requires Windows DPAPI';

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-cred-'));
  return { dir, file: path.join(dir, 'secrets.json') };
}

test('stores and reads a secret', { skip: windowsOnly }, async () => {
  const { dir, file } = tempFile();
  try {
    const store = createCredentialStore({ file });
    await store.set('github.token', 'plain-value-123');
    assert.equal(await store.get('github.token'), 'plain-value-123');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the stored file never contains the plaintext', { skip: windowsOnly }, async () => {
  const { dir, file } = tempFile();
  try {
    const store = createCredentialStore({ file });
    await store.set('api.key', 'super-secret-value');
    const raw = fs.readFileSync(file, 'utf8');
    assert.equal(raw.includes('super-secret-value'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lists and removes secrets', { skip: windowsOnly }, async () => {
  const { dir, file } = tempFile();
  try {
    const store = createCredentialStore({ file });
    await store.set('a.one', 'x');
    await store.set('b.two', 'y');
    assert.deepEqual(await store.list(), ['a.one', 'b.two']);
    assert.equal(await store.remove('a.one'), true);
    assert.equal(await store.remove('a.one'), false);
    assert.deepEqual(await store.list(), ['b.two']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects an invalid secret name', { skip: windowsOnly }, async () => {
  const { dir, file } = tempFile();
  try {
    const store = createCredentialStore({ file });
    await assert.rejects(() => store.set('../evil', 'x'), CredentialError);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
