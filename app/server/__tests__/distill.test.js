import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createDistillEngine } from '../distill.js';
import { writeManifest } from '../manifest.js';

const fixedNow = () => new Date(2026, 10, 28, 15, 30);

function decisionsDoc() {
  return `---
type: decisions
scope: project
owner: demo
status: active
updated: 2026-01-01
depends_on: []
tags: []
---

# Decisions

## Auth
- Use sessions.

## Database
- MySQL.
`;
}

async function setup({ autoApply = 'conflicts-only' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-distill-'));
  fs.mkdirSync(path.join(root, 'projects', 'demo'), { recursive: true });
  fs.mkdirSync(path.join(root, 'inbox', 'processing'), { recursive: true });
  fs.mkdirSync(path.join(root, 'proposals'), { recursive: true });
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# guide\n', 'utf8');
  fs.writeFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), decisionsDoc(), 'utf8');
  fs.writeFileSync(
    path.join(root, 'projects', 'demo', 'index.md'),
    '---\ntype: index\nscope: project\nowner: demo\nstatus: active\nupdated: 2026-01-01\n---\n\n# Demo\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(root, 'inbox', '2026-11-27.md'),
    '### 10:00 | cursor | demo\n- Auth: switch to JWT.\n',
    'utf8',
  );
  await writeManifest(root);

  const engine = createDistillEngine({
    memoryRoot: root,
    settings: { distill: { autoApply } },
    now: fixedNow,
  });
  return { root, engine };
}

function propose(root, batch, changes) {
  fs.writeFileSync(
    path.join(root, 'proposals', `${batch}.json`),
    JSON.stringify({ batch, status: 'pending', changes }),
    'utf8',
  );
}

