import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createImportRunner } from '../import-runner.js';

function today() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function stageFiles(root, batch, names) {
  for (const name of names) {
    const target = path.join(root, '_import', batch, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `# ${name}\n\nStaged content for ${name}.\n`, 'utf8');
  }
}

function makeJob() {
  let stopped = false;
  const state = {
    filesRead: 0,
    filesTotal: 0,
    failedCount: 0,
    noChangeCount: 0,
    currentFile: null,
    tokensIn: 0,
    tokensOut: 0,
    cost: 0,
    steps: 0,
    toolCalls: 0,
  };
  const lines = [];
  return {
    state,
    lines,
    log: (stream, text) => lines.push({ stream, text }),
    progress: (patch) => Object.assign(state, patch),
    setChild: () => {},
    killChild: () => {},
    stopped: () => stopped,
    countProposals: () => 0,
    stop: () => {
      stopped = true;
    },
  };
}

function fakeMemory(root, onPropose) {
  const proposals = [];
  return {
    proposals,
    async propose({ changes }) {
      const name = `2026-12-08-${String(proposals.length + 1).padStart(3, '0')}`;
      const file = path.join(root, 'proposals', `${name}.json`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(
        file,
        JSON.stringify({ batch: name, createdAt: new Date().toISOString(), status: 'pending', changes }, null, 2),
      );
      proposals.push(changes);
      if (onPropose) {
        onPropose(proposals.length);
      }
      return { batch: name, file: `proposals/${name}.json`, changes: changes.length };
    },
  };
}

function fakeBoard() {
  const routines = [];
  return {
    routines,
    async createRoutine(input) {
      routines.push(input);
      return { id: `r_${routines.length}`, ...input };
    },
  };
}

function plan(...files) {
  return JSON.stringify({ files });
}

function setupRunner({ root, batch, runAgent, memory, board, ingest, stopped = false }) {
  const job = makeJob();
  if (stopped) {
    job.stop();
  }
  const runner = createImportRunner({
    memoryRoot: root,
    repoRoot: path.join(os.tmpdir(), 'not-the-memory-root'),
    ingest,
    memory,
    board,
    logger: null,
    runAgent,
  });
  return { job, runner, batch };
}

test('one agent plan imports a batch, data files and journals each result', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-import-plan-'));
  const batch = 'batch-1';
  stageFiles(root, batch, ['a.md', 'b.md', 'd.csv', 'secret.md']);
  fs.writeFileSync(path.join(root, '_import', batch, 'logo.png'), Buffer.from([1, 2, 3]));
  const imported = [];
  const assets = [];
  const ingest = {
    async manifest() {
      return {
        files: [
          { path: 'a.md', kind: 'text', personal: false, quarantine: false },
          { path: 'b.md', kind: 'text', personal: true, quarantine: false },
          { path: 'd.csv', kind: 'data', quarantine: false },
          { path: 'secret.md', kind: 'text', personal: false, quarantine: true },
          { path: 'logo.png', kind: 'image', quarantine: false },
        ],
      };
    },
    async importData({ file }) {
      imported.push(file);
      return { id: 'd', name: 'd' };
    },
    async importImage({ file }) {
      assets.push(file);
      return { path: `data/assets/${batch}/logo.png` };
    },
  };
  const memory = fakeMemory(root);
  const board = fakeBoard();
  const prompts = [];
  const runAgent = async ({ prompt }) => {
    prompts.push(prompt);
    return {
      code: 0,
      text: plan(
        {
          path: 'a.md',
          status: 'processed',
          changes: [
            {
              action: 'create',
              target: 'departments/x/a.md',
              title: 'A',
              sections: [
                {
                  heading: 'Overview',
                  bullets: ['Fact one.', '![Logo](data/assets/batch-1/logo.png)'],
                },
              ],
              links: ['[[system/rules]]'],
              possible_duplicate: true,
              scope_question: 'department or project?',
              reason: 'a',
            },
          ],
        },
        {
          path: 'b.md',
          status: 'processed',
          changes: [
            {
              action: 'create',
              target: 'projects/kisisel-profil/index.md',
              content: '# B\n',
              reason: 'b',
            },
          ],
          routines: [
            { title: 'Weekly backup', note: 'Source: ceo', type: 'weekly', time: '02:00', days: [0] },
          ],
        },
      ),
      tokensIn: 10,
      tokensOut: 5,
      tokensCached: 2,
      cost: 0.01,
      steps: 2,
      toolCalls: 0,
      output: '',
    };
  };

  try {
    const { job, runner } = setupRunner({ root, batch, runAgent, memory, board, ingest });
    await runner({ batch, agents: [{ key: 'opencode', label: 'OpenCode', path: 'opencode' }], job });

    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /=== STAGED FILE: a\.md/);
    assert.match(prompts[0], /=== STAGED FILE: b\.md/);
    assert.match(prompts[0], /Do NOT call any tools/);
    assert.match(prompts[0], /data\/assets\/batch-1\/logo\.png/);
    assert.equal(memory.proposals.length, 2);
    assert.equal(board.routines.length, 1);
    assert.match(memory.proposals[0][0].content, /## Overview/);
    assert.match(memory.proposals[0][0].content, /- Fact one\./);
    assert.match(memory.proposals[0][0].content, /source: import/);
    assert.match(memory.proposals[0][0].content, /links: \["\[\[system\/rules\]\]"\]/);
    assert.match(memory.proposals[0][0].content, /!\[Logo\]\(\.\.\/\.\.\/data\/assets\/batch-1\/logo\.png\)/);
    assert.equal(memory.proposals[0][0].possibleDuplicate, true);
    assert.equal(memory.proposals[0][0].scopeQuestion, 'department or project?');
    assert.match(memory.proposals[0][0].reason, /Scope question: department or project\?/);
    assert.deepEqual(imported, ['d.csv']);
    assert.deepEqual(assets, ['logo.png']);
    assert.equal(job.state.filesRead, 4);
    assert.equal(job.state.failedCount, 0);
    assert.equal(job.state.tokensIn, 10);
    assert.equal(job.state.tokensOut, 5);

    const progress = JSON.parse(
      fs.readFileSync(path.join(root, '_import', batch, 'progress.json'), 'utf8'),
    );
    assert.deepEqual(progress.done.sort(), ['a.md', 'b.md', 'd.csv', 'logo.png']);

    const journal = fs.readFileSync(path.join(root, 'inbox', `${today()}.md`), 'utf8');
    assert.ok(journal.includes('`a.md`'));
    assert.ok(journal.includes('`departments/x/a.md`'));
    assert.ok(journal.includes('`d.csv`'));
    assert.ok(journal.includes('dataset `d`'));
    assert.ok(journal.includes('asset `data/assets/batch-1/logo.png`'));
    assert.ok(journal.includes('Weekly backup'));
    assert.ok(!journal.includes('secret.md'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the plan can mark files as no_change or error', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-import-plan2-'));
  const batch = 'batch-2';
  stageFiles(root, batch, ['c.md', 'e.md']);
  const ingest = {
    async manifest() {
      return {
        files: [
          { path: 'c.md', kind: 'text', quarantine: false },
          { path: 'e.md', kind: 'text', quarantine: false },
        ],
      };
    },
  };
  const memory = fakeMemory(root);
  const board = fakeBoard();
  const runAgent = async () => ({
    code: 0,
    text: plan(
      { path: 'c.md', status: 'no_change', changes: [] },
      { path: 'e.md', status: 'error', reason: 'cannot understand', changes: [] },
    ),
    tokensIn: 1,
    tokensOut: 1,
    cost: 0,
    steps: 1,
    toolCalls: 0,
  });

  try {
    const { job, runner } = setupRunner({ root, batch, runAgent, memory, board, ingest });
    await runner({ batch, agents: [{ key: 'opencode', label: 'OpenCode', path: 'opencode' }], job });
    assert.equal(job.state.noChangeCount, 1);
    assert.equal(job.state.failedCount, 1);
    assert.equal(job.state.filesRead, 1);
    const progress = JSON.parse(
      fs.readFileSync(path.join(root, '_import', batch, 'progress.json'), 'utf8'),
    );
    assert.deepEqual(progress.noChange, ['c.md']);
    assert.equal(progress.failed['e.md'], 'cannot understand');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a stopped plan keeps completed files and resumes with the rest', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-import-plan3-'));
  const batch = 'batch-3';
  stageFiles(root, batch, ['a.md', 'b.md']);
  const ingest = {
    async manifest() {
      return {
        files: [
          { path: 'a.md', kind: 'text', quarantine: false },
          { path: 'b.md', kind: 'text', quarantine: false },
        ],
      };
    },
  };
  let stopped = false;
  const memory = fakeMemory(root, (count) => {
    if (count === 1) {
      stopped = true;
    }
  });
  const board = fakeBoard();
  let calls = 0;
  const runAgent = async () => {
    calls += 1;
    return {
      code: 0,
      text: plan(
        {
          path: 'a.md',
          status: 'processed',
          changes: [{ action: 'create', target: 'projects/p/a.md', content: '# A\n', reason: 'a' }],
        },
        {
          path: 'b.md',
          status: 'processed',
          changes: [{ action: 'create', target: 'projects/p/b.md', content: '# B\n', reason: 'b' }],
        },
      ),
      tokensIn: 1,
      tokensOut: 1,
      cost: 0,
      steps: 1,
      toolCalls: 0,
    };
  };

  try {
    const first = setupRunner({ root, batch, runAgent, memory, board, ingest });
    first.job.stopped = () => stopped;
    await first.runner({ batch, agents: [{ key: 'opencode', label: 'OpenCode', path: 'opencode' }], job: first.job });
    assert.equal(memory.proposals.length, 1);
    let progress = JSON.parse(
      fs.readFileSync(path.join(root, '_import', batch, 'progress.json'), 'utf8'),
    );
    assert.deepEqual(progress.done, ['a.md']);

    stopped = false;
    const second = setupRunner({ root, batch, runAgent, memory, board, ingest });
    await second.runner({ batch, agents: [{ key: 'opencode', label: 'OpenCode', path: 'opencode' }], job: second.job });
    assert.equal(calls, 2);
    assert.equal(memory.proposals.length, 2);
    progress = JSON.parse(
      fs.readFileSync(path.join(root, '_import', batch, 'progress.json'), 'utf8'),
    );
    assert.deepEqual(progress.done.sort(), ['a.md', 'b.md']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a rate-limited agent falls back to the next agent for the batch', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-import-plan4-'));
  const batch = 'batch-4';
  stageFiles(root, batch, ['a.md']);
  const ingest = {
    async manifest() {
      return { files: [{ path: 'a.md', kind: 'text', quarantine: false }] };
    },
  };
  const memory = fakeMemory(root);
  const board = fakeBoard();
  const tried = [];
  const runAgent = async ({ bin }) => {
    tried.push(bin);
    if (bin === 'first') {
      return { code: 1, output: 'usage limit reached', error: null, tokensIn: 1, tokensOut: 0 };
    }
    return {
      code: 0,
      text: plan({
        path: 'a.md',
        status: 'processed',
        changes: [{ action: 'create', target: 'projects/fallback/index.md', content: '# A\n', reason: 'a' }],
      }),
      tokensIn: 1,
      tokensOut: 1,
      cost: 0,
      steps: 1,
      toolCalls: 0,
    };
  };

  try {
    const { job, runner } = setupRunner({ root, batch, runAgent, memory, board, ingest });
    await runner({
      batch,
      agents: [
        { key: 'opencode', label: 'First', path: 'first' },
        { key: 'claude', label: 'Second', path: 'second' },
      ],
      job,
    });
    assert.deepEqual(tried, ['first', 'second']);
    assert.equal(job.state.filesRead, 1);
    assert.equal(job.state.failedCount, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a truncated plan is split into smaller groups and retried', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-import-split-'));
  const batch = 'batch-split';
  const names = Array.from({ length: 7 }, (_, index) => `s${index + 1}.md`);
  stageFiles(root, batch, names);
  const ingest = {
    async manifest() {
      return { files: names.map((name) => ({ path: name, kind: 'text', quarantine: false })) };
    },
  };
  const memory = fakeMemory(root);
  const board = fakeBoard();
  const fullPlan = plan(
    ...names.map((name) => ({
      path: name,
      status: 'processed',
      changes: [
        {
          action: 'create',
          target: `projects/split/${name.replace(/\.md$/, '')}.md`,
          content: `# ${name}\n`,
          reason: 'split',
        },
      ],
    })),
  );
  let calls = 0;
  let truncatedOnce = false;
  const runAgent = async ({ prompt }) => {
    calls += 1;
    const staged = (prompt.match(/=== STAGED FILE:/g) ?? []).length;
    if (!truncatedOnce && staged > 1) {
      truncatedOnce = true;
      return {
        code: 0,
        text: '{"files":[{"path":"s1.md","status":"processed","changes":[{"action":"create"',
        tokensIn: 1,
        tokensOut: 1,
        cost: 0,
        steps: 1,
        toolCalls: 0,
      };
    }
    return {
      code: 0,
      text: fullPlan,
      tokensIn: 1,
      tokensOut: 1,
      cost: 0,
      steps: 1,
      toolCalls: 0,
    };
  };

  try {
    const { job, runner } = setupRunner({ root, batch, runAgent, memory, board, ingest });
    await runner({ batch, agents: [{ key: 'opencode', label: 'OpenCode', path: 'opencode' }], job });

    assert.equal(calls, 4, 'six-file group splits once; the single file keeps its own call');
    assert.equal(job.state.filesRead, 7);
    assert.equal(job.state.failedCount, 0);
    const progress = JSON.parse(
      fs.readFileSync(path.join(root, '_import', batch, 'progress.json'), 'utf8'),
    );
    assert.equal(progress.done.length, 7);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('two planning lanes overlap and a lane reuses its session', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-import-lanes-'));
  const batch = 'batch-lanes';
  const names = Array.from({ length: 17 }, (_, index) => `f${index + 1}.md`);
  stageFiles(root, batch, names);
  const ingest = {
    async manifest() {
      return {
        files: names.map((name) => ({ path: name, kind: 'text', quarantine: false })),
      };
    },
  };
  const memory = fakeMemory(root);
  const board = fakeBoard();
  const fullPlan = plan(
    ...names.map((name) => ({
      path: name,
      status: 'processed',
      changes: [
        {
          action: 'create',
          target: `projects/bulk/${name.replace(/\.md$/, '')}.md`,
          content: `# ${name}\n`,
          reason: 'bulk',
        },
      ],
    })),
  );
  let running = 0;
  let maxRunning = 0;
  const sessionArgs = [];
  const runAgent = async ({ args }) => {
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    sessionArgs.push(args.includes('--session'));
    await new Promise((resolve) => setTimeout(resolve, 40));
    running -= 1;
    return {
      code: 0,
      text: fullPlan,
      sessionId: 'sess-lane',
      tokensIn: 1,
      tokensOut: 1,
      cost: 0,
      steps: 1,
      toolCalls: 0,
    };
  };

  try {
    const { job, runner } = setupRunner({ root, batch, runAgent, memory, board, ingest });
    await runner({ batch, agents: [{ key: 'opencode', label: 'OpenCode', path: 'opencode' }], job });

    assert.equal(sessionArgs.length, 3);
    assert.ok(maxRunning >= 2, 'two plans should run at the same time');
    assert.equal(sessionArgs.filter(Boolean).length, 1, 'only the third batch reuses a session');
    assert.equal(job.state.filesRead, 17);
    assert.equal(job.state.failedCount, 0);
    const progress = JSON.parse(
      fs.readFileSync(path.join(root, '_import', batch, 'progress.json'), 'utf8'),
    );
    assert.equal(progress.done.length, 17);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
