#!/usr/bin/env node
'use strict';

/**
 * Builds manifest.json for a RecLastMem memory root.
 * Dependency-free. Node 18+.
 *
 * Usage: node scripts/build-manifest.js [--root <path>] [--quiet]
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const CANONICAL_DIRS = ['system', 'departments', 'projects'];
const SKIP_DIRS = new Set([
  'graphify',
  '_template',
  '_trash',
  '_attachments',
  '.obsidian',
  '.git',
  'node_modules',
]);
const HEADING_LIMIT = 30;

function resolveRoot(argv) {
  const index = argv.indexOf('--root');
  if (index !== -1 && argv[index + 1]) {
    return path.resolve(argv[index + 1]);
  }
  if (process.env.RECLAST_MEMORY_ROOT) {
    return path.resolve(process.env.RECLAST_MEMORY_ROOT);
  }
  return path.join(os.homedir(), '.reclastmem');
}

function toPosix(value) {
  return value.split(path.sep).join('/');
}

function parseFrontmatter(text) {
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
    let value = line.slice(separator + 1).trim();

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

function extractHeadings(body) {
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
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.md')) {
      output.push(rel);
    }
  }
}

function directorySize(dir) {
  let total = 0;
  if (!fs.existsSync(dir)) {
    return total;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += directorySize(full);
    } else if (entry.isFile()) {
      total += fs.statSync(full).size;
    }
  }
  return total;
}

function build(root) {
  const files = [];
  const list = [];
  for (const dir of CANONICAL_DIRS) {
    listMarkdownFiles(root, dir, files);
  }
  files.sort();

  for (const rel of files) {
    const absolute = path.join(root, rel);
    const text = fs.readFileSync(absolute, 'utf8');
    const { data, body } = parseFrontmatter(text);
    const { title, headings } = extractHeadings(body);
    const lines = text.split(/\r?\n/).length;

    list.push({
      path: toPosix(rel),
      type: data.type || 'unknown',
      scope: data.scope || 'unknown',
      owner: data.owner || 'unknown',
      status: data.status || 'unknown',
      updated: data.updated || null,
      title: title || path.basename(rel, '.md'),
      lines,
      bytes: Buffer.byteLength(text, 'utf8'),
      headings,
    });
  }

  const projects = list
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
    files: list,
    projects,
    graphify,
    counts: {
      files: list.length,
      departments: new Set(
        list.filter((f) => f.path.startsWith('departments/')).map((f) => f.path.split('/')[1]),
      ).size,
      projects: projects.length,
    },
  };
}

function main() {
  const argv = process.argv.slice(2);
  const root = resolveRoot(argv);

  if (!fs.existsSync(root)) {
    console.error(`Memory root not found: ${root}`);
    process.exit(2);
  }

  const manifest = build(root);
  const target = path.join(root, 'manifest.json');
  const temp = `${target}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, target);

  if (!argv.includes('--quiet')) {
    console.log(
      `manifest.json written: ${manifest.counts.files} files, ` +
        `${manifest.counts.departments} departments, ${manifest.counts.projects} projects`,
    );
  }
}

main();
