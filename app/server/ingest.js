import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from './atomic.js';
import { parseJson } from './json.js';
import { decodeBuffer } from './data/detect.js';
import { isInside, resolveInside } from './paths.js';
import { assertNoSecrets, findSecrets } from './secrets.js';

export class IngestError extends Error {
  constructor(message, code = 'ingest-error') {
    super(message);
    this.name = 'IngestError';
    this.code = code;
  }
}

const MAX_FILES = 5000;
const MAX_TOTAL_BYTES = 500 * 1024 * 1024;
const MAX_FILE_BYTES = 200 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set(['.md', '.txt']);
const DATA_EXTENSIONS = new Set(['.csv', '.json', '.jsonl']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp']);
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.obsidian',
  '.idea',
  '.vscode',
  'graphify-out',
  'release',
  'dist',
  '.build',
  'vendor',
]);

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

function slug(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function batchName(value) {
  if (!/^[A-Za-z0-9._-]+$/.test(String(value ?? ''))) {
    throw new IngestError('invalid batch name', 'invalid-batch');
  }
  return value;
}

async function sha256File(file) {
  const hash = createHash('sha256');
  await new Promise((resolve, reject) => {
    const stream = createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', resolve);
    stream.on('error', reject);
  });
  return hash.digest('hex');
}

export function createIngestService({
  memoryRoot,
  dataService,
  backupsDir,
  logger,
  now = () => new Date(),
}) {
  const root = path.join(memoryRoot, '_import');
  const archiveRoot = path.join(backupsDir ?? path.join(memoryRoot, '_archived'), 'imports');

  async function uniqueBatch(base) {
    let candidate = base;
    let counter = 2;
    while (true) {
      try {
        await fsp.access(path.join(root, candidate));
        candidate = `${base}-${counter}`;
        counter += 1;
      } catch {
        return candidate;
      }
    }
  }

  async function scan({ sourcePath, name } = {}) {
    if (typeof sourcePath !== 'string' || sourcePath.trim().length === 0) {
      throw new IngestError('a source folder is required', 'invalid-source');
    }
    const source = path.resolve(sourcePath);
    const stat = await fsp.stat(source).catch(() => null);
    if (!stat || !stat.isDirectory()) {
      throw new IngestError('source folder not found', 'invalid-source');
    }
    if (isInside(memoryRoot, source)) {
      throw new IngestError('choose a folder outside the memory root', 'invalid-source');
    }

    const label = slug(name || path.basename(source)) || 'import';
    const batch = await uniqueBatch(`${localStamp(now())}-${label}`);
    const directory = path.join(root, batch);
    await fsp.mkdir(directory, { recursive: true });

    const files = [];
    let total = 0;

    async function walk(current, relative) {
      const entries = await fsp.readdir(current, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isSymbolicLink()) {
          continue;
        }
        const nextRelative = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.git')) {
            continue;
          }
          await walk(path.join(current, entry.name), nextRelative);
          continue;
        }
        if (!entry.isFile()) {
          continue;
        }
        const extension = path.extname(entry.name).toLowerCase();
        const kind = TEXT_EXTENSIONS.has(extension)
          ? 'text'
          : DATA_EXTENSIONS.has(extension)
            ? 'data'
            : IMAGE_EXTENSIONS.has(extension)
              ? 'image'
              : null;
        if (!kind || entry.name === 'manifest.json') {
          continue;
        }

        const absolute = path.join(current, entry.name);
        const info = await fsp.stat(absolute);
        if (info.size > MAX_FILE_BYTES) {
          throw new IngestError(`file is too large: ${nextRelative}`, 'too-large');
        }
        total += info.size;
        if (total > MAX_TOTAL_BYTES) {
          throw new IngestError('the source folder is too large to import', 'too-large');
        }
        if (files.length >= MAX_FILES) {
          throw new IngestError('the source folder has too many files', 'too-many-files');
        }

        const target = path.join(directory, nextRelative);
        if (!isInside(directory, target)) {
          throw new IngestError(`unsafe path: ${nextRelative}`, 'unsafe-entry');
        }
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await fsp.copyFile(absolute, target);

        let quarantine = false;
        let findings = [];
        // Binary images would only produce noise in a text secret scan.
        if (kind !== 'image' && info.size <= 5 * 1024 * 1024) {
          const buffer = await fsp.readFile(absolute);
          const decoded = decodeBuffer(buffer);
          findings = findSecrets(decoded.text);
          quarantine = findings.length > 0;
        }

        files.push({
          path: nextRelative,
          size: info.size,
          sha256: await sha256File(absolute),
          kind,
          personal:
            /^(about-me|profile|kisisel|kişisel)\.md$/i.test(entry.name) ||
            /about-me/i.test(nextRelative),
          quarantine,
          findings: findings.map((finding) => ({
            code: finding.code,
            severity: finding.severity,
            label: finding.label,
          })),
        });
      }
    }

    await walk(source, '');

    const fingerprint = createHash('sha256')
      .update(files.map((file) => `${file.path}:${file.sha256}`).sort().join('\n'))
      .digest('hex');

    const existing = await fsp.readdir(root, { withFileTypes: true }).catch(() => []);
    for (const entry of existing) {
      if (!entry.isDirectory() || entry.name === batch) {
        continue;
      }
      try {
        const previous = parseJson(
          await fsp.readFile(path.join(root, entry.name, 'manifest.json'), 'utf8'),
          'manifest.json',
        );
        if (previous.fingerprint === fingerprint) {
          await fsp.rm(directory, { recursive: true, force: true });
          return {
            ...previous,
            directory: path.join(root, entry.name),
            duplicate: true,
          };
        }
      } catch {
        // Ignore incomplete or old manifests.
      }
    }

    const manifest = {
      batch,
      source,
      fingerprint,
      createdAt: now().toISOString(),
      counts: {
        files: files.length,
        text: files.filter((file) => file.kind === 'text').length,
        data: files.filter((file) => file.kind === 'data').length,
        images: files.filter((file) => file.kind === 'image').length,
        quarantine: files.filter((file) => file.quarantine).length,
        personal: files.filter((file) => file.personal).length,
        bytes: total,
      },
      files,
    };
    await atomicWrite(path.join(directory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    logger?.info(`ingest: staged ${files.length} files from ${source} as ${batch}`);
    return { ...manifest, directory };
  }

  async function list() {
    let entries;
    try {
      entries = await fsp.readdir(root, { withFileTypes: true });
    } catch {
      return { batches: [] };
    }
    const batches = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      try {
        const manifest = parseJson(
          await fsp.readFile(path.join(root, entry.name, 'manifest.json'), 'utf8'),
          'manifest.json',
        );
        let progress = null;
        try {
          const parsed = parseJson(
            await fsp.readFile(path.join(root, entry.name, 'progress.json'), 'utf8'),
            'progress.json',
          );
          const total = (manifest.files ?? []).filter((file) => !file.quarantine).length;
          progress = {
            done: Array.isArray(parsed.done) ? parsed.done.length : 0,
            noChange: Array.isArray(parsed.noChange) ? parsed.noChange.length : 0,
            failed: parsed.failed && typeof parsed.failed === 'object'
              ? Object.keys(parsed.failed).length
              : 0,
            total,
          };
        } catch {
          progress = null;
        }
        batches.push({
          batch: entry.name,
          source: manifest.source,
          createdAt: manifest.createdAt,
          counts: manifest.counts,
          progress,
        });
      } catch {
        // Ignore incomplete staging folders.
      }
    }
    batches.sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
    return { batches };
  }

  async function manifest(batch) {
    const name = batchName(batch);
    try {
      return parseJson(
        await fsp.readFile(path.join(root, name, 'manifest.json'), 'utf8'),
        'manifest.json',
      );
    } catch {
      throw new IngestError('staging batch not found', 'batch-not-found');
    }
  }

  async function agentManifest(batch) {
    const current = await manifest(batch);
    return {
      ...current,
      files: current.files.filter((file) => !file.quarantine),
    };
  }

  function withImportMeta(content, source, date) {
    const meta = [
      'source: import',
      `importedAt: ${date.toISOString()}`,
      `importedFrom: ${path.basename(source)}`,
    ].join('\n');
    if (content.startsWith('---')) {
      const end = content.indexOf('\n---', 3);
      if (end !== -1) {
        return `${content.slice(0, end)}\n${meta}${content.slice(end)}`;
      }
    }
    return `---\n${meta}\n---\n\n${content}`;
  }

  async function findSimilar(relativeTarget) {
    const base = path.basename(relativeTarget, '.md').toLowerCase();
    const roots = ['departments', 'projects', 'system', 'personal'];
    for (const dir of roots) {
      const start = path.join(memoryRoot, dir);
      if (!existsSync(start)) {
        continue;
      }
      const stack = [start];
      while (stack.length > 0) {
        const current = stack.pop();
        for (const entry of await fsp.readdir(current, { withFileTypes: true })) {
          if (entry.name.startsWith('_') || entry.name === 'graphify') {
            continue;
          }
          const absolute = path.join(current, entry.name);
          if (entry.isDirectory()) {
            stack.push(absolute);
          } else if (entry.name.toLowerCase().endsWith('.md')) {
            const rel = path.relative(memoryRoot, absolute).replace(/\\/g, '/');
            if (rel !== relativeTarget && path.basename(entry.name, '.md').toLowerCase() === base) {
              return rel;
            }
          }
        }
      }
    }
    return null;
  }

  async function place({ batch, file, target }) {
    const name = batchName(batch);
    const current = await manifest(name);
    const entry = current.files.find((item) => item.path === file);
    if (!entry) {
      throw new IngestError('file is not in this staging batch', 'file-not-found');
    }
    if (entry.kind !== 'text') {
      throw new IngestError('only text files can be placed directly', 'invalid-file');
    }
    if (entry.quarantine) {
      throw new IngestError('this file is quarantined because it looks like it contains secrets', 'quarantined');
    }

    const relative = String(target ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!relative.endsWith('.md') || !/^(departments|projects|system|personal)\//.test(relative)) {
      throw new IngestError(
        'target must be a .md file under departments/, projects/, system/ or personal/',
        'invalid-target',
      );
    }
    const absolute = resolveInside(memoryRoot, relative);
    if (existsSync(absolute)) {
      throw new IngestError('the target already exists; use the agent proposal flow', 'target-exists');
    }
    const similar = await findSimilar(relative);
    if (similar) {
      throw new IngestError(`a similar file exists: ${similar}; use the agent proposal flow`, 'similar-exists');
    }

    const content = await fsp.readFile(path.join(root, name, entry.path), 'utf8');
    assertNoSecrets(content, entry.path);
    await fsp.mkdir(path.dirname(absolute), { recursive: true });
    await atomicWrite(absolute, withImportMeta(content, current.source, now()));
    entry.placedAt = now().toISOString();
    entry.placedPath = relative;
    await atomicWrite(
      path.join(root, name, 'manifest.json'),
      `${JSON.stringify(current, null, 2)}\n`,
    );
    return { placed: true, path: relative };
  }

  async function importData({ batch, file, id }) {
    const name = batchName(batch);
    const current = await manifest(name);
    const entry = current.files.find((item) => item.path === file);
    if (!entry) {
      throw new IngestError('file is not in this staging batch', 'file-not-found');
    }
    if (entry.kind !== 'data') {
      throw new IngestError('only CSV, JSON and JSONL files can become datasets', 'invalid-file');
    }
    if (entry.quarantine) {
      throw new IngestError('this file is quarantined because it looks like it contains secrets', 'quarantined');
    }
    const sourcePath = path.join(root, name, entry.path);
    const base = path.basename(entry.path, path.extname(entry.path));
    const datasetId = id || slug(base) || `dataset-${Date.now()}`;
    const dataset = await dataService.createFromPath({
      id: datasetId,
      name: base,
      fileName: entry.path,
      sourcePath,
    });
    entry.importedDataset = dataset.id;
    await atomicWrite(
      path.join(root, name, 'manifest.json'),
      `${JSON.stringify(current, null, 2)}\n`,
    );
    return dataset;
  }

  /**
   * Copies an imported image into data/assets/<batch>/<path> so markdown can
   * reference it with a stable memory-relative path. Images are not datasets.
   */
  async function importImage({ batch, file }) {
    const name = batchName(batch);
    const current = await manifest(name);
    const entry = current.files.find((item) => item.path === file);
    if (!entry) {
      throw new IngestError('file is not in this staging batch', 'file-not-found');
    }
    if (entry.kind !== 'image') {
      throw new IngestError('only image files can be stored as assets', 'invalid-file');
    }
    const source = resolveInside(path.join(root, name), entry.path);
    const relative = `data/assets/${name}/${entry.path.replace(/\\/g, '/')}`;
    const target = resolveInside(memoryRoot, relative);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.copyFile(source, target);
    entry.importedAsset = relative;
    await atomicWrite(
      path.join(root, name, 'manifest.json'),
      `${JSON.stringify(current, null, 2)}\n`,
    );
    return { path: relative };
  }

  async function clear(batch) {
    const name = batchName(batch);
    const source = path.join(root, name);
    try {
      await fsp.access(source);
    } catch {
      throw new IngestError('staging batch not found', 'batch-not-found');
    }
    await fsp.mkdir(archiveRoot, { recursive: true });
    let target = path.join(archiveRoot, name);
    let counter = 2;
    while (true) {
      try {
        await fsp.access(target);
        target = path.join(archiveRoot, `${name}-${counter}`);
        counter += 1;
      } catch {
        break;
      }
    }
    await fsp.rename(source, target);
    return { cleared: true, archivedTo: target };
  }

  return { scan, list, manifest, agentManifest, importData, importImage, place, clear, root };
}
