import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  ConfigError,
  expandEnv,
  ensureMachineConfig,
  loadMachineConfig,
  loadMemorySettings,
  resolveDirs,
  resolveMemoryRoot,
  validateMachineConfig,
} from '../config.js';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-config-'));
}

const validConfig = {
  port: 47831,
  host: '127.0.0.1',
  memoryRoot: path.join(os.tmpdir(), 'memory'),
  language: 'en',
  theme: 'dark',
};

test('expandEnv replaces Windows style variables', () => {
  assert.equal(expandEnv('%FOO%/bar', { FOO: 'C:\\x' }), 'C:\\x/bar');
});

test('validateMachineConfig accepts a valid config', () => {
  assert.equal(validateMachineConfig(validConfig).ok, true);
});

test('validateMachineConfig rejects a public host', () => {
  const result = validateMachineConfig({ ...validConfig, host: '0.0.0.0' });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /127\.0\.0\.1/);
});

test('validateMachineConfig rejects a bad port', () => {
  assert.equal(validateMachineConfig({ ...validConfig, port: 80 }).ok, false);
  assert.equal(validateMachineConfig({ ...validConfig, port: 'abc' }).ok, false);
});

test('ensureMachineConfig creates config.json from the example', () => {
  const configDir = tempDir();
  try {
    const dirs = resolveDirs({ APPDATA: configDir });
    const result = ensureMachineConfig({ repoRoot, dirs });
    assert.equal(result.created, true);
    assert.equal(fs.existsSync(dirs.configFile), true);

    const second = ensureMachineConfig({ repoRoot, dirs });
    assert.equal(second.created, false);
  } finally {
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test('loadMachineConfig expands the memory root', () => {
  const configDir = tempDir();
  try {
    const dirs = resolveDirs({ APPDATA: configDir });
    ensureMachineConfig({ repoRoot, dirs });

    const raw = JSON.parse(fs.readFileSync(dirs.configFile, 'utf8'));
    raw.memoryRoot = '%TESTPROFILE%\\.reclastmem';
    fs.writeFileSync(dirs.configFile, JSON.stringify(raw), 'utf8');

    process.env.TESTPROFILE = 'C:\\Users\\tester';
    const { config } = loadMachineConfig({ repoRoot, dirs });
    assert.equal(config.memoryRoot, path.resolve('C:\\Users\\tester\\.reclastmem'));
  } finally {
    delete process.env.TESTPROFILE;
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test('loadMachineConfig rejects an invalid config', () => {
  const configDir = tempDir();
  try {
    const dirs = resolveDirs({ APPDATA: configDir });
    ensureMachineConfig({ repoRoot, dirs });
    fs.writeFileSync(dirs.configFile, JSON.stringify({ port: 1, host: '0.0.0.0', memoryRoot: 'x' }), 'utf8');
    assert.throws(() => loadMachineConfig({ repoRoot, dirs }), ConfigError);
  } finally {
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test('loadMemorySettings falls back to defaults', () => {
  const root = tempDir();
  try {
    const { settings, exists } = loadMemorySettings(root);
    assert.equal(exists, false);
    assert.equal(settings.distill.autoApply, 'conflicts-only');
    assert.equal(settings.distill.maxFileLines, 4000);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('loadMemorySettings merges partial settings', () => {
  const root = tempDir();
  try {
    fs.mkdirSync(path.join(root, 'system'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'system', 'settings.json'),
      JSON.stringify({ distill: { autoApply: 'ask-all' } }),
      'utf8',
    );
    const { settings } = loadMemorySettings(root);
    assert.equal(settings.distill.autoApply, 'ask-all');
    assert.equal(settings.distill.maxFileLines, 4000);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('loadMachineConfig tolerates a BOM written by Windows editors', () => {
  const configDir = tempDir();
  try {
    const dirs = resolveDirs({ APPDATA: configDir });
    ensureMachineConfig({ repoRoot, dirs });

    const raw = fs.readFileSync(dirs.configFile, 'utf8');
    fs.writeFileSync(dirs.configFile, `\uFEFF${raw}`.replace('"memoryRoot"', `"memoryRoot"`), 'utf8');

    assert.doesNotThrow(() => loadMachineConfig({ repoRoot, dirs }));
  } finally {
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test('resolveMemoryRoot prefers the flag over the environment', () => {
  assert.equal(
    resolveMemoryRoot(['--root', 'D:\\mem'], { RECLAST_MEMORY_ROOT: 'C:\\other' }),
    path.resolve('D:\\mem'),
  );
});
