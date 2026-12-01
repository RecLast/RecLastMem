import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { TransferError } from '../transfer.js';

/** Zip export and import of the whole memory folder. */
export function registerTransferRoutes(app, c) {
  const { guard, dirs, git, transfer } = c;

  app.get(
    '/api/transfer/status',
    guard(async () => ({
      git: await git().remoteStatus(),
      latest: await transfer().latestBackup(),
      backupsDir: dirs.backupsDir,
    })),
  );

  app.post(
    '/api/transfer/export',
    guard(async () => transfer().exportBackup()),
  );

  app.post(
    '/api/transfer/upload',
    guard(async (request) => {
      const part = await request.file();
      if (!part) {
        throw new TransferError('a zip file is required', 'invalid-upload');
      }
      if (path.extname(part.filename ?? '').toLowerCase() !== '.zip') {
        throw new TransferError('only .zip files can be imported', 'invalid-upload');
      }
      const incoming = path.join(dirs.backupsDir, 'incoming');
      await fsp.mkdir(incoming, { recursive: true });
      const safe = path.basename(part.filename).replace(/[^A-Za-z0-9._-]/g, '_');
      const target = path.join(incoming, `${Date.now()}-${safe}`);
      await pipeline(part.file, fs.createWriteStream(target));
      if (part.file.truncated) {
        await fsp.rm(target, { force: true });
        throw new TransferError('the uploaded file is too large', 'too-large');
      }
      const stat = await fsp.stat(target);
      return { zipPath: target, name: part.filename, bytes: stat.size };
    }),
  );

  app.post(
    '/api/transfer/import/dry-run',
    guard(async (request) =>
      transfer().importBackup({ zipPath: request.body?.zipPath, dryRun: true }),
    ),
  );

  app.post(
    '/api/transfer/import',
    guard(async (request) =>
      transfer().importBackup({
        zipPath: request.body?.zipPath,
        confirmText: request.body?.confirmText,
      }),
    ),
  );
}
