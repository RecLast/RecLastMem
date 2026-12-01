import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createUpdateApplier } from '../update-apply.js';

const payload = Buffer.from('fake installer bytes');
const digest = createHash('sha256').update(payload).digest('hex');

function setup({ updateAvailable = true, installer = true, installEnabled = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-update-apply-'));
  const release = {
    enabled: true,
    current: '1.0.0',
    latest: '1.2.0',
    updateAvailable,
    installer: installer
      ? {
          name: 'RecLastMem-Setup-1.2.0.exe',
          url: 'https://github.com/RecLast/RecLastMem/releases/download/v1.2.0/RecLastMem-Setup-1.2.0.exe',
          size: payload.length,
          digest: `sha256:${digest}`,
        }
      : null,
    checksums: null,
  };
  let downloads = 0;
  const spawned = [];
  const applier = createUpdateApplier({
    configDir: dir,
    check: async () => release,
    fetchImpl: async () => {
      downloads += 1;
      return {
        ok: true,
        status: 200,
        headers: { get: () => String(payload.length) },
        arrayBuffer: async () => payload,
      };
    },
    spawnImpl: (file, args, options) => {
      spawned.push({ file, args, options });
      return { unref() {} };
    },
    installEnabled,
    platform: 'win32',
    appDir: path.join(dir, 'app'),
  });
  return {
    dir,
    applier,
    spawned,
    downloads: () => downloads,
    close() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('downloads, verifies and launches the installer', async () => {
  const ctx = setup();
  try {
    const prepared = await ctx.applier.prepare();
    assert.equal(prepared.cached, false);
    assert.equal(prepared.name, 'RecLastMem-Setup-1.2.0.exe');
    assert.equal(prepared.digest, digest);
    assert.ok(fs.existsSync(prepared.file));
    assert.equal(fs.readFileSync(`${prepared.file}.sha256`, 'utf8').trim(), digest);

    const cached = await ctx.applier.prepare();
    assert.equal(cached.cached, true);
    assert.equal(ctx.downloads(), 1, 'the cached installer must not download twice');

    const result = await ctx.applier.install();
    assert.equal(result.started, true);
    assert.equal(result.version, '1.2.0');
    assert.equal(ctx.spawned.length, 1);
    assert.equal(ctx.spawned[0].file, prepared.file);
    assert.deepEqual(ctx.spawned[0].args, [`/DIR=${path.join(ctx.dir, 'app')}`]);
    assert.equal(ctx.spawned[0].options.detached, true);
  } finally {
    ctx.close();
  }
});

test('rejects a checksum mismatch and does not launch anything', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-update-bad-'));
  try {
    const applier = createUpdateApplier({
      configDir: dir,
      check: async () => ({
        updateAvailable: true,
        latest: '1.2.0',
        installer: {
          name: 'RecLastMem-Setup-1.2.0.exe',
          url: 'https://github.com/RecLast/RecLastMem/releases/download/v1.2.0/RecLastMem-Setup-1.2.0.exe',
          size: payload.length,
          digest: `sha256:${'b'.repeat(64)}`,
        },
        checksums: null,
      }),
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: { get: () => String(payload.length) },
        arrayBuffer: async () => payload,
      }),
      spawnImpl: () => {
        throw new Error('must not spawn');
      },
      installEnabled: true,
      platform: 'win32',
    });
    await assert.rejects(
      () => applier.install(),
      (error) => error.code === 'checksum-mismatch',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reports missing installer and disabled install', async () => {
  const missing = setup({ installer: false });
  try {
    await assert.rejects(
      () => missing.applier.prepare(),
      (error) => error.code === 'no-installer',
    );
  } finally {
    missing.close();
  }

  const disabled = setup({ installEnabled: false });
  try {
    await assert.rejects(
      () => disabled.applier.install(),
      (error) => error.code === 'not-packaged',
    );
  } finally {
    disabled.close();
  }
});
