import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { isInside, resolveInside } from './paths.js';
import { writeManifest } from './manifest.js';

export class TransferError extends Error {
  constructor(message, code = 'transfer-error') {
    super(message);
    this.name = 'TransferError';
    this.code = code;
  }
}

const DEFAULT_LIMITS = {
  maxEntries: 10_000,
  maxTotalBytes: 1024 * 1024 * 1024,
  maxFileBytes: 200 * 1024 * 1024,
  maxManifestBytes: 10 * 1024 * 1024,
};

const EXPORT_DIRS = ['system', 'departments', 'projects', 'personal', 'data', 'tasks', '_archived', '.obsidian'];
const EXPORT_FILES = ['AGENTS.md', 'CLAUDE.md', 'README.md'];
const EXPORT_SKIP_DIRS = new Set(['.git', 'node_modules', 'inbox', 'proposals', 'backups', '_import', '.trash', 'cache']);
const EXPORT_SKIP_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

const IMPORT_DIRS = new Set(['system', 'departments', 'projects', 'personal', 'data', 'tasks', '_archived', '.obsidian']);
const IMPORT_FILES = new Set(['AGENTS.md', 'CLAUDE.md', 'README.md']);

function localStamp(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

async function sha256File(file) {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

async function listExportFiles(memoryRoot) {
  const files = [];

  async function walk(directory, relative) {
    let entries;
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        continue;
      }
      const nextRelative = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (EXPORT_SKIP_DIRS.has(entry.name)) {
          continue;
        }
        await walk(path.join(directory, entry.name), nextRelative);
      } else if (entry.isFile()) {
        if (EXPORT_SKIP_FILES.has(entry.name) || entry.name.endsWith('.tmp')) {
          continue;
        }
        if (relative === '.obsidian' && entry.name.startsWith('workspace')) {
          continue;
        }
        files.push(nextRelative);
      }
    }
  }

  for (const name of EXPORT_DIRS) {
    await walk(path.join(memoryRoot, name), name);
  }
  for (const name of EXPORT_FILES) {
    try {
      const stat = await fsp.stat(path.join(memoryRoot, name));
      if (stat.isFile()) {
        files.push(name);
      }
    } catch {
      // Optional file.
    }
  }

  return files.sort();
}

function countDirectories(files, prefix) {
  const names = new Set(
    files
      .filter((file) => file.startsWith(`${prefix}/`))
      .map((file) => file.split('/')[1])
      .filter(Boolean),
  );
  return names.size;
}

/** Normalises a zip entry name and rejects traversal or absolute paths. */
function safeEntryName(rawName) {
  const name = String(rawName ?? '').replace(/\\/g, '/');
  if (!name || name.includes('\0') || name.startsWith('/') || /^[A-Za-z]:/.test(name)) {
    throw new TransferError(`unsafe zip entry: ${rawName}`, 'unsafe-entry');
  }
  const parts = name.split('/');
  if (parts.some((part) => part === '..' || part === '.' || part === '')) {
    throw new TransferError(`unsafe zip entry: ${rawName}`, 'unsafe-entry');
  }
  return name;
}

function isImportable(name) {
  if (IMPORT_FILES.has(name)) {
    return true;
  }
  const [first, ...rest] = name.split('/');
  return IMPORT_DIRS.has(first) && rest.length > 0;
}

function isSymlink(entry) {
  const mode = (entry.externalFileAttributes >>> 16) & 0xffff;
  return (mode & 0xf000) === 0xa000;
}

function openZip(zipPath) {
  return new Promise((resolve, reject) => {
    yauzl.open(
      zipPath,
      { lazyEntries: true, autoClose: true, validateEntrySizes: true },
      (error, zip) => {
        if (error) {
          reject(new TransferError(`cannot open zip: ${error.message}`, 'invalid-zip'));
          return;
        }
        resolve(zip);
      },
    );
  });
}

