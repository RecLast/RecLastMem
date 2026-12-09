import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { detectDelimiter, decodeBuffer, looksLikeHeader } from '../data/detect.js';
import { parseCsv, stringifyCsv } from '../data/csv.js';
import { parseJsonRows } from '../data/json.js';
import { createDataService } from '../data/service.js';

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-data-'));
}

function service(root) {
  return createDataService({
    memoryRoot: root,
    backupsDir: path.join(root, 'backups'),
  });
}

test('detects a Turkish Excel CSV encoding and semicolon delimiter', () => {
  const text = 'Ad;Şehir;Not\r\nAyşe;İstanbul;"çok; özel"\r\n';
  const buffer = Buffer.from(text, 'utf8');
  const decoded = decodeBuffer(buffer);
  assert.equal(decoded.encoding, 'utf8');
  assert.equal(detectDelimiter(decoded.text).delimiter, ';');
  assert.equal(looksLikeHeader(parseCsv(decoded.text, ';')), true);
});

test('decodes windows-1254 bytes when UTF-8 is invalid', () => {
  const buffer = Buffer.from([0x41, 0x3b, 0xfd, 0x0d, 0x0a]);
  const decoded = decodeBuffer(buffer);
  assert.equal(decoded.encoding, 'windows-1254');
  assert.equal(decoded.text, 'A;ı\r\n');
});

test('parses quoted, escaped and multi-line cells', () => {
  const rows = parseCsv('a,b\r\n"x;y","line1\nline2"\r\n"he said ""hi""",z\r\n', ',');
  assert.deepEqual(rows, [
    ['a', 'b'],
    ['x;y', 'line1\nline2'],
    ['he said "hi"', 'z'],
  ]);
  const text = stringifyCsv(rows, ',');
  assert.deepEqual(parseCsv(text, ','), rows);
});

test('parses JSON arrays and JSONL objects', () => {
  const array = parseJsonRows('[{"name":"a","year":1},{"name":"b"}]');
  assert.deepEqual(array.columns, ['name', 'year']);
  assert.deepEqual(array.rows, [
    ['a', '1'],
    ['b', ''],
  ]);

  const jsonl = parseJsonRows('{"name":"a"}\n{"name":"b","tags":["x"]}\n', { format: 'jsonl' });
  assert.deepEqual(jsonl.columns, ['name', 'tags']);
  assert.deepEqual(jsonl.rows[1], ['b', '["x"]']);
});

test('parses single JSON objects and primitive arrays as one-column datasets', () => {
  const object = parseJsonRows('{"series":{"a":1},"updated":"x"}');
  assert.deepEqual(object.columns, ['series', 'updated']);
  assert.equal(object.rows.length, 1);
  assert.equal(object.rows[0][0], '{"a":1}');

  const primitives = parseJsonRows('[1,2,3]');
  assert.deepEqual(primitives.columns, ['value']);
  assert.deepEqual(primitives.rows, [['1'], ['2'], ['3']]);
});

test('creates, pages, edits, archives and restores a CSV dataset', async () => {
  const root = tempRoot();
  try {
    const data = service(root);
    const csv = 'Ad;Şehir\r\nAyşe;İstanbul\r\nMehmet;Ankara\r\n';
    const meta = await data.createFromBuffer({
      id: 'people',
      name: 'People',
      fileName: 'people.csv',
      buffer: Buffer.from(csv, 'utf8'),
    });
    assert.equal(meta.format, 'csv');
    assert.equal(meta.delimiter, ';');
    assert.equal(meta.rowCount, 2);

    const page = await data.rows('people', { offset: 0, limit: 1 });
    assert.equal(page.total, 2);
    assert.deepEqual(page.columns, ['Ad', 'Şehir']);
    assert.deepEqual(page.rows[0], ['Ayşe', 'İstanbul']);

    await data.updateRow('people', 0, { Şehir: 'İzmir' });
    const updated = await data.rows('people', { offset: 0, limit: 10 });
    assert.deepEqual(updated.rows[0], ['Ayşe', 'İzmir']);

    await data.deleteRow('people', 1);
    assert.equal((await data.rows('people', {})).total, 1);
    const deleted = await data.deletedRows('people');
    assert.equal(deleted.rows.length, 1);
    assert.deepEqual(deleted.rows[0].values, ['Mehmet', 'Ankara']);

    await data.restoreRow('people', 0);
    assert.equal((await data.rows('people', {})).total, 2);
    assert.equal((await data.deletedRows('people')).rows.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('creates a JSON dataset and keeps the array shape', async () => {
  const root = tempRoot();
  try {
    const data = service(root);
    await data.createFromBuffer({
      id: 'films',
      name: 'Films',
      fileName: 'films.json',
      buffer: Buffer.from('[{"title":"A","watched":true},{"title":"B","watched":false}]'),
    });
    const page = await data.rows('films', {});
    assert.deepEqual(page.columns, ['title', 'watched']);
    assert.equal(page.total, 2);

    await data.addRow('films', { title: 'C', watched: true });
    const raw = JSON.parse(
      fs.readFileSync(path.join(root, 'data', 'films', 'data.json'), 'utf8'),
    );
    assert.equal(raw.length, 3);
    assert.equal(raw[2].title, 'C');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('applies a data proposal once and refuses a stale proposal', async () => {
  const root = tempRoot();
  try {
    const data = service(root);
    await data.createFromBuffer({
      id: 'films',
      name: 'Films',
      fileName: 'films.csv',
      buffer: Buffer.from('title,watched\nA,true\n'),
    });

    const proposal = await data.propose({
      dataset: 'films',
      operations: [{ op: 'add_row', values: { title: 'B', watched: 'false' } }],
      reason: 'test',
      agent: 'opencode',
    });
    const applied = await data.applyProposal(proposal.id);
    assert.equal(applied.applied, true);
    assert.equal((await data.rows('films', {})).total, 2);
    assert.equal((await data.listProposals()).proposals.length, 0);

    const stale = await data.propose({
      dataset: 'films',
      operations: [{ op: 'add_row', values: { title: 'C' } }],
    });
    await data.addRow('films', { title: 'D' });
    await assert.rejects(
      data.applyProposal(stale.id),
      (error) => error.code === 'data-conflict',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
