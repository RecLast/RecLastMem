import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite, readIfExists } from './atomic.js';
import { toPosix } from './paths.js';

export const CANONICAL_DIRS = ['system', 'departments', 'projects'];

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

/** Builds the manifest object. Pure read, does not write. */
export function buildManifest(root) {
  const paths = [];
  for (const dir of CANONICAL_DIRS) {
    listMarkdownFiles(root, dir, paths);
  }
  paths.sort();

  const files = paths.map((rel) => {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    const { data, body } = parseFrontmatter(text);
    const { title, headings } = extractHeadings(body);

    return {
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
  });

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
 * Builds and writes manifest.json atomically.
 * The file is only rewritten when its content changes, so repeated runs do not
 * leave the memory repository dirty just because the timestamp moved.
 */
export async function writeManifest(root) {
  const manifest = buildManifest(root);
  const target = path.join(root, 'manifest.json');
  const existing = await readIfExists(target);

  if (existing) {
    try {
      const previous = JSON.parse(existing);
      const same =
        JSON.stringify(previous.files) === JSON.stringify(manifest.files) &&
        JSON.stringify(previous.projects) === JSON.stringify(manifest.projects) &&
        JSON.stringify(previous.graphify) === JSON.stringify(manifest.graphify) &&
        JSON.stringify(previous.counts) === JSON.stringify(manifest.counts);
      if (same) {
        return previous;
      }
    } catch {
      // Unreadable manifest is rewritten.
    }
  }

  await atomicWrite(target, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
