import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite, readIfExists } from './atomic.js';
import { toPosix } from './paths.js';

export const CANONICAL_DIRS = ['system', 'departments', 'projects', 'personal'];

export const SKIP_DIRS = new Set([
  'graphify',
  '_template',
  '_trash',
  '_archived',
  '_attachments',
  '.obsidian',
  '.git',
  'node_modules',
]);

const HEADING_LIMIT = 30;

export function parseFrontmatter(text) {
  const result = { data: {}, body: text, hasFrontmatter: false };
  if (!text.startsWith('---')) {
    return result;
  }

  const end = text.indexOf('\n---', 3);
  if (end === -1) {
    return result;
  }

  const block = text.slice(3, end).trim();
  const body = text.slice(end + 4).replace(/^\r?\n/, '');
  const data = {};

  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const separator = line.indexOf(':');
    if (separator === -1) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();

    if (value.startsWith('[') && value.endsWith(']')) {
      const inner = value.slice(1, -1).trim();
      data[key] = inner
        ? inner.split(',').map((item) => item.trim().replace(/^["']|["']$/g, ''))
        : [];
      continue;
    }
    data[key] = value.replace(/^["']|["']$/g, '');
  }

  return { data, body, hasFrontmatter: true };
}

export function extractHeadings(body) {
  const headings = [];
  let title = '';
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      headings.push(line.slice(3).trim());
      if (headings.length >= HEADING_LIMIT) {
        break;
      }
    } else if (!title && line.startsWith('# ')) {
      title = line.slice(2).trim();
    }
  }
  return { title, headings };
}

function listMarkdownFiles(root, dir, output) {
  const absolute = path.join(root, dir);
  if (!fs.existsSync(absolute)) {
    return;
  }

  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) {
        continue;
      }
      listMarkdownFiles(root, rel, output);
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      output.push(rel);
    }
  }
}

export function directorySize(dir) {
  let total = 0;
  if (!fs.existsSync(dir)) {
    return total;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? directorySize(full) : fs.statSync(full).size;
  }
  return total;
}

// Editing one file should not re-read the whole memory tree. Entries are keyed
// by absolute path and reused while mtime and size are unchanged.
const FILE_CACHE = new Map();

function manifestFile(root, rel) {
  const absolute = path.join(root, rel);
  const stat = fs.statSync(absolute);
  const cached = FILE_CACHE.get(absolute);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.file;
  }

  const text = fs.readFileSync(absolute, 'utf8');
  const { data, body } = parseFrontmatter(text);
  const { title, headings } = extractHeadings(body);
  const file = {
    path: toPosix(rel),
    type: data.type || 'unknown',
    scope: data.scope || 'unknown',
    owner: data.owner || 'unknown',
    status: data.status || 'unknown',
    updated: data.updated || null,
    title: title || path.basename(rel, '.md'),
    lines: text.split(/\r?\n/).length,
    bytes: Buffer.byteLength(text, 'utf8'),
    headings,
  };
  FILE_CACHE.set(absolute, { mtimeMs: stat.mtimeMs, size: stat.size, file });
  return file;
}

/** Builds the manifest object. Pure read, does not write. */
export function buildManifest(root) {
  const paths = [];
  for (const dir of CANONICAL_DIRS) {
    listMarkdownFiles(root, dir, paths);
  }
  paths.sort();

  const files = paths.map((rel) => manifestFile(root, rel));

  const projects = files
    .filter((file) => file.path.startsWith('projects/'))
    .filter((file) => file.path.split('/').length === 3 && file.path.endsWith('/index.md'))
    .map((file) => ({
      slug: file.path.split('/')[1],
      title: file.title,
      status: file.status,
      updated: file.updated,
    }));

  const graphify = [];
  const projectsDir = path.join(root, 'projects');
  if (fs.existsSync(projectsDir)) {
    for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('_')) {
        continue;
      }
      const snapshotDir = path.join(projectsDir, entry.name, 'graphify');
      const metaPath = path.join(snapshotDir, 'meta.json');
      if (!fs.existsSync(metaPath)) {
        continue;
      }
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        graphify.push({
          project: entry.name,
          generatedAt: meta.generatedAt || null,
          nodes: meta.nodes || 0,
          edges: meta.edges || 0,
          sourceCommit: meta.sourceCommit || null,
          bytes: directorySize(snapshotDir),
        });
      } catch (error) {
        graphify.push({ project: entry.name, error: `invalid meta.json: ${error.message}` });
      }
    }
  }

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    files,
    projects,
    graphify,
    counts: {
      files: files.length,
      departments: new Set(
        files.filter((file) => file.path.startsWith('departments/')).map((file) => file.path.split('/')[1]),
      ).size,
      projects: projects.length,
    },
  };
}

/**
 * Regenerates system/map.json next to the manifest. The dynamic import keeps
 * map.js free to import this module for the shared frontmatter parser.
 */
async function refreshMap(root) {
  try {
    const { createMapService } = await import('./map.js');
    const graph = await createMapService({ memoryRoot: root }).memoryMap();
    await atomicWrite(
      path.join(root, 'system', 'map.json'),
      `${JSON.stringify(graph, null, 2)}\n`,
    );
  } catch {
    // The map is a read model; a failure must not block the manifest.
  }
}

/**
 * Builds and writes manifest.json atomically.
 * The file is only rewritten when its content changes, so repeated runs do not
 * leave the memory repository dirty just because the timestamp moved.
 */
export async function writeManifest(root) {
  const manifest = buildManifest(root);
  const target = path.join(root, 'manifest.json');
  const existing = await readIfExists(target);
  const mapFile = path.join(root, 'system', 'map.json');

  if (existing) {
    try {
      const previous = JSON.parse(existing);
      const same =
        JSON.stringify(previous.files) === JSON.stringify(manifest.files) &&
        JSON.stringify(previous.projects) === JSON.stringify(manifest.projects) &&
        JSON.stringify(previous.graphify) === JSON.stringify(manifest.graphify) &&
        JSON.stringify(previous.counts) === JSON.stringify(manifest.counts);
      if (same) {
        if (!fs.existsSync(mapFile)) {
          await refreshMap(root);
        }
        return previous;
      }
    } catch {
      // Unreadable manifest is rewritten.
    }
  }

  await atomicWrite(target, `${JSON.stringify(manifest, null, 2)}\n`);
  await refreshMap(root);
  return manifest;
}
