import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import test from 'node:test';
import yazl from 'yazl';
import { createTransfer } from '../transfer.js';

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-transfer-'));
}

function seedMemory(root) {
  fs.mkdirSync(path.join(root, 'system'), { recursive: true });
  fs.mkdirSync(path.join(root, 'departments', 'software'), { recursive: true });
  fs.mkdirSync(path.join(root, 'projects', 'demo'), { recursive: true });
  fs.mkdirSync(path.join(root, 'inbox'), { recursive: true });
  fs.mkdirSync(path.join(root, 'proposals'), { recursive: true });
  fs.writeFileSync(path.join(root, 'system', 'settings.json'), '{"general":{"language":"tr"}}\n');
  fs.writeFileSync(path.join(root, 'system', 'rules.md'), '# Rules\n');
  fs.writeFileSync(path.join(root, 'departments', 'software', 'index.md'), '# Software\n');
  fs.writeFileSync(path.join(root, 'projects', 'demo', 'index.md'), '# Demo\n');
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Agents\n');
  fs.writeFileSync(path.join(root, 'inbox', '2026-01-01.md'), '# Temporary\n');
  fs.writeFileSync(path.join(root, 'proposals', '2026-01-01-001.md'), '# Proposal\n');
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function writeZip(zipPath, entries) {
  const zip = new yazl.ZipFile();
  for (const [name, content] of entries) {
    zip.addBuffer(Buffer.from(content, 'utf8'), name);
  }
  zip.end();
  await pipeline(zip.outputStream, fs.createWriteStream(zipPath));
}

test('exports a backup without inbox or proposals and lists the latest', async () => {
  const root = tempRoot();
  const backups = path.join(root, 'backups');
  try {
    seedMemory(root);
    const transfer = createTransfer({ memoryRoot: root, backupsDir: backups, appVersion: '1.0.0' });

    const result = await transfer.exportBackup();
    assert.ok(fs.existsSync(result.path));
    assert.ok(result.bytes > 0);
    assert.ok(result.counts.files >= 5);

    const plan = await transfer.planImport(result.path);
    const paths = plan.files.map((file) => file.path);
    assert.ok(paths.includes('system/rules.md'));
    assert.ok(paths.includes('AGENTS.md'));
    assert.ok(!paths.some((item) => item.startsWith('inbox/')));
    assert.ok(!paths.some((item) => item.startsWith('proposals/')));

    const latest = await transfer.latestBackup();
    assert.equal(latest.path, result.path);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('round trips a backup into an empty memory root', async () => {
  const source = tempRoot();
  const destination = tempRoot();
  const backups = path.join(source, 'backups');
  try {
    seedMemory(source);
    const exporter = createTransfer({ memoryRoot: source, backupsDir: backups, appVersion: '1.0.0' });
    const { path: zipPath } = await exporter.exportBackup();

    const importer = createTransfer({ memoryRoot: destination, backupsDir: backups, appVersion: '1.0.0' });
    const dry = await importer.importBackup({ zipPath, dryRun: true });
    assert.ok(dry.counts.added >= 5);
    assert.equal(dry.counts.conflicts, 0);

    const imported = await importer.importBackup({ zipPath, confirmText: 'RESTORE' });
    assert.ok(imported.counts.added >= 5);
    assert.ok(fs.existsSync(imported.backupPath));
    assert.equal(fs.readFileSync(path.join(destination, 'system', 'rules.md'), 'utf8'), '# Rules\n');
    assert.ok(fs.existsSync(path.join(destination, 'AGENTS.md')));
    assert.ok(fs.existsSync(path.join(destination, 'manifest.json')));
  } finally {
    fs.rmSync(source, { recursive: true, force: true });
    fs.rmSync(destination, { recursive: true, force: true });
  }
});

test('existing files are kept and the incoming copy goes to the conflicts folder', async () => {
  const source = tempRoot();
  const destination = tempRoot();
  const backups = path.join(source, 'backups');
  try {
    seedMemory(source);
    const exporter = createTransfer({ memoryRoot: source, backupsDir: backups, appVersion: '1.0.0' });
    const { path: zipPath } = await exporter.exportBackup();

    fs.mkdirSync(path.join(destination, 'system'), { recursive: true });
    fs.writeFileSync(path.join(destination, 'system', 'settings.json'), '{"general":{"language":"en"}}\n');

    const importer = createTransfer({ memoryRoot: destination, backupsDir: backups, appVersion: '1.0.0' });
    const dry = await importer.importBackup({ zipPath, dryRun: true });
    assert.equal(dry.counts.conflicts, 1);

    const imported = await importer.importBackup({ zipPath, confirmText: 'RESTORE' });
    assert.equal(imported.counts.conflicts, 1);
    assert.equal(
      fs.readFileSync(path.join(destination, 'system', 'settings.json'), 'utf8'),
      '{"general":{"language":"en"}}\n',
    );
    assert.ok(imported.conflictDir);
    const conflictFile = path.join(imported.conflictDir, 'system', 'settings.json');
    assert.equal(fs.readFileSync(conflictFile, 'utf8'), '{"general":{"language":"tr"}}\n');
  } finally {
    fs.rmSync(source, { recursive: true, force: true });
    fs.rmSync(destination, { recursive: true, force: true });
  }
});

test('refuses to import without the RESTORE confirmation', async () => {
  const root = tempRoot();
  const backups = path.join(root, 'backups');
  try {
    seedMemory(root);
    const transfer = createTransfer({ memoryRoot: root, backupsDir: backups });
    const { path: zipPath } = await transfer.exportBackup();

    await assert.rejects(
      transfer.importBackup({ zipPath, confirmText: 'yes' }),
      (error) => error.code === 'confirm-required',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects a checksum mismatch before writing anything', async () => {
  const root = tempRoot();
  const backups = path.join(root, 'backups');
  try {
    fs.mkdirSync(backups, { recursive: true });
    const zipPath = path.join(backups, 'bad-checksum.zip');
    const content = '# Agents\n';
    await writeZip(zipPath, [
      [
        'manifest.json',
        JSON.stringify({
          format: 'reclastmem-backup',
          version: 1,
          createdAt: '2026-01-01T00:00:00.000Z',
          counts: { files: 1 },
          files: [{ path: 'AGENTS.md', size: Buffer.byteLength(content), sha256: sha256('other') }],
        }),
      ],
      ['AGENTS.md', content],
    ]);

    const transfer = createTransfer({ memoryRoot: root, backupsDir: backups });
    await assert.rejects(
      transfer.importBackup({ zipPath, dryRun: true }),
      (error) => error.code === 'checksum-mismatch',
    );
    assert.ok(!fs.existsSync(path.join(root, 'AGENTS.md')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects zip-slip entries', async () => {
  const root = tempRoot();
  const backups = path.join(root, 'backups');
  try {
    fs.mkdirSync(backups, { recursive: true });
    const zipPath = path.join(backups, 'slip.zip');
    const content = '# Escaped\n';
    // yazl refuses traversal names, so write a same-length placeholder and
    // patch the entry name in the local and central headers afterwards.
    await writeZip(zipPath, [
      [
        'manifest.json',
        JSON.stringify({
          format: 'reclastmem-backup',
          version: 1,
          files: [{ path: '../evil.md', size: Buffer.byteLength(content), sha256: sha256(content) }],
        }),
      ],
      ['xx/evil.md', content],
    ]);
    const raw = fs.readFileSync(zipPath);
    const patched = Buffer.from(raw.toString('latin1').split('xx/evil.md').join('../evil.md'), 'latin1');
    fs.writeFileSync(zipPath, patched);

    const transfer = createTransfer({ memoryRoot: root, backupsDir: backups });
    await assert.rejects(
      transfer.importBackup({ zipPath, dryRun: true }),
      (error) => error.code === 'unsafe-entry' || error.code === 'invalid-zip',
    );
    assert.ok(!fs.existsSync(path.join(path.dirname(root), 'evil.md')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects paths outside the backup folder', async () => {
  const root = tempRoot();
  const backups = path.join(root, 'backups');
  try {
    fs.mkdirSync(backups, { recursive: true });
    const outside = path.join(root, 'outside.zip');
    await writeZip(outside, [['AGENTS.md', '# Agents\n']]);

    const transfer = createTransfer({ memoryRoot: root, backupsDir: backups });
    await assert.rejects(
      transfer.importBackup({ zipPath: outside, dryRun: true }),
      (error) => error.code === 'invalid-zip-path',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('honours the configured entry and size limits', async () => {
  const root = tempRoot();
  const backups = path.join(root, 'backups');
  try {
    fs.mkdirSync(backups, { recursive: true });
    const zipPath = path.join(backups, 'many.zip');
    const files = ['system/a.md', 'system/b.md', 'system/c.md'];
    await writeZip(zipPath, [
      [
        'manifest.json',
        JSON.stringify({
          format: 'reclastmem-backup',
          version: 1,
          files: files.map((file) => ({ path: file, size: 4, sha256: sha256('# A\n') })),
        }),
      ],
      ...files.map((file) => [file, '# A\n']),
    ]);

    const transfer = createTransfer({
      memoryRoot: root,
      backupsDir: backups,
      limits: { maxEntries: 2 },
    });
    await assert.rejects(
      transfer.importBackup({ zipPath, dryRun: true }),
      (error) => error.code === 'too-many-files',
    );

    const small = createTransfer({
      memoryRoot: root,
      backupsDir: backups,
      limits: { maxFileBytes: 2 },
    });
    await assert.rejects(
      small.importBackup({ zipPath, dryRun: true }),
      (error) => error.code === 'too-large',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
