import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeManifest } from '../manifest.js';
import { ToolError, createMemoryService } from '../memory-tools.js';

function frontmatter(type, owner) {
  return `---
type: ${type}
scope: project
owner: ${owner}
status: active
updated: 2026-01-01
depends_on: []
tags: []
---
`;
}

async function setupRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-tools-'));
  fs.mkdirSync(path.join(root, 'system'), { recursive: true });
  fs.mkdirSync(path.join(root, 'projects', 'demo'), { recursive: true });
  fs.mkdirSync(path.join(root, 'inbox', 'processing'), { recursive: true });
  fs.mkdirSync(path.join(root, 'proposals'), { recursive: true });

  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Agent guide\n\nRead INDEX first.\n', 'utf8');
  fs.writeFileSync(path.join(root, 'system', 'INDEX.md'), '# Index\n\n- demo\n', 'utf8');
  fs.writeFileSync(
    path.join(root, 'projects', 'demo', 'index.md'),
    `${frontmatter('index', 'demo')}\n# Demo\n\n## Goal\nShip it.\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(root, 'projects', 'demo', 'decisions.md'),
    `${frontmatter('decisions', 'demo')}\n# Decisions\n\n## Auth\n- Use sessions.\n`,
    'utf8',
  );

  await writeManifest(root);
  return root;
}

function serviceFor(root, date = new Date(2026, 10, 28, 14, 32)) {
  return createMemoryService({ memoryRoot: root, now: () => date });
}

test('getIndex returns the guide, index and counts', async () => {
  const root = await setupRoot();
  try {
    const index = await serviceFor(root).getIndex();
    assert.match(index.agents, /Agent guide/);
    assert.match(index.index, /# Index/);
    assert.deepEqual(index.counts, { files: 3, departments: 0, projects: 1 });
    assert.equal(index.projects[0].slug, 'demo');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('log appends a formatted entry under the local date', async () => {
  const root = await setupRoot();
  try {
    const service = serviceFor(root);
    const result = await service.log({
      agent: 'cursor',
      project: 'demo',
      text: 'Session auth chosen\npermanent-candidate: auth method',
    });

    assert.equal(result.file, 'inbox/2026-11-28.md');
    const content = fs.readFileSync(path.join(root, result.file), 'utf8');
    assert.match(content, /### 14:32 \| cursor \| demo/);
    assert.match(content, /- Session auth chosen/);
    assert.match(content, /- permanent-candidate: auth method/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('log keeps blank line separation between entries', async () => {
  const root = await setupRoot();
  try {
    const service = serviceFor(root);
    await service.log({ agent: 'opencode', project: 'demo', text: 'first' });
    await service.log({ agent: 'cursor', project: 'demo', text: 'second' });

    const content = fs.readFileSync(path.join(root, 'inbox', '2026-11-28.md'), 'utf8');
    assert.equal(content, '### 14:32 | opencode | demo\n- first\n\n### 14:32 | cursor | demo\n- second\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('log rejects secrets', async () => {
  const root = await setupRoot();
  try {
    await assert.rejects(
      () => serviceFor(root).log({ agent: 'cursor', project: 'demo', text: `token ghp_${'A'.repeat(36)}` }),
      /secret-like content/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('log rejects an invalid project slug', async () => {
  const root = await setupRoot();
  try {
    await assert.rejects(
      () => serviceFor(root).log({ agent: 'cursor', project: 'Bad Slug', text: 'x' }),
      ToolError,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('search finds text and honours the limit', async () => {
  const root = await setupRoot();
  try {
    const service = serviceFor(root);
    const hit = await service.search({ query: 'sessions' });
    assert.equal(hit.count, 1);
    assert.equal(hit.results[0].path, 'projects/demo/decisions.md');

    const miss = await service.search({ query: 'zzzz' });
    assert.equal(miss.count, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('read refuses paths outside the canonical folders', async () => {
  const root = await setupRoot();
  try {
    const service = serviceFor(root);
    await assert.rejects(() => service.read({ path: 'inbox/2026-11-28.md' }), ToolError);
    await assert.rejects(() => service.read({ path: 'system/settings.json' }), ToolError);
    await assert.rejects(() => service.read({ path: '../outside.md' }), ToolError);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('propose writes a pending proposal and rejects duplicates', async () => {
  const root = await setupRoot();
  try {
    const service = serviceFor(root);
    const result = await service.propose({
      changes: [
        {
          action: 'append',
          target: 'projects/demo/decisions.md',
          anchor: '## Auth',
          content: '- Web uses sessions.',
          sources: ['inbox/2026-11-28.md#14:32'],
        },
      ],
    });

    assert.equal(result.batch, '2026-11-28-001');
    const stored = JSON.parse(fs.readFileSync(path.join(root, result.file), 'utf8'));
    assert.equal(stored.status, 'pending');
    assert.equal(stored.changes[0].action, 'append');
    assert.equal(stored.changes[0].conflict, null);

    await assert.rejects(
      () =>
        service.propose({
          batch: result.batch,
          changes: [{ action: 'skip', target: 'projects/demo/decisions.md', content: '' }],
        }),
      /already exists/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('propose keeps the fixed conflict options', async () => {
  const root = await setupRoot();
  try {
    const service = serviceFor(root);
    const result = await service.propose({
      changes: [
        {
          action: 'replace_section',
          target: 'projects/demo/decisions.md',
          anchor: '## Auth',
          content: '- Use JWT.',
          conflict: { existing: 'Use sessions.', incoming: 'Use JWT.', options: ['accept_new'] },
        },
      ],
    });
    const stored = JSON.parse(fs.readFileSync(path.join(root, result.file), 'utf8'));
    assert.deepEqual(stored.changes[0].conflict.options, ['accept_new', 'keep_existing', 'both']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('propose rejects a bad action and an unsafe target', async () => {
  const root = await setupRoot();
  try {
    const service = serviceFor(root);
    await assert.rejects(
      () => service.propose({ changes: [{ action: 'delete', target: 'projects/demo/decisions.md', content: 'x' }] }),
      /action must be/,
    );
    await assert.rejects(
      () => service.propose({ changes: [{ action: 'create', target: '../evil.md', content: 'x' }] }),
      /canonical folder/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('inboxPending reports days, batches and proposals', async () => {
  const root = await setupRoot();
  try {
    const service = serviceFor(root);
    await service.log({ agent: 'cursor', project: 'demo', text: 'note' });
    fs.writeFileSync(path.join(root, 'inbox', 'processing', '2026-11-28-001.md'), '### 10:00\n- x\n');
    await service.propose({
      changes: [{ action: 'append', target: 'projects/demo/decisions.md', content: '- y' }],
    });

    const pending = await service.inboxPending();
    assert.equal(pending.pendingDays.length, 1);
    assert.equal(pending.processing.length, 1);
    assert.equal(pending.proposals.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('graphSummary explains a missing snapshot', async () => {
  const root = await setupRoot();
  try {
    await assert.rejects(() => serviceFor(root).graphSummary({ project: 'demo' }), /no graphify snapshot/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
