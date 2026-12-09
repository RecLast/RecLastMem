import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applyStartOnLogin } from '../startup.js';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-startup-'));
}

test('disabling removes the startup shortcut', async () => {
  const dir = tempDir();
  const shortcut = path.join(dir, 'RecLastMem.lnk');
  fs.writeFileSync(shortcut, 'old', 'utf8');
  try {
    const result = await applyStartOnLogin({
      enabled: false,
      platform: 'win32',
      shortcutPath: shortcut,
    });
    assert.equal(result.applied, true);
    assert.equal(fs.existsSync(shortcut), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('enabling writes a shortcut to the packaged launcher', async () => {
  const dir = tempDir();
  const launcher = path.join(dir, 'RecLastMem.exe');
  const shortcut = path.join(dir, 'RecLastMem.lnk');
  fs.writeFileSync(launcher, 'fake', 'utf8');
  try {
    let script = '';
    const result = await applyStartOnLogin({
      enabled: true,
      platform: 'win32',
      shortcutPath: shortcut,
      launcherPath: launcher,
      runPowerShell: async (_command, args) => {
        script = args.join(' ');
        return { stdout: '', stderr: '' };
      },
    });
    assert.equal(result.applied, true);
    assert.equal(result.enabled, true);
    assert.match(script, /RecLastMem\.exe/);
    assert.match(script, /--silent/);
    assert.match(script, /CreateShortcut/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a source run does not claim the OS setting was applied', async () => {
  const dir = tempDir();
  try {
    const result = await applyStartOnLogin({
      enabled: true,
      platform: 'win32',
      shortcutPath: path.join(dir, 'RecLastMem.lnk'),
      launcherPath: path.join(dir, 'missing.exe'),
    });
    assert.equal(result.applied, false);
    assert.equal(result.reason, 'not-packaged');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
