#!/usr/bin/env node
/**
 * Synthetic scale check: 300 canonical files and 60 daily notes.
 * Reports manifest time, index payload size and search time.
 *
 * Usage: node scripts/bench.js
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runHealthCheck } from '../app/server/health.js';
import { writeManifest } from '../app/server/manifest.js';
import { createMemoryService } from '../app/server/memory-tools.js';

const repoRoot = path.resolve(import.meta.dirname, '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-bench-'));

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

const frontmatter = (type, scope, owner) => `---
type: ${type}
scope: ${scope}
owner: ${owner}
status: active
updated: 2026-11-28
depends_on: []
tags: [bench]
---
`;

try {
  fs.cpSync(path.join(repoRoot, 'base'), root, { recursive: true });
  fs.mkdirSync(path.join(root, 'projects'), { recursive: true });
  fs.mkdirSync(path.join(root, 'inbox'), { recursive: true });

  for (let project = 1; project <= 20; project += 1) {
    const slug = `project-${project}`;
    write(
      path.join(root, 'projects', slug, 'index.md'),
      `${frontmatter('index', 'project', slug)}\n# Project ${project}\n\n## Goal\nSynthetic.\n`,
    );
    for (let file = 1; file <= 14; file += 1) {
      const heading = `## Decision ${file}`;
      write(
        path.join(root, 'projects', slug, `notes-${file}.md`),
        `${frontmatter('decisions', 'project', slug)}\n# Notes ${file}\n\n${heading}\n- Fact ${file} for ${slug}.\n`,
      );
    }
  }

  for (let day = 1; day <= 60; day += 1) {
    const date = `2026-${String(Math.floor((day - 1) / 30) + 1).padStart(2, '0')}-${String(((day - 1) % 30) + 1).padStart(2, '0')}`;
    const entries = Array.from(
      { length: 8 },
      (_, index) => `### ${String(9 + index).padStart(2, '0')}:00 | cursor | project-1\n- Note ${index}\n`,
    ).join('\n');
    write(path.join(root, 'inbox', `${date}.md`), entries);
  }

  const startManifest = performance.now();
  const manifest = await writeManifest(root);
  const manifestMs = performance.now() - startManifest;

  const service = createMemoryService({ memoryRoot: root });
  const startIndex = performance.now();
  const index = await service.getIndex();
  const indexMs = performance.now() - startIndex;
  const indexBytes = Buffer.byteLength(
    [index.agents, index.index, JSON.stringify(index.projects)].join('\n'),
    'utf8',
  );

  const startSearch = performance.now();
  const search = await service.search({ query: 'Fact 7', limit: 20 });
  const searchMs = performance.now() - startSearch;

  const startHealth = performance.now();
  const health = runHealthCheck(root);
  const healthMs = performance.now() - startHealth;

  console.log(`files: ${manifest.counts.files}, projects: ${manifest.counts.projects}`);
  console.log(`manifest: ${manifestMs.toFixed(0)} ms`);
  console.log(`memory_index payload: ${(indexBytes / 1024).toFixed(1)} KB (~${Math.round(indexBytes / 4)} tokens)`);
  console.log(`index read: ${indexMs.toFixed(0)} ms`);
  console.log(`search: ${searchMs.toFixed(0)} ms (${search.count} hits)`);
  console.log(`health: ${healthMs.toFixed(0)} ms (${health.summary.errors} errors, ${health.summary.warnings} warnings)`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
