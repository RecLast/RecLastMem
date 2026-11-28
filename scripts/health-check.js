#!/usr/bin/env node
'use strict';

/**
 * Checks a RecLastMem memory root for structural problems.
 * Dependency-free. Node 18+.
 *
 * Usage: node scripts/health-check.js [--root <path>] [--json] [--quiet]
 * Exit codes: 0 = no errors, 1 = errors found, 2 = cannot run.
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
const REQUIRED_KEYS = ['type', 'scope', 'owner', 'status', 'updated'];

const SECRET_PATTERNS = [
  { code: 'private-key', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { code: 'aws-key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { code: 'github-token', regex: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
  { code: 'slack-token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { code: 'iban-tr', regex: /\bTR\d{24}\b/ },
  { code: 'password-assignment', regex: /\b(password|passwd|pwd)\s*[:=]\s*(?!\*{3,})\S{3,}/i },
];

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

function readSettings(root) {
  const defaults = { maxFileLines: 200, snapshotMaxMb: 50, inboxMaxLines: 500 };
  const file = path.join(root, 'system', 'settings.json');
  if (!fs.existsSync(file)) {
    return defaults;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      maxFileLines: parsed.distill?.maxFileLines || defaults.maxFileLines,
      snapshotMaxMb: parsed.graphify?.snapshotMaxMb || defaults.snapshotMaxMb,
      inboxMaxLines: defaults.inboxMaxLines,
    };
  } catch {
    return defaults;
  }
}

function walk(root, dir, output, skipSet) {
  const absolute = path.join(root, dir);
  if (!fs.existsSync(absolute)) {
    return;
  }
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (skipSet.has(entry.name)) {
        continue;
      }
      walk(root, rel, output, skipSet);
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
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
    total += entry.isDirectory() ? directorySize(full) : fs.statSync(full).size;
  }
  return total;
}

function stripAnchor(target) {
  return target.split('#')[0].split('|')[0].trim();
}

function check(root) {
  const settings = readSettings(root);
  const issues = [];
  const files = [];

  for (const dir of CANONICAL_DIRS) {
    walk(root, dir, files, SKIP_DIRS);
  }

  const knownPaths = new Set();
  const knownNames = new Set();
  for (const rel of files) {
    const noExt = rel.replace(/\.md$/, '');
    knownPaths.add(noExt);
    knownNames.add(path.basename(noExt));
  }

  for (const rel of files) {
    const absolute = path.join(root, rel);
    const text = fs.readFileSync(absolute, 'utf8');
    const lines = text.split(/\r?\n/).length;

    if (lines > settings.maxFileLines) {
      issues.push({
        severity: 'warning',
        code: 'file-too-long',
        file: rel,
        message: `${lines} lines (limit ${settings.maxFileLines}); consider splitting`,
      });
    }

    if (!text.startsWith('---')) {
      issues.push({
        severity: 'error',
        code: 'missing-frontmatter',
        file: rel,
        message: 'canonical file has no frontmatter block',
      });
    } else {
      const end = text.indexOf('\n---', 3);
      if (end === -1) {
        issues.push({
          severity: 'error',
          code: 'invalid-frontmatter',
          file: rel,
          message: 'frontmatter block is not closed',
        });
      } else {
        const block = text.slice(3, end);
        const missing = REQUIRED_KEYS.filter(
          (key) => !new RegExp(`^${key}\\s*:`, 'm').test(block),
        );
        if (missing.length) {
          issues.push({
            severity: 'error',
            code: 'invalid-frontmatter',
            file: rel,
            message: `missing keys: ${missing.join(', ')}`,
          });
        }
      }
    }

    for (const pattern of SECRET_PATTERNS) {
      if (pattern.regex.test(text)) {
        issues.push({
          severity: 'error',
          code: 'secret-suspected',
          file: rel,
          message: `pattern matched: ${pattern.code}`,
        });
      }
    }

    const wikiRegex = /\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g;
    for (const match of text.matchAll(wikiRegex)) {
      const target = stripAnchor(match[1]);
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
      const snapshotDir = path.join(projectsDir, entry.name, 'graphify');
      const bytes = directorySize(snapshotDir);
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

  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const warnings = issues.filter((issue) => issue.severity === 'warning').length;

  return {
    summary: { files: files.length, errors, warnings },
    issues,
  };
}

function main() {
  const argv = process.argv.slice(2);
  const root = resolveRoot(argv);

  if (!fs.existsSync(root)) {
    console.error(`Memory root not found: ${root}`);
    process.exit(2);
  }

  const report = check(root);

  if (argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else if (!argv.includes('--quiet')) {
    for (const issue of report.issues) {
      console.log(`${issue.severity.toUpperCase().padEnd(7)} ${issue.file} — ${issue.message} (${issue.code})`);
    }
    console.log(
      `\n${report.summary.files} files, ${report.summary.errors} errors, ${report.summary.warnings} warnings`,
    );
  }

  process.exit(report.summary.errors > 0 ? 1 : 0);
}

main();
