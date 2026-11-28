import fs from 'node:fs';
import path from 'node:path';
import { findSecretPatterns } from '../shared/secret-patterns.js';
import { parseJson } from './json.js';
import { parseFrontmatter } from './manifest.js';
import { directorySize } from './manifest.js';

export const CANONICAL_DIRS = ['system', 'departments', 'projects'];

const SKIP_DIRS = new Set([
  'graphify',
  '_template',
  '_trash',
  '_attachments',
  '.obsidian',
  '.git',
  'node_modules',
]);

const REQUIRED_KEYS = ['type', 'scope', 'owner', 'status', 'updated'];
const FALLBACK_SETTINGS = { maxFileLines: 200, snapshotMaxMb: 50, inboxMaxLines: 500 };

function readSettings(root) {
  const file = path.join(root, 'system', 'settings.json');
  if (!fs.existsSync(file)) {
    return FALLBACK_SETTINGS;
  }
  try {
    const parsed = parseJson(fs.readFileSync(file, 'utf8'), file);
    return {
      maxFileLines: parsed.distill?.maxFileLines ?? FALLBACK_SETTINGS.maxFileLines,
      snapshotMaxMb: parsed.graphify?.snapshotMaxMb ?? FALLBACK_SETTINGS.snapshotMaxMb,
      inboxMaxLines: FALLBACK_SETTINGS.inboxMaxLines,
    };
  } catch {
    return FALLBACK_SETTINGS;
  }
}

function walk(root, dir, output) {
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
      walk(root, rel, output);
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      output.push(rel);
    }
  }
}

/**
 * Structural checks for a memory root.
 * @returns {{summary: {files: number, errors: number, warnings: number}, issues: object[]}}
 */
export function runHealthCheck(root) {
  const settings = readSettings(root);
  const issues = [];
  const files = [];

  for (const dir of CANONICAL_DIRS) {
    walk(root, dir, files);
  }

  const knownPaths = new Set();
  const knownNames = new Set();
  for (const rel of files) {
    const noExt = rel.replace(/\.md$/, '');
    knownPaths.add(noExt);
    knownNames.add(path.basename(noExt));
  }

  for (const rel of files) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    const lines = text.split(/\r?\n/).length;

    if (lines > settings.maxFileLines) {
      issues.push({
        severity: 'warning',
        code: 'file-too-long',
        file: rel,
        message: `${lines} lines (limit ${settings.maxFileLines}); consider splitting`,
      });
    }

    const { hasFrontmatter, data } = parseFrontmatter(text);
    if (!hasFrontmatter) {
      issues.push({
        severity: 'error',
        code: 'missing-frontmatter',
        file: rel,
        message: 'canonical file has no frontmatter block',
      });
    } else {
      const missing = REQUIRED_KEYS.filter((key) => data[key] === undefined || data[key] === '');
      if (missing.length > 0) {
        issues.push({
          severity: 'error',
          code: 'invalid-frontmatter',
          file: rel,
          message: `missing keys: ${missing.join(', ')}`,
        });
      }
    }

    for (const finding of findSecretPatterns(text)) {
      issues.push({
        severity: finding.severity,
        code: 'secret-suspected',
        file: rel,
        message: `pattern matched: ${finding.code}`,
      });
    }

    const wikiRegex = /\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g;
    for (const match of text.matchAll(wikiRegex)) {
      const target = match[1].trim();
      if (!target) {
        continue;
      }
      const exists = target.includes('/')
        ? knownPaths.has(target.replace(/\.md$/, ''))
        : knownNames.has(target);
      if (!exists) {
        issues.push({
          severity: 'warning',
          code: 'broken-wikilink',
          file: rel,
          message: `unresolved link: [[${target}]]`,
        });
      }
    }

    const linkRegex = /\[[^\]]*\]\((?!https?:|mailto:|#)([^)]+\.md)(?:#[^)]*)?\)/g;
    for (const match of text.matchAll(linkRegex)) {
      const target = decodeURIComponent(match[1]);
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), target));
      if (!fs.existsSync(path.join(root, resolved))) {
        issues.push({
          severity: 'warning',
          code: 'broken-relative-link',
          file: rel,
          message: `missing file: ${target}`,
        });
      }
    }
  }

  const inboxDir = path.join(root, 'inbox');
  if (fs.existsSync(inboxDir)) {
    for (const entry of fs.readdirSync(inboxDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) {
        continue;
      }
      const rel = `inbox/${entry.name}`;
      const lines = fs.readFileSync(path.join(root, rel), 'utf8').split(/\r?\n/).length;
      if (lines > settings.inboxMaxLines) {
        issues.push({
          severity: 'warning',
          code: 'inbox-too-large',
          file: rel,
          message: `${lines} lines; distill it`,
        });
      }
    }
  }

  const projectsDir = path.join(root, 'projects');
  if (fs.existsSync(projectsDir)) {
    for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('_')) {
        continue;
      }
      const bytes = directorySize(path.join(projectsDir, entry.name, 'graphify'));
      if (bytes > settings.snapshotMaxMb * 1024 * 1024) {
        issues.push({
          severity: 'warning',
          code: 'graphify-snapshot-too-large',
          file: `projects/${entry.name}/graphify`,
          message: `${(bytes / 1024 / 1024).toFixed(1)} MB (limit ${settings.snapshotMaxMb} MB)`,
        });
      }
    }
  }

  return {
    summary: {
      files: files.length,
      errors: issues.filter((issue) => issue.severity === 'error').length,
      warnings: issues.filter((issue) => issue.severity === 'warning').length,
    },
    issues,
  };
}
