import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createDataService } from '../data/service.js';
import { createIngestService } from '../ingest.js';
import { createMemoryService } from '../memory-tools.js';

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-ingest-'));
}

function seedSource(root) {
  fs.mkdirSync(path.join(root, 'botlar', 'hafiza'), { recursive: true });
  fs.writeFileSync(path.join(root, 'README.md'), '# Grok memory\n\nProfile notes.\n');
  fs.writeFileSync(path.join(root, 'ABOUT-ME.md'), '# Profile\n');
  fs.writeFileSync(path.join(root, 'botlar', 'hafiza', 'rutinler.md'), '# Routines\n');
  fs.writeFileSync(path.join(root, 'notes.txt'), 'A plain text note.\n');
  fs.writeFileSync(
    path.join(root, 'botlar', 'hafiza', 'secret.md'),
    'token: ghp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n',
  );
  fs.writeFileSync(path.join(root, 'films.csv'), 'title,watched\nA,true\nB,false\n');
  fs.writeFileSync(path.join(root, 'skip.bin'), Buffer.from([0, 1, 2, 3]));
}

test('stages a folder, quarantines secrets and imports a dataset', async () => {
  const root = tempRoot();
  const source = path.join(root, 'source');
  fs.mkdirSync(source, { recursive: true });
  seedSource(source);

  const memoryRoot = path.join(root, 'memory');
  fs.mkdirSync(memoryRoot, { recursive: true });
  const data = createDataService({
    memoryRoot,
    backupsDir: path.join(root, 'backups'),
  });
  const ingest = createIngestService({ memoryRoot, dataService: data });

  try {
    const result = await ingest.scan({ sourcePath: source, name: 'Grok sample' });
    assert.equal(result.counts.files, 6);
    assert.equal(result.counts.data, 1);
    assert.equal(result.counts.quarantine, 1);
    assert.equal(result.counts.personal, 1);

    const duplicate = await ingest.scan({ sourcePath: source, name: 'Grok sample' });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.batch, result.batch);
    assert.equal((await ingest.list()).batches.length, 1);

    const manifest = await ingest.manifest(result.batch);
    const secret = manifest.files.find((file) => file.path.endsWith('secret.md'));
    assert.equal(secret.quarantine, true);
    assert.ok(secret.findings.some((finding) => finding.code === 'github-token'));

    const list = await ingest.list();
    assert.equal(list.batches.length, 1);
    assert.equal(list.batches[0].batch, result.batch);

    const memory = createMemoryService({ memoryRoot });
    const staged = await memory.read({ path: `_import/${result.batch}/README.md` });
    assert.match(staged.content, /Grok memory/);
    await assert.rejects(
      memory.read({ path: `_import/${result.batch}/botlar/hafiza/secret.md` }),
      (error) => error.code === 'secret-detected',
    );

    const dataset = await ingest.importData({ batch: result.batch, file: 'films.csv' });
    assert.equal(dataset.id, 'films');
    const rows = await data.rows('films', {});
    assert.equal(rows.total, 2);

    const updated = await ingest.manifest(result.batch);
    assert.equal(updated.files.find((file) => file.path === 'films.csv').importedDataset, 'films');

    const placed = await ingest.place({
      batch: result.batch,
      file: 'README.md',
      target: 'departments/software/readme.md',
    });
    assert.equal(placed.placed, true);
    const placedContent = fs.readFileSync(
      path.join(memoryRoot, 'departments', 'software', 'readme.md'),
      'utf8',
    );
    assert.match(placedContent, /source: import/);
    assert.match(placedContent, /Grok memory/);

    await assert.rejects(
      ingest.place({
        batch: result.batch,
        file: 'README.md',
        target: 'departments/software/readme.md',
      }),
      (error) => error.code === 'target-exists',
    );
    await assert.rejects(
      ingest.place({
        batch: result.batch,
        file: 'README.md',
        target: 'departments/design/readme.md',
      }),
      (error) => error.code === 'similar-exists',
    );
    await assert.rejects(
      ingest.place({
        batch: result.batch,
        file: 'botlar/hafiza/secret.md',
        target: 'departments/software/secret.md',
      }),
      (error) => error.code === 'quarantined',
    );

    const cleared = await ingest.clear(result.batch);
    assert.ok(fs.existsSync(cleared.archivedTo));
    assert.ok(!fs.existsSync(path.join(memoryRoot, '_import', result.batch)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('refuses a source folder inside the memory root', async () => {
  const root = tempRoot();
  const memoryRoot = path.join(root, 'memory');
  fs.mkdirSync(path.join(memoryRoot, 'departments'), { recursive: true });
  const ingest = createIngestService({
    memoryRoot,
    dataService: createDataService({
      memoryRoot,
      backupsDir: path.join(root, 'backups'),
    }),
  });
  try {
    await assert.rejects(
      ingest.scan({ sourcePath: path.join(memoryRoot, 'departments') }),
      (error) => error.code === 'invalid-source',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('stages images and copies them into data/assets', async () => {
  const root = tempRoot();
  const source = path.join(root, 'source');
  fs.mkdirSync(path.join(source, 'maskot'), { recursive: true });
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  fs.writeFileSync(path.join(source, 'maskot', 'mascot.png'), bytes);
  const memoryRoot = path.join(root, 'memory');
  fs.mkdirSync(memoryRoot, { recursive: true });
  const ingest = createIngestService({ memoryRoot, dataService: null });
  try {
    const result = await ingest.scan({ sourcePath: source });
    assert.equal(result.counts.images, 1);
    const manifest = await ingest.manifest(result.batch);
    const image = manifest.files.find((file) => file.path.endsWith('mascot.png'));
    assert.equal(image.kind, 'image');
    assert.equal(image.quarantine, false);

    const asset = await ingest.importImage({ batch: result.batch, file: 'maskot/mascot.png' });
    assert.equal(asset.path, `data/assets/${result.batch}/maskot/mascot.png`);
    assert.deepEqual(fs.readFileSync(path.join(memoryRoot, asset.path)), bytes);
    const updated = await ingest.manifest(result.batch);
    assert.equal(
      updated.files.find((file) => file.path.endsWith('mascot.png')).importedAsset,
      asset.path,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('refuses a quarantined data file', async () => {
  const root = tempRoot();
  const source = path.join(root, 'source');
  fs.mkdirSync(source, { recursive: true });
  fs.writeFileSync(path.join(source, 'data.csv'), 'password=supersecret\n');
  const memoryRoot = path.join(root, 'memory');
  fs.mkdirSync(memoryRoot, { recursive: true });
  const ingest = createIngestService({
    memoryRoot,
    dataService: createDataService({
      memoryRoot,
      backupsDir: path.join(root, 'backups'),
    }),
  });
  try {
    const result = await ingest.scan({ sourcePath: source });
    await assert.rejects(
      ingest.importData({ batch: result.batch, file: 'data.csv' }),
      (error) => error.code === 'quarantined',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
