import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWrite } from './atomic.js';
import { parseJson } from './json.js';
import { createCanvasService } from './canvas.js';

export class QuickNoteError extends Error {
  constructor(message, code = 'quick-note-error') {
    super(message);
    this.name = 'QuickNoteError';
    this.code = code;
  }
}

const MAX_IMAGES = 6;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MIME_EXTENSION = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export function createQuickNotesService({ memoryRoot, logger, now = () => new Date() }) {
  const root = path.join(memoryRoot, 'tasks', 'quick');
  const file = path.join(root, 'notes.json');
  const attachments = path.join(root, 'attachments');
  const canvas = createCanvasService({ memoryRoot, logger, now });

  async function read() {
    try {
      const parsed = parseJson(await fsp.readFile(file, 'utf8'), 'notes.json');
      return Array.isArray(parsed.notes) ? parsed.notes : [];
    } catch (error) {
      if (error.code === 'ENOENT') {
        return [];
      }
      throw error;
    }
  }

  async function write(notes) {
    await fsp.mkdir(root, { recursive: true });
    await atomicWrite(file, `${JSON.stringify({ version: 1, notes }, null, 2)}\n`);
  }

  function imageBuffer(image) {
    const mime = String(image?.mime ?? '');
    if (!MIME_EXTENSION[mime]) {
      throw new QuickNoteError('only PNG, JPEG, WEBP or GIF images are allowed', 'invalid-image');
    }
    const base64 = String(image?.base64 ?? '').replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
      throw new QuickNoteError('image must be between 1 byte and 5 MB', 'image-too-large');
    }
    return { buffer, extension: MIME_EXTENSION[mime], mime };
  }

  async function add({ text, project, department, images = [] }) {
    const body = String(text ?? '').trim();
    if (body.length === 0) {
      throw new QuickNoteError('text is required', 'invalid-input');
    }
    if (body.length > 20000) {
      throw new QuickNoteError('text is too long', 'input-too-large');
    }
    if (images.length > MAX_IMAGES) {
      throw new QuickNoteError(`at most ${MAX_IMAGES} images per note`, 'too-many-images');
    }

    const id = `q_${now().getTime()}_${randomUUID().slice(0, 8)}`;
    const stored = [];
    if (images.length > 0) {
      await fsp.mkdir(attachments, { recursive: true });
    }
    for (const [index, image] of images.entries()) {
      const parsed = imageBuffer(image);
      const name = `${id}-${index + 1}.${parsed.extension}`;
      await fsp.writeFile(path.join(attachments, name), parsed.buffer);
      stored.push({ id: `${id}-${index + 1}`, file: name, mime: parsed.mime, bytes: parsed.buffer.length });
    }

    const notes = await read();
    const note = {
      id,
      title: body.split(/\r?\n/)[0].slice(0, 120),
      text: body,
      project: project || null,
      department: department || null,
      links: [],
      done: false,
      doneAt: null,
      canvas: { nodes: [], edges: [] },
      images: stored,
      createdAt: now().toISOString(),
      updatedAt: now().toISOString(),
      archivedAt: null,
      convertedTo: null,
    };
    notes.push(note);
    await write(notes);
    logger?.info(`quick note: ${id}`);
    return note;
  }

  async function list() {
    return { notes: (await read()).filter((note) => !note.archivedAt).reverse() };
  }

  async function update(id, patch = {}) {
    const notes = await read();
    const note = notes.find((item) => item.id === id);
    if (!note) {
      throw new QuickNoteError('quick note not found', 'not-found');
    }

    if (patch.text !== undefined) {
      const body = String(patch.text).trim();
      if (body.length === 0) {
        throw new QuickNoteError('text is required', 'invalid-input');
      }
      if (body.length > 20000) {
        throw new QuickNoteError('text is too long', 'input-too-large');
      }
      note.text = body;
      if (!note.title) {
        note.title = body.split(/\r?\n/)[0].slice(0, 120);
      }
    }
    if (patch.title !== undefined) {
      note.title = String(patch.title).trim().slice(0, 120);
    }
    if (patch.links !== undefined) {
      // Only links to other live notes are kept, so a page never points at a
      // deleted page.
      const valid = new Set(
        notes.filter((item) => item.id !== id && !item.archivedAt).map((item) => item.id),
      );
      note.links = (Array.isArray(patch.links) ? patch.links : [])
        .map(String)
        .filter((value) => valid.has(value))
        .slice(0, 20);
    }
    if (patch.done !== undefined) {
      note.done = patch.done === true;
      note.doneAt = note.done ? now().toISOString() : null;
    }
    if (patch.convertedTo !== undefined) {
      note.convertedTo = patch.convertedTo ?? null;
    }
    if (patch.canvas !== undefined) {
      // Each note owns a small canvas; the same validator guards both surfaces.
      try {
        note.canvas = canvas.validate({
          nodes: patch.canvas?.nodes ?? [],
          edges: patch.canvas?.edges ?? [],
        });
      } catch (error) {
        throw new QuickNoteError(error.message, error.code ?? 'invalid-canvas');
      }
    }
    if (patch.archivedAt !== undefined) {
      note.archivedAt = patch.archivedAt ?? null;
    }

    note.updatedAt = now().toISOString();
    await write(notes);
    return note;
  }

  async function archive(id) {
    return update(id, { archivedAt: now().toISOString() });
  }

  /**
   * Permanent delete for a working-list page. Attachments and links from other
   * notes are cleaned up here; canonical memory is never touched.
   */
  async function remove(id) {
    const notes = await read();
    const index = notes.findIndex((note) => note.id === id);
    if (index === -1) {
      throw new QuickNoteError(`note not found: ${id}`, 'not-found');
    }
    const [note] = notes.splice(index, 1);
    let changed = false;
    for (const other of notes) {
      if (Array.isArray(other.links) && other.links.includes(id)) {
        other.links = other.links.filter((value) => value !== id);
        changed = true;
      }
    }
    await write(notes);
    for (const image of note.images ?? []) {
      if (image?.file) {
        await fsp.rm(path.join(attachments, image.file), { force: true });
      }
    }
    return { deleted: true, id, title: note.title, unlinked: changed };
  }

  return { add, list, update, archive, remove };
}
