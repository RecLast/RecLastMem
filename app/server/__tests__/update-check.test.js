import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { compareVersions, createUpdateChecker } from '../update-check.js';

test('compareVersions orders semantic versions', () => {
  assert.equal(compareVersions('1.2.0', '1.1.9'), 1);
  assert.equal(compareVersions('v1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('0.9.9', '1.0.0'), -1);
  assert.equal(compareVersions('1.0.1', '1.0.0'), 1);
});

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-update-'));
  return { dir, file: path.join(dir, 'update.json') };
}

const realRelease = {
  tag_name: 'v1.2.0',
  html_url: 'https://github.com/RecLast/RecLastMem/releases/tag/v1.2.0',
  body: 'Fixes and improvements',
  published_at: '2026-11-29T00:00:00Z',
  assets: [
    {
      name: 'RecLastMem-Setup-1.2.0.exe',
      browser_download_url:
        'https://github.com/RecLast/RecLastMem/releases/download/v1.2.0/RecLastMem-Setup-1.2.0.exe',
      size: 1234,
      digest: `sha256:${'a'.repeat(64)}`,
    },
    {
      name: 'SHA256SUMS.txt',
      browser_download_url:
        'https://github.com/RecLast/RecLastMem/releases/download/v1.2.0/SHA256SUMS.txt',
      size: 97,
    },
  ],
};

test('an old cache from another version is ignored', async () => {
  const { dir, file } = tempFile();
  try {
    fs.writeFileSync(
      file,
      JSON.stringify({
        current: '1.0.0',
        latest: '1.2.0',
        updateAvailable: true,
        checkedAt: new Date().toISOString(),
      }),
      'utf8',
    );
    let calls = 0;
    const checker = createUpdateChecker({
      currentVersion: '1.1.0',
      cacheFile: file,
      fetchImpl: async () => {
        calls += 1;
        return { ok: true, status: 200, json: async () => realRelease };
      },
    });

    const result = await checker.check();
    assert.equal(calls, 1, 'a cache from another current version must be ignored');
    assert.equal(result.current, '1.1.0');
    assert.notEqual(result.cached, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('detects a newer release', async () => {
  const { dir, file } = tempFile();
  try {
    let calls = 0;
    const checker = createUpdateChecker({
      currentVersion: '1.0.0',
      cacheFile: file,
      fetchImpl: async () => {
        calls += 1;
        return { ok: true, status: 200, json: async () => realRelease };
      },
    });

    const first = await checker.check();
    assert.equal(first.updateAvailable, true);
    assert.equal(first.latest, '1.2.0');
    assert.equal(first.url, realRelease.html_url);
    assert.equal(first.installer.name, 'RecLastMem-Setup-1.2.0.exe');
    assert.equal(first.checksums.name, 'SHA256SUMS.txt');

    const second = await checker.check();
    assert.equal(second.cached, true);
    assert.equal(calls, 1, 'second check must use the cache');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the same version is not an update', async () => {
  const { dir, file } = tempFile();
  try {
    const checker = createUpdateChecker({
      currentVersion: '1.2.0',
      cacheFile: file,
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => realRelease }),
    });
    const result = await checker.check();
    assert.equal(result.updateAvailable, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('no releases yet is not an error', async () => {
  const { dir, file } = tempFile();
  try {
    const checker = createUpdateChecker({
      currentVersion: '1.0.0',
      cacheFile: file,
      fetchImpl: async () => ({ ok: false, status: 404 }),
    });
    const result = await checker.check();
    assert.equal(result.updateAvailable, false);
    assert.equal(result.reason, 'no-releases');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('network failures are reported without throwing', async () => {
  const { dir, file } = tempFile();
  try {
    const checker = createUpdateChecker({
      currentVersion: '1.0.0',
      cacheFile: file,
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });
    const result = await checker.check();
    assert.equal(result.updateAvailable, false);
    assert.match(result.error, /offline/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('force bypasses the cache', async () => {
  const { dir, file } = tempFile();
  try {
    let calls = 0;
    const checker = createUpdateChecker({
      currentVersion: '1.0.0',
      cacheFile: file,
      fetchImpl: async () => {
        calls += 1;
        return { ok: true, status: 200, json: async () => realRelease };
      },
    });
    await checker.check();
    await checker.check({ force: true });
    assert.equal(calls, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