test('a create over 4000 lines is split into linked part files', async () => {
  const { root, engine } = await setup();
  try {
    const lines = Array.from({ length: 4100 }, (_, index) => `- item ${index}`);
    propose(root, '2026-11-28-900', [
      {
        action: 'create',
        target: 'projects/demo/large.md',
        content: `---\ntype: summary\nscope: project\nowner: demo\nstatus: active\nupdated: 2026-01-01\n---\n\n# Large\n\n${lines.join('\n')}\n`,
        reason: 'large import',
        sources: ['_import/x/large.md'],
        conflict: null,
      },
    ]);
    const result = await engine.apply({ batch: '2026-11-28-900' });
    assert.ok(result.files.includes('projects/demo/large.md'));
    assert.ok(result.files.includes('projects/demo/large-part2.md'));
    const first = fs.readFileSync(path.join(root, 'projects', 'demo', 'large.md'), 'utf8');
    const second = fs.readFileSync(
      path.join(root, 'projects', 'demo', 'large-part2.md'),
      'utf8',
    );
    assert.ok(first.split(/\r?\n/).length <= 4000);
    assert.match(first, /Continued in \[\[projects\/demo\/large-part2\.md\]\]/);
    assert.match(second, /Part 2 of \[\[projects\/demo\/large\.md\]\]/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('append_section adds a new level-2 section', async () => {
  const { root, engine } = await setup();
  try {
    propose(root, '2026-11-28-901', [
      {
        action: 'append_section',
        target: 'projects/demo/decisions.md',
        section: '## Operations',
        content: '- Daily backup at 02:00.\n',
        reason: 'operations',
        sources: ['_import/x/a.md'],
        conflict: null,
      },
    ]);
    const result = await engine.apply({ batch: '2026-11-28-901' });
    assert.equal(result.applied, 1);
    const text = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(text, /## Operations\n- Daily backup at 02:00\./);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('append_section creates a missing target file instead of failing', async () => {
  const { root, engine } = await setup();
  try {
    propose(root, '2026-11-28-902', [
      {
        action: 'append_section',
        target: 'departments/content/video-production.md',
        section: '## Production rules',
        content: '- A short must stay under 59 seconds.\n',
        reason: 'new department topic',
        sources: ['_import/x/tarifler.md'],
        conflict: null,
      },
    ]);
    const result = await engine.apply({ batch: '2026-11-28-902' });
    assert.equal(result.applied, 1);
    assert.equal(result.complete, true);
    const text = fs.readFileSync(
      path.join(root, 'departments', 'content', 'video-production.md'),
      'utf8',
    );
    assert.match(text, /scope: department/);
    assert.match(text, /owner: content/);
    assert.match(text, /## Production rules\n- A short must stay under 59 seconds\./);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a create whose content already exists is skipped as a duplicate', async () => {
  const { root, engine } = await setup();
  try {
    propose(root, '2026-11-28-903', [
      {
        action: 'create',
        target: 'projects/demo/decisions.md',
        content: decisionsDoc(),
        reason: 'same file again',
        sources: ['_import/x/decisions.md'],
        conflict: null,
      },
    ]);
    const result = await engine.apply({ batch: '2026-11-28-903' });
    assert.equal(result.applied, 0);
    assert.equal(result.skipped, 1);
    assert.equal(result.complete, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a missing append target is created with its section', async () => {
  const { root, engine } = await setup();
  try {
    propose(root, '2026-11-28-904', [
      {
        action: 'append',
        target: 'departments/missing/topic.md',
        anchor: '## Rules',
        content: '- Orphan.\n',
        reason: 'missing target',
        sources: ['_import/x/a.md'],
        conflict: null,
      },
      {
        action: 'append_section',
        target: 'projects/demo/decisions.md',
        section: '## Operations',
        content: '- Backup at 02:00.\n',
        reason: 'valid change',
        sources: ['_import/x/b.md'],
        conflict: null,
      },
    ]);
    const result = await engine.apply({ batch: '2026-11-28-904' });
    assert.equal(result.applied, 2);
    assert.equal(result.complete, true);
    const text = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(text, /## Operations\n- Backup at 02:00\./);
    const created = fs.readFileSync(
      path.join(root, 'departments', 'missing', 'topic.md'),
      'utf8',
    );
    assert.match(created, /## Rules\n- Orphan\./);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('accept_new replaces the conflicting text instead of appending it', async () => {
  const { root, engine } = await setup();
  try {
    propose(root, '2026-11-28-905', [
      {
        action: 'append',
        target: 'projects/demo/decisions.md',
        anchor: '## Auth',
        content: '- Use JWT.\n',
        reason: 'auth changed',
        sources: ['_import/x/auth.md'],
        conflict: { existing: '- Use sessions.', incoming: '- Use JWT.' },
      },
    ]);
    const result = await engine.apply({
      batch: '2026-11-28-905',
      decisions: { 0: 'accept_new' },
    });
    assert.equal(result.applied, 1);
    const text = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(text, /- Use JWT\./);
    assert.doesNotMatch(text, /- Use sessions\./);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('start moves daily notes into a numbered batch', async () => {
  const { root, engine } = await setup();
  try {
    const result = await engine.start();
    assert.equal(result.batches.length, 1);
    assert.equal(result.batches[0].batch, '2026-11-27-001');
    assert.equal(fs.existsSync(path.join(root, 'inbox', '2026-11-27.md')), false);
    assert.equal(
      fs.existsSync(path.join(root, 'inbox', 'processing', '2026-11-27-001.md')),
      true,
    );

    const second = await engine.start();
    assert.equal(second.batches.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('start numbers multiple days independently', async () => {
  const { root, engine } = await setup();
  try {
    fs.writeFileSync(path.join(root, 'inbox', '2026-11-26.md'), '### 09:00 | codex | demo\n- x\n');
    const result = await engine.start();
    assert.deepEqual(result.batches.map((batch) => batch.batch).sort(), [
      '2026-11-26-001',
      '2026-11-27-001',
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('safe-only apply keeps rewrites and unsourced changes for the user', async () => {
  const { root, engine } = await setup();
  try {
    await engine.start();
    const batch = '2026-11-27-001';
    propose(root, batch, [
      {
        action: 'append',
        target: 'projects/demo/decisions.md',
        anchor: '## Auth',
        content: '- Sessions expire after 7 days.',
        reason: 'from inbox',
        sources: ['inbox/2026-11-27.md#10:00'],
        conflict: null,
      },
      {
        action: 'replace_section',
        target: 'projects/demo/decisions.md',
        anchor: '## Auth',
        content: '## Auth\n- Something else.',
        reason: 'rewrite',
        sources: ['inbox/2026-11-27.md#10:00'],
        conflict: null,
      },
      {
        action: 'append',
        target: 'projects/demo/decisions.md',
        anchor: '## Auth',
        content: '- Unsourced claim.',
        reason: 'no source',
        sources: [],
        conflict: null,
      },
    ]);

    const result = await engine.apply({ batch, decisions: {}, safeOnly: true });
    assert.equal(result.applied, 1);
    assert.equal(result.complete, false);
    assert.deepEqual(
      result.pending.map((item) => item.reason).sort(),
      ['missing-source', 'replace-needs-confirmation'],
    );

    const file = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(file, /Sessions expire after 7 days/);
    assert.doesNotMatch(file, /Something else/);
    assert.doesNotMatch(file, /Unsourced claim/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('apply appends a new fact, refreshes manifest and clears the batch', async () => {
  const { root, engine } = await setup();
  try {
    await engine.start();
    propose(root, '2026-11-27-001', [
      {
        action: 'append',
        target: 'projects/demo/decisions.md',
        anchor: '## Auth',
        content: '- Sessions expire after 7 days.',
        conflict: null,
      },
    ]);

    const result = await engine.apply({ batch: '2026-11-27-001' });
    assert.equal(result.applied, 1);
    assert.equal(result.complete, true);

    const file = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(file, /Sessions expire after 7 days/);
    assert.match(file, /updated: 2026-11-28/);
    assert.match(file, /## Database\n- MySQL\./);

    assert.equal(fs.existsSync(path.join(root, 'inbox', 'processing', '2026-11-27-001.md')), false);
    assert.equal(fs.existsSync(path.join(root, 'proposals', '2026-11-27-001.json')), false);

    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
    assert.equal(manifest.counts.projects, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a conflict without a decision stays pending and writes nothing', async () => {
  const { root, engine } = await setup();
  try {
    await engine.start();
    propose(root, '2026-11-27-001', [
      {
        action: 'replace_section',
        target: 'projects/demo/decisions.md',
        anchor: '## Auth',
        content: '- Use JWT.',
        conflict: { existing: 'Use sessions.', incoming: 'Use JWT.' },
      },
    ]);

    const result = await engine.apply({ batch: '2026-11-27-001' });
    assert.equal(result.applied, 0);
    assert.equal(result.pending.length, 1);
    assert.equal(result.complete, false);

    const file = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(file, /Use sessions/);
    assert.equal(fs.existsSync(path.join(root, 'proposals', '2026-11-27-001.json')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('accept_new replaces the conflicted section', async () => {
  const { root, engine } = await setup();
  try {
    await engine.start();
    propose(root, '2026-11-27-001', [
      {
        action: 'replace_section',
        target: 'projects/demo/decisions.md',
        anchor: '## Auth',
        content: '- Use JWT.',
        conflict: { existing: 'Use sessions.', incoming: 'Use JWT.' },
      },
    ]);

    const result = await engine.apply({
      batch: '2026-11-27-001',
      decisions: { 0: 'accept_new' },
    });
    assert.equal(result.applied, 1);
    assert.equal(result.complete, true);

    const file = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(file, /- Use JWT\./);
    assert.equal(file.includes('Use sessions'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the append decision keeps the old and the new text together', async () => {
  const { root, engine } = await setup();
  try {
    await engine.start();
    propose(root, '2026-11-27-001', [
      {
        action: 'append',
        target: 'projects/demo/decisions.md',
        anchor: '## Auth',
        content: '- Use JWT.',
        conflict: { existing: '- Use sessions.', incoming: '- Use JWT.' },
      },
    ]);

    const result = await engine.apply({
      batch: '2026-11-27-001',
      decisions: { 0: 'append' },
    });
    assert.equal(result.applied, 1);
    const file = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(file, /- Use sessions\./);
    assert.match(file, /- Use JWT\./);
    assert.equal(file.includes('Conditional variant'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the replace decision rewrites the section when there is no conflict', async () => {
  const { root, engine } = await setup();
  try {
    await engine.start();
    propose(root, '2026-11-27-001', [
      {
        action: 'append',
        target: 'projects/demo/decisions.md',
        anchor: '## Database',
        content: '- PostgreSQL.',
      },
    ]);

    const result = await engine.apply({
      batch: '2026-11-27-001',
      decisions: { 0: 'replace' },
    });
    assert.equal(result.applied, 1);
    const file = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(file, /## Database\n- PostgreSQL\./);
    assert.equal(file.includes('MySQL'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('keep_existing drops the incoming change but clears the batch', async () => {
  const { root, engine } = await setup();
  try {
    await engine.start();
    propose(root, '2026-11-27-001', [
      {
        action: 'replace_section',
        target: 'projects/demo/decisions.md',
        anchor: '## Auth',
        content: '- Use JWT.',
        conflict: { existing: 'Use sessions.', incoming: 'Use JWT.' },
      },
    ]);

    const result = await engine.apply({
      batch: '2026-11-27-001',
      decisions: { 0: 'keep_existing' },
    });
    assert.equal(result.skipped, 1);
    assert.equal(result.complete, true);

    const file = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(file, /Use sessions/);
    assert.equal(file.includes('Use JWT'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('both keeps the existing decision and appends the new content', async () => {
  const { root, engine } = await setup();
  try {
    await engine.start();
    propose(root, '2026-11-27-001', [
      {
        action: 'replace_section',
        target: 'projects/demo/decisions.md',
        anchor: '## Auth',
        content: '- Use JWT for the API.',
        conflict: { existing: 'Use sessions.', incoming: 'Use JWT for the API.' },
      },
    ]);

    await engine.apply({ batch: '2026-11-27-001', decisions: { 0: 'both' } });
    const file = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(file, /Use sessions/);
    assert.match(file, /Use JWT for the API/);
    assert.equal(file.includes('Conditional variant'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ask-all holds plain changes until they are approved', async () => {
  const { root, engine } = await setup({ autoApply: 'ask-all' });
  try {
    await engine.start();
    propose(root, '2026-11-27-001', [
      {
        action: 'append',
        target: 'projects/demo/decisions.md',
        anchor: '## Auth',
        content: '- Sessions last 7 days.',
      },
    ]);

    const held = await engine.apply({ batch: '2026-11-27-001' });
    assert.equal(held.applied, 0);
    assert.equal(held.pending[0].reason, 'confirmation-required');

    const applied = await engine.apply({ batch: '2026-11-27-001', decisions: { 0: 'apply' } });
    assert.equal(applied.applied, 1);
    assert.equal(applied.complete, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an append with a missing anchor creates that section', async () => {
  const { root, engine } = await setup();
  try {
    await engine.start();
    propose(root, '2026-11-27-001', [
      {
        action: 'append',
        target: 'projects/demo/decisions.md',
        anchor: '## Backup layers',
        content: '- Nightly backup at 02:00.',
      },
    ]);

    const result = await engine.apply({ batch: '2026-11-27-001' });
    assert.equal(result.applied, 1);
    assert.equal(result.complete, true);
    const file = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(file, /## Backup layers\n- Nightly backup at 02:00\./);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a missing anchor becomes a new section while valid changes apply', async () => {
  const { root, engine } = await setup();
  try {
    await engine.start();
    propose(root, '2026-11-27-001', [
      { action: 'append', target: 'projects/demo/decisions.md', anchor: '## Auth', content: '- ok' },
      { action: 'append', target: 'projects/demo/decisions.md', anchor: '## Missing', content: '- nope' },
    ]);

    const result = await engine.apply({ batch: '2026-11-27-001' });
    assert.equal(result.applied, 2);
    assert.equal(result.complete, true);

    const file = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.equal(file.includes('- ok'), true);
    assert.match(file, /## Missing\n- nope/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('two changes to the same file both land', async () => {
  const { root, engine } = await setup();
  try {
    await engine.start();
    propose(root, '2026-11-27-001', [
      { action: 'append', target: 'projects/demo/decisions.md', anchor: '## Auth', content: '- A' },
      { action: 'append', target: 'projects/demo/decisions.md', anchor: '## Database', content: '- B' },
    ]);

    await engine.apply({ batch: '2026-11-27-001' });
    const file = fs.readFileSync(path.join(root, 'projects', 'demo', 'decisions.md'), 'utf8');
    assert.match(file, /- A/);
    assert.match(file, /- B/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('cancel restores the notes to the inbox', async () => {
  const { root, engine } = await setup();
  try {
    await engine.start();
    const result = await engine.cancel({ batch: '2026-11-27-001' });
    assert.equal(result.restoredTo, 'inbox/2026-11-27.md');

    const restored = fs.readFileSync(path.join(root, 'inbox', '2026-11-27.md'), 'utf8');
    assert.match(restored, /switch to JWT/);
    assert.equal(fs.existsSync(path.join(root, 'inbox', 'processing', '2026-11-27-001.md')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('distill batch ids are validated before touching the filesystem', async () => {
  const { root, engine } = await setup();
  try {
    await assert.rejects(
      () => engine.readBatch({ batch: '../../Users/x/AppData/Roaming/SomeApp/config' }),
      (error) => error.code === 'invalid-batch',
    );
    await assert.rejects(
      () => engine.apply({ batch: '../../escape' }),
      (error) => error.code === 'invalid-batch',
    );
    await assert.rejects(
      () => engine.cancel({ batch: '../../escape' }),
      (error) => error.code === 'invalid-batch',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('skip changes close the batch without asking for a decision', async () => {
  const { root, engine } = await setup();
  try {
    propose(root, '2026-11-28-911', [
      {
        action: 'skip',
        target: 'departments/admin-management/media-tracking.md',
        content: 'Skip import trace: already in canonical memory.',
        reason: 'import trace only',
        sources: ['inbox/processing/2026-11-27-001.md#15:39'],
        conflict: null,
      },
    ]);
    const result = await engine.apply({ batch: '2026-11-28-911' });
    assert.equal(result.applied, 0);
    assert.equal(result.skipped, 1);
    assert.equal(result.complete, true);
    assert.equal(fs.existsSync(path.join(root, 'proposals', '2026-11-28-911.json')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('cancel discards an import proposal without a processing file', async () => {
  const { root, engine } = await setup();
  try {
    propose(root, '2026-11-28-910', [
      {
        action: 'append',
        target: 'projects/demo/decisions.md',
        anchor: '## Auth',
        content: '- Use JWT.',
      },
    ]);
    const result = await engine.cancel({ batch: '2026-11-28-910' });
    assert.equal(result.restoredTo, null);
    assert.equal(result.proposal, true);
    assert.equal(fs.existsSync(path.join(root, 'proposals', '2026-11-28-910.json')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('status reports pending days and batches', async () => {
  const { root, engine } = await setup();
  try {
    const before = await engine.status();
    assert.deepEqual(before.pendingDays, ['inbox/2026-11-27.md']);
    assert.equal(before.batches.length, 0);

    await engine.start();
    const after = await engine.status();
    assert.equal(after.pendingDays.length, 0);
    assert.equal(after.batches[0].batch, '2026-11-27-001');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
