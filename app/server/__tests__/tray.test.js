import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTray } from '../tray.js';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-tray-'));
}

function fakeSpawn(record) {
  return (command, args, options) => {
    record.push({ command, args, options });
    return {
      on() {},
      kill() {},
    };
  };
}

test('starts the branded tray executable with the service details', async () => {
  const dir = tempDir();
  const exe = path.join(dir, 'RecLastMem.Tray.exe');
  fs.writeFileSync(exe, 'fake', 'utf8');
  const record = [];

  try {
    const tray = createTray({
      port: 47901,
      memoryRoot: 'C:\\memory',
      servicePid: 4321,
      token: 'secret-token',
      trayExePath: exe,
      spawnImpl: fakeSpawn(record),
      platform: 'win32',
    });

    assert.equal(tray.mode, 'exe');
    assert.equal(record.length, 1);
    assert.equal(record[0].command, exe);
    assert.deepEqual(record[0].args, [
      '--port',
      '47901',
      '--service-pid',
      '4321',
      '--memory-root',
      'C:\\memory',
    ]);
    assert.equal(record[0].options.env.RECLASTMEM_TRAY_TOKEN, 'secret-token');
    assert.equal(record[0].options.windowsHide, true);
    await tray.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('falls back to the PowerShell script when the helper is missing', async () => {
  const dir = tempDir();
  const script = path.join(dir, 'tray.ps1');
  fs.writeFileSync(script, '# fake', 'utf8');
  const record = [];
  const warnings = [];

  try {
    const tray = createTray({
      port: 47902,
      memoryRoot: 'C:\\memory',
      servicePid: 99,
      token: 'secret-token',
      trayExePath: path.join(dir, 'missing.exe'),
      scriptPath: script,
      spawnImpl: fakeSpawn(record),
      platform: 'win32',
      logger: { warn: (message) => warnings.push(message), info() {} },
    });

    assert.equal(tray.mode, 'powershell');
    assert.equal(record[0].command, 'powershell.exe');
    assert.ok(record[0].args.includes(script));
    assert.ok(record[0].args.includes('47902'));
    assert.ok(warnings.some((message) => message.includes('fallback')));
    await tray.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('returns null when no tray helper exists', () => {
  const dir = tempDir();
  try {
    const tray = createTray({
      port: 47903,
      trayExePath: path.join(dir, 'missing.exe'),
      scriptPath: path.join(dir, 'missing.ps1'),
      platform: 'win32',
      logger: { warn() {}, info() {} },
    });
    assert.equal(tray, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('does nothing on other platforms', () => {
  const tray = createTray({ port: 47904, platform: 'darwin' });
  assert.equal(tray, null);
});
