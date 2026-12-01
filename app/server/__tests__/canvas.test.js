import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CanvasError, createCanvasService } from '../canvas.js';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-canvas-'));
  return {
    root,
    service: createCanvasService({
      memoryRoot: root,
      now: () => new Date('2026-12-01T10:00:00'),
    }),
    close() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('canvas validation keeps nodes and edges', () => {
  const ctx = setup();
  try {
    const clean = ctx.service.validate({
      nodes: [
        { id: 'n1', type: 'rect', x: 0, y: 0, w: 300, h: 200 },
        { id: 'n2', type: 'text', x: 20, y: 20, text: 'Inside', parentId: 'n1' },
      ],
      edges: [{ id: 'e1', from: 'n1', to: 'n2', fromSide: 'right', toSide: 'left' }],
    });
    assert.equal(clean.nodes.length, 2);
    assert.equal(clean.nodes[1].parentId, 'n1');
    assert.equal(clean.edges[0].fromSide, 'right');
  } finally {
    ctx.close();
  }
});

test('canvas rejects an edge to a missing node', () => {
  const ctx = setup();
  try {
    assert.throws(
      () =>
        ctx.service.validate({
          nodes: [{ id: 'n1', type: 'text', x: 0, y: 0, text: 'a' }],
          edges: [{ id: 'e1', from: 'n1', to: 'ghost' }],
        }),
      (error) => error instanceof CanvasError && error.code === 'invalid-edge',
    );
  } finally {
    ctx.close();
  }
});

test('canvas rejects a parent that is not a container', () => {
  const ctx = setup();
  try {
    assert.throws(
      () =>
        ctx.service.validate({
          nodes: [
            { id: 'n1', type: 'text', x: 0, y: 0, text: 'a' },
            { id: 'n2', type: 'text', x: 0, y: 0, text: 'b', parentId: 'n1' },
          ],
          edges: [],
        }),
      (error) => error instanceof CanvasError && error.code === 'invalid-parent',
    );
  } finally {
    ctx.close();
  }
});

test('canvas stores an image and rejects SVG and oversized files', async () => {
  const ctx = setup();
  try {
    const stored = await ctx.service.addImage({
      mime: 'image/png',
      base64: Buffer.from('fake png bytes').toString('base64'),
      name: 'My Sketch',
    });
    assert.match(stored.file, /\.png$/);
    assert.match(stored.file, /^c_/);
    assert.ok(fs.existsSync(path.join(ctx.root, 'tasks', 'attachments', stored.file)));

    await assert.rejects(
      () => ctx.service.addImage({ mime: 'image/svg+xml', base64: 'x' }),
      (error) => error.code === 'invalid-image',
    );
    await assert.rejects(
      () =>
        ctx.service.addImage({
          mime: 'image/png',
          base64: Buffer.alloc(6 * 1024 * 1024).toString('base64'),
        }),
      (error) => error.code === 'image-too-large',
    );
  } finally {
    ctx.close();
  }
});
