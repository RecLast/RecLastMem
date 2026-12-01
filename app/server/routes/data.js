import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { DataError } from '../data/error.js';

/** Tabular data sets (CSV, JSON, JSONL) and their proposals. */
export function registerDataRoutes(app, c) {
  const { guard, dirs, data } = c;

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
