import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  LocationError,
  assertLocation,
  discoverLocation,
  listCandidates,
} from '../projects-location.js';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-loc-'));
  fs.mkdirSync(path.join(root, 'demo-app'), { recursive: true });
  fs.mkdirSync(path.join(root, 'other'), { recursive: true });
  fs.mkdirSync(path.join(root, 'moved-here'), { recursive: true });
  return {
    root,
    close() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('discovers a project by folder name and applies a single match', async () => {
  const ctx = setup();
  try {
    const byName = await discoverLocation({ slug: 'demo-app', roots: [ctx.root] });
    assert.equal(byName.matches.length, 1);
    assert.equal(path.basename(byName.matches[0]), 'demo-app');
    assert.equal(byName.auto, byName.matches[0]);
  } finally {
    ctx.close();
  }
});

test('discovers a project by its marker file', async () => {
  const own = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-loc-marker-'));
  try {
    fs.mkdirSync(path.join(own, 'moved-here'));
    fs.writeFileSync(path.join(own, 'moved-here', '.reclastmem'), 'demo-app\n', 'utf8');
    const found = await discoverLocation({ slug: 'demo-app', roots: [own] });
    assert.equal(found.matches.length, 1);
    assert.equal(path.basename(found.matches[0]), 'moved-here');
    assert.equal(found.auto, found.matches[0]);
  } finally {
    fs.rmSync(own, { recursive: true, force: true });
  }
});

test('several matches are not applied automatically', async () => {
  const ctx = setup();
  try {
    fs.writeFileSync(path.join(ctx.root, 'moved-here', '.reclastmem'), 'demo-app\n', 'utf8');
    const found = await discoverLocation({ slug: 'demo-app', roots: [ctx.root] });
    assert.equal(found.matches.length, 2);
    assert.equal(found.auto, null);
  } finally {
    ctx.close();
  }
});

test('accepts an existing folder and rejects bad paths', async () => {
  const ctx = setup();
  try {
    const accepted = await assertLocation({ slug: 'demo-app', target: path.join(ctx.root, 'demo-app') });
    assert.equal(accepted, path.resolve(ctx.root, 'demo-app'));

    await assert.rejects(
      () => assertLocation({ slug: 'demo-app', target: path.join(ctx.root, 'missing') }),
      (error) => error instanceof LocationError && error.code === 'missing-folder',
    );
    await assert.rejects(
      () => assertLocation({ slug: 'demo-app', target: path.join(ctx.root, 'other'), allowAnyName: false }),
      (error) => error instanceof LocationError && error.code === 'no-marker',
    );
    await assert.rejects(
      () => assertLocation({ slug: '../etc', target: ctx.root }),
      (error) => error instanceof LocationError && error.code === 'invalid-slug',
    );
  } finally {
    ctx.close();
  }
});

test('lists candidate folders under the roots', () => {
  const ctx = setup();
  try {
    const folders = listCandidates({ roots: [ctx.root] }).map((folder) => path.basename(folder));
    assert.deepEqual(folders.sort(), ['demo-app', 'moved-here', 'other']);
  } finally {
    ctx.close();
  }
});