function openEntryStream(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error) {
        reject(new TransferError(`cannot read zip entry: ${error.message}`, 'invalid-zip'));
        return;
      }
      resolve(stream);
    });
  });
}

async function readEntryBuffer(zip, entry, limit) {
  const stream = await openEntryStream(zip, entry);
  const chunks = [];
  let total = 0;
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > limit) {
      throw new TransferError('entry is too large to inspect', 'too-large');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function hashEntry(zip, entry) {
  const stream = await openEntryStream(zip, entry);
  const hash = createHash('sha256');
  await pipeline(stream, hash);
  return hash.digest('hex');
}

/** Walks the zip once and returns every file plus its hash. */
async function inspectZip(zipPath, limits) {
  const zip = await openZip(zipPath);
  const files = [];
  const seen = new Set();
  let manifest = null;
  let total = 0;

  await new Promise((resolve, reject) => {
    const fail = (error) => {
      try {
        zip.close();
      } catch {
        // Already closed.
      }
      reject(error);
    };

    zip.on('error', (error) =>
      fail(new TransferError(`cannot read zip: ${error.message}`, 'invalid-zip')),
    );
    zip.on('end', resolve);

    zip.on('entry', async (entry) => {
      try {
        if (entry.fileName.endsWith('/')) {
          zip.readEntry();
          return;
        }
        if (entry.generalPurposeBitFlag & 0x1) {
          throw new TransferError('encrypted entries are not supported', 'encrypted-entry');
        }
        if (isSymlink(entry)) {
          throw new TransferError(`symlink entry is not allowed: ${entry.fileName}`, 'unsafe-entry');
        }

        const name = safeEntryName(entry.fileName);
        if (name === 'manifest.json') {
          if (entry.uncompressedSize > limits.maxManifestBytes) {
            throw new TransferError('manifest is too large', 'too-large');
          }
          const buffer = await readEntryBuffer(zip, entry, limits.maxManifestBytes);
          try {
            manifest = JSON.parse(buffer.toString('utf8'));
          } catch {
            throw new TransferError('manifest.json is not valid JSON', 'invalid-manifest');
          }
          zip.readEntry();
          return;
        }

        if (!isImportable(name)) {
          throw new TransferError(`zip entry is not part of a memory backup: ${name}`, 'unsafe-entry');
        }
        if (seen.has(name)) {
          throw new TransferError(`duplicate zip entry: ${name}`, 'unsafe-entry');
        }
        if (entry.uncompressedSize > limits.maxFileBytes) {
          throw new TransferError(`file is too large: ${name}`, 'too-large');
        }
        total += entry.uncompressedSize;
        if (total > limits.maxTotalBytes) {
          throw new TransferError('backup is too large to import', 'too-large');
        }
        if (files.length >= limits.maxEntries) {
          throw new TransferError('backup has too many files', 'too-many-files');
        }

        seen.add(name);
        const sha256 = await hashEntry(zip, entry);
        files.push({ path: name, size: entry.uncompressedSize, sha256 });
        zip.readEntry();
      } catch (error) {
        fail(error);
      }
    });

    zip.readEntry();
  });

  if (!manifest || manifest.format !== 'reclastmem-backup' || manifest.version !== 1) {
    throw new TransferError('manifest.json is missing or has an unknown format', 'invalid-manifest');
  }
  if (!Array.isArray(manifest.files)) {
    throw new TransferError('manifest.json has no file list', 'invalid-manifest');
  }

  const declared = new Map();
  for (const item of manifest.files) {
    if (!item || typeof item.path !== 'string') {
      throw new TransferError('manifest contains an invalid file entry', 'invalid-manifest');
    }
    declared.set(item.path, item);
  }

  for (const file of files) {
    const item = declared.get(file.path);
    if (!item) {
      throw new TransferError(`file is not listed in the manifest: ${file.path}`, 'invalid-manifest');
    }
    if (item.sha256 !== file.sha256 || item.size !== file.size) {
      throw new TransferError(`checksum mismatch: ${file.path}`, 'checksum-mismatch');
    }
  }
  if (declared.size !== files.length) {
    throw new TransferError('the manifest lists files that are missing from the zip', 'invalid-manifest');
  }

  return { manifest, files };
}

export function createTransfer({
  memoryRoot,
  backupsDir,
  appVersion = '0.0.0',
  logger,
  now = () => new Date(),
  limits = {},
}) {
  const root = path.resolve(memoryRoot);
  const backupRoot = path.resolve(backupsDir);
  const effectiveLimits = { ...DEFAULT_LIMITS, ...limits };

  async function uniqueZipPath(prefix, stamp) {
    await fsp.mkdir(backupRoot, { recursive: true });
    let candidate = path.join(backupRoot, `${prefix}-${stamp}.zip`);
    let counter = 2;
    while (fs.existsSync(candidate)) {
      candidate = path.join(backupRoot, `${prefix}-${stamp}-${counter}.zip`);
      counter += 1;
    }
    return candidate;
  }

  async function exportBackup({ prefix = 'reclastmem-backup' } = {}) {
    const createdAt = now();
    const files = await listExportFiles(root);
    const entries = [];
    let total = 0;

    for (const relative of files) {
      const absolute = path.join(root, relative);
      const stat = await fsp.stat(absolute);
      const sha256 = await sha256File(absolute);
      entries.push({ path: relative, size: stat.size, sha256 });
      total += stat.size;
    }

    const counts = {
      files: entries.length,
      bytes: total,
      departments: countDirectories(files, 'departments'),
      projects: countDirectories(files, 'projects'),
      data: countDirectories(files, 'data'),
    };
    const manifest = {
      format: 'reclastmem-backup',
      version: 1,
      appVersion,
      createdAt: createdAt.toISOString(),
      counts,
      files: entries,
    };

    const zipPath = await uniqueZipPath(prefix, localStamp(createdAt));
    const zip = new yazl.ZipFile();
    for (const entry of entries) {
      zip.addFile(path.join(root, entry.path), entry.path, { mode: 0o100644 });
    }
    zip.addBuffer(Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'), 'manifest.json');
    zip.end();

    try {
      await pipeline(zip.outputStream, fs.createWriteStream(zipPath));
    } catch (error) {
      await fsp.rm(zipPath, { force: true });
      throw new TransferError(`cannot write backup: ${error.message}`, 'export-failed');
    }

    const stat = await fsp.stat(zipPath);
    logger?.info(`transfer: exported ${entries.length} files to ${zipPath}`);
    return { path: zipPath, bytes: stat.size, counts, createdAt: manifest.createdAt };
  }

  async function latestBackup() {
    try {
      const entries = await fsp.readdir(backupRoot, { withFileTypes: true });
      const files = [];
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.zip')) {
          continue;
        }
        const absolute = path.join(backupRoot, entry.name);
        const stat = await fsp.stat(absolute);
        files.push({ name: entry.name, path: absolute, bytes: stat.size, mtime: stat.mtime.toISOString() });
      }
      files.sort((left, right) => right.mtime.localeCompare(left.mtime));
      return files[0] ?? null;
    } catch {
      return null;
    }
  }

  function assertZipPath(zipPath) {
    if (typeof zipPath !== 'string' || zipPath.trim().length === 0) {
      throw new TransferError('a zip path is required', 'invalid-zip-path');
    }
    const resolved = path.resolve(zipPath);
    if (!isInside(backupRoot, resolved)) {
      throw new TransferError('the zip must live in the backup folder', 'invalid-zip-path');
    }
    if (path.extname(resolved).toLowerCase() !== '.zip') {
      throw new TransferError('only .zip files can be imported', 'invalid-zip-path');
    }
    return resolved;
  }

  async function planImport(zipPath) {
    const resolved = assertZipPath(zipPath);
    const { manifest, files } = await inspectZip(resolved, effectiveLimits);
    const added = [];
    const conflicts = [];
    const same = [];

    for (const file of files) {
      const target = resolveInside(root, file.path);
      let exists = false;
      try {
        const stat = await fsp.stat(target);
        exists = stat.isFile();
      } catch {
        exists = false;
      }
      if (!exists) {
        added.push(file);
      } else {
        const current = await sha256File(target);
        if (current === file.sha256) {
          same.push(file);
        } else {
          conflicts.push(file);
        }
      }
    }

    return { resolved, manifest, files, added, conflicts, same };
  }

  async function importBackup({ zipPath, dryRun = false, confirmText = '' }) {
    const plan = await planImport(zipPath);
    const counts = {
      added: plan.added.length,
      conflicts: plan.conflicts.length,
      same: plan.same.length,
      total: plan.files.length,
    };

    if (dryRun) {
      const sample = (items) => items.slice(0, 200).map((item) => item.path);
      return {
        dryRun: true,
        createdAt: plan.manifest.createdAt ?? null,
        appVersion: plan.manifest.appVersion ?? null,
        counts,
        added: sample(plan.added),
        conflicts: sample(plan.conflicts),
        same: sample(plan.same),
      };
    }

    if (confirmText !== 'RESTORE') {
      throw new TransferError('type RESTORE to confirm the import', 'confirm-required');
    }

    const backup = await exportBackup({ prefix: 'pre-import' });
    const stamp = localStamp(now());
    // Conflicts stay outside the memory repository: they are unreviewed data
    // and must never be picked up by "git add -A" before the user looks at them.
    const conflictDir = path.join(backupRoot, 'conflicts', stamp);
    const actions = new Map();
    for (const file of plan.added) {
      actions.set(file.path, { kind: 'added', target: resolveInside(root, file.path) });
    }
    for (const file of plan.conflicts) {
      actions.set(file.path, {
        kind: 'conflict',
        target: resolveInside(conflictDir, file.path),
      });
    }

    const zip = await openZip(plan.resolved);
    await new Promise((resolve, reject) => {
      const fail = (error) => {
        try {
          zip.close();
        } catch {
          // Already closed.
        }
        reject(error);
      };

      zip.on('error', (error) =>
        fail(new TransferError(`cannot read zip: ${error.message}`, 'invalid-zip')),
      );
      zip.on('end', resolve);

      zip.on('entry', async (entry) => {
        try {
          if (entry.fileName.endsWith('/')) {
            zip.readEntry();
            return;
          }
          const name = safeEntryName(entry.fileName);
          if (name === 'manifest.json') {
            zip.readEntry();
            return;
          }
          const action = actions.get(name);
          if (!action) {
            zip.readEntry();
            return;
          }

          const stream = await openEntryStream(zip, entry);
          await fsp.mkdir(path.dirname(action.target), { recursive: true });
          const temp = `${action.target}.${process.pid}.${Date.now()}.tmp`;
          try {
            await pipeline(stream, fs.createWriteStream(temp));
            await fsp.rename(temp, action.target);
          } catch (error) {
            await fsp.rm(temp, { force: true });
            throw new TransferError(`cannot write ${name}: ${error.message}`, 'import-failed');
          }
          zip.readEntry();
        } catch (error) {
          fail(error);
        }
      });

      zip.readEntry();
    });

    await writeManifest(root);
    logger?.info(
      `transfer: imported ${counts.added} files, ${counts.conflicts} conflicts kept in ${conflictDir}`,
    );

    return {
      dryRun: false,
      counts,
      backupPath: backup.path,
      conflictDir: counts.conflicts > 0 ? conflictDir : null,
    };
  }

  return { exportBackup, importBackup, planImport, latestBackup, assertZipPath };
}
