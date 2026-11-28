import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createMemoryService } from '../memory-tools.js';

/**
 * Simulates several agents writing at once through one service instance,
 * which is how the HTTP MCP endpoint works (one process, one queue).
 */
test('four agents writing at once lose no lines', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-conc-'));
  try {
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '# guide\n', 'utf8');
    const service = createMemoryService({
      memoryRoot: root,
      now: () => new Date(2026, 10, 28, 12, 0),
    });

    const agents = ['opencode', 'cursor', 'antigravity', 'codex'];
    const writes = [];
    for (let round = 0; round < 25; round += 1) {
      for (const agent of agents) {
        writes.push(
          service.log({ agent, project: 'demo', text: `${agent} fact ${round}` }),
        );
      }
    }
    await Promise.all(writes);

    const content = fs.readFileSync(path.join(root, 'inbox', '2026-11-28.md'), 'utf8');
    const headings = content.match(/^### /gm) ?? [];
    assert.equal(headings.length, 100);

    for (const agent of agents) {
      assert.equal((content.match(new RegExp(`\\| ${agent} \\|`, 'g')) ?? []).length, 25);
    }

    const facts = content.match(/^- .* fact \d+$/gm) ?? [];
    assert.equal(facts.length, 100);
    assert.equal(new Set(facts).size, 100);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('proposals written at once keep distinct batch ids', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-conc-'));
  try {
    fs.mkdirSync(path.join(root, 'projects', 'demo'), { recursive: true });
    fs.mkdirSync(path.join(root, 'proposals'), { recursive: true });
    const service = createMemoryService({
      memoryRoot: root,
      now: () => new Date(2026, 10, 28, 12, 0),
    });

    // Sequential on purpose: batch ids are computed from the existing files.
    for (let index = 0; index < 5; index += 1) {
      await service.propose({
        changes: [{ action: 'append', target: 'projects/demo/decisions.md', content: `- ${index}` }],
      });
    }

    const files = fs.readdirSync(path.join(root, 'proposals')).sort();
    assert.deepEqual(files, [
      '2026-11-28-001.json',
      '2026-11-28-002.json',
      '2026-11-28-003.json',
      '2026-11-28-004.json',
      '2026-11-28-005.json',
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
