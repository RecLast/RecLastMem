import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createQuickNotesService } from '../quick-notes.js';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-quick-'));
  const service = createQuickNotesService({ memoryRoot: root });
  return {
    root,
    service,
    close() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('stores a quick note with an image and archives it', async () => {
  const ctx = setup();
  try {
    const note = await ctx.service.add({
      text: 'A screenshot',
      project: 'demo',
      department: 'software',
      images: [
        {
          mime: 'image/png',
          base64: Buffer.from('fake png bytes').toString('base64'),
        },
      ],
    });
    assert.equal(note.images.length, 1);
    assert.ok(fs.existsSync(path.join(ctx.root, 'tasks', 'quick', 'attachments', note.images[0].file)));

    const list = await ctx.service.list();
    assert.equal(list.notes.length, 1);
    // Quick notes are working-list data, never memory candidates (plan 1.5).
    assert.equal(list.notes[0].memoryCandidate, undefined);
    assert.equal(list.notes[0].title, 'A screenshot');

    await ctx.service.archive(note.id);
    assert.equal((await ctx.service.list()).notes.length, 0);
  } finally {
    ctx.close();
  }
});

test('rejects SVG and oversized images', async () => {
  const ctx = setup();
  try {
    await assert.rejects(
      ctx.service.add({
        text: 'bad',
        images: [{ mime: 'image/svg+xml', base64: Buffer.from('<svg/>').toString('base64') }],
      }),
      (error) => error.code === 'invalid-image',
    );
    const huge = Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64');
    await assert.rejects(
      ctx.service.add({ text: 'big', images: [{ mime: 'image/png', base64: huge }] }),
      (error) => error.code === 'image-too-large',
    );
  } finally {
    ctx.close();
  }
});

test('a quick note keeps a title, a body and links to other notes', async () => {
  const ctx = setup();
  try {
    const first = await ctx.service.add({ text: 'First idea\nwith a second line' });
    const second = await ctx.service.add({ text: 'Second idea' });

    const saved = await ctx.service.update(first.id, {
      title: 'Renamed page',
      text: 'First idea\nwith a second line\nand more',
      links: [second.id, 'ghost-id'],
    });

    assert.equal(saved.title, 'Renamed page');
    assert.match(saved.text, /and more/);
    // A link to a missing page is dropped instead of being stored.
    assert.deepEqual(saved.links, [second.id]);

    const listed = (await ctx.service.list()).notes.find((note) => note.id === first.id);
    assert.equal(listed.title, 'Renamed page');
    assert.deepEqual(listed.links, [second.id]);
  } finally {
    ctx.close();
  }
});

test('a quick note cannot be saved with an empty body', async () => {
  const ctx = setup();
  try {
    const note = await ctx.service.add({ text: 'Something' });
    await assert.rejects(
      () => ctx.service.update(note.id, { text: '   ' }),
      (error) => error.code === 'invalid-input',
    );
  } finally {
    ctx.close();
  }
});

test('permanently deletes a note, its images and inbound links', async () => {
  const ctx = setup();
  try {
    const first = await ctx.service.add({
      text: 'Delete me',
      images: [
        {
          mime: 'image/png',
          base64: Buffer.from('fake png bytes').toString('base64'),
        },
      ],
    });
    const second = await ctx.service.add({ text: 'Keep me' });
    await ctx.service.update(second.id, { links: [first.id] });

    const result = await ctx.service.remove(first.id);
    assert.equal(result.deleted, true);
    assert.equal(result.unlinked, true);

    const notes = (await ctx.service.list()).notes;
    assert.equal(notes.length, 1);
    assert.deepEqual(notes[0].links, []);
    assert.equal(
      fs.existsSync(path.join(ctx.root, 'tasks', 'quick', 'attachments', first.images[0].file)),
      false,
    );
    await assert.rejects(
      () => ctx.service.remove(first.id),
      (error) => error.code === 'not-found',
    );
  } finally {
    ctx.close();
  }
});