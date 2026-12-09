import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { DataError } from '../data/error.js';
import { resolveInside } from '../paths.js';

const ASSET_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp']);
const ASSET_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
};

/** Tabular data sets (CSV, JSON, JSONL) and their proposals. */
export function registerDataRoutes(app, c) {
  const { guard, dirs, data, memoryRoot } = c;

  function listAssets() {
    const root = path.join(memoryRoot, 'data', 'assets');
    if (!fs.existsSync(root)) {
      return [];
    }
    const assets = [];
    const walk = (current) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) {
          continue;
        }
        const absolute = path.join(current, entry.name);
        if (entry.isDirectory()) {
          walk(absolute);
          continue;
        }
        const extension = path.extname(entry.name).toLowerCase();
        if (!ASSET_EXTENSIONS.has(extension)) {
          continue;
        }
        const info = fs.statSync(absolute);
        assets.push({
          path: path.relative(memoryRoot, absolute).replace(/\\/g, '/'),
          name: entry.name,
          size: info.size,
          updatedAt: info.mtime.toISOString(),
        });
      }
    };
    walk(root);
    return assets.sort((left, right) => left.path.localeCompare(right.path));
  }

  app.get(
    '/api/data/assets',
    guard(async () => ({ assets: listAssets() })),
  );

  app.get(
    '/api/data/asset',
    guard(async (request, reply) => {
      const relative = String(request.query?.path ?? '').replace(/\\/g, '/');
      if (!/^data\/assets\/[^/].+/i.test(relative)) {
        return reply.code(400).send({ error: 'invalid-path' });
      }
      const absolute = resolveInside(memoryRoot, relative);
      if (!fs.existsSync(absolute)) {
        return reply.code(404).send({ error: 'not-found' });
      }
      const extension = path.extname(absolute).toLowerCase();
      return reply
        .type(ASSET_MIME[extension] ?? 'application/octet-stream')
        .send(fs.createReadStream(absolute));
    }),
  );

  app.get(
    '/api/data',
    guard(async () => data().list()),
  );

  app.get(
    '/api/data/proposals',
    guard(async () => data().listProposals()),
  );

  app.post(
    '/api/data/proposals/:id/apply',
    guard(async (request) => data().applyProposal(request.params.id)),
  );

  app.post(
    '/api/data/proposals/:id/discard',
    guard(async (request) => data().discardProposal(request.params.id)),
  );

  app.post(
    '/api/data/upload',
    guard(async (request) => {
      const part = await request.file();
      if (!part) {
        throw new DataError('a data file is required', 'invalid-upload');
      }
      const extension = path.extname(part.filename ?? '').toLowerCase();
      if (!['.csv', '.json', '.jsonl'].includes(extension)) {
        throw new DataError('only .csv, .json and .jsonl files are supported', 'invalid-format');
      }

      const baseName = path.basename(part.filename ?? 'data', extension);
      const fallbackId = baseName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);
      const id = String(part.fields?.id?.value ?? '').trim() || fallbackId || `dataset-${Date.now()}`;
      const name = String(part.fields?.name?.value ?? '').trim() || baseName || id;
      const description = String(part.fields?.description?.value ?? '').trim();

      const incoming = path.join(dirs.backupsDir, 'incoming');
      await fsp.mkdir(incoming, { recursive: true });
      const safe = path.basename(part.filename).replace(/[^A-Za-z0-9._-]/g, '_');
      const target = path.join(incoming, `${Date.now()}-${safe}`);
      await pipeline(part.file, fs.createWriteStream(target));
      if (part.file.truncated) {
        await fsp.rm(target, { force: true });
        throw new DataError('the uploaded file is too large', 'too-large');
      }

      try {
        return await data().createFromPath({
          id,
          name,
          description,
          fileName: part.filename,
          sourcePath: target,
        });
      } finally {
        await fsp.rm(target, { force: true });
      }
    }),
  );

  app.get(
    '/api/data/:id/schema',
    guard(async (request) => data().schema(request.params.id)),
  );

  app.get(
    '/api/data/:id/rows',
    guard(async (request) =>
      data().rows(request.params.id, {
        offset: Number(request.query?.offset ?? 0),
        limit: Number(request.query?.limit ?? 100),
        q: String(request.query?.q ?? ''),
      }),
    ),
  );

  app.post(
    '/api/data/:id/rows',
    guard(async (request) => data().addRow(request.params.id, request.body?.values)),
  );

  app.patch(
    '/api/data/:id/rows/:index',
    guard(async (request) =>
      data().updateRow(request.params.id, request.params.index, request.body?.values),
    ),
  );

  app.delete(
    '/api/data/:id/rows/:index',
    guard(async (request) => data().deleteRow(request.params.id, request.params.index)),
  );

  app.get(
    '/api/data/:id/deleted',
    guard(async (request) => data().deletedRows(request.params.id)),
  );

  app.post(
    '/api/data/:id/restore/:index',
    guard(async (request) => data().restoreRow(request.params.id, request.params.index)),
  );
}
