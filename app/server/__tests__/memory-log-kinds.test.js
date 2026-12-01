import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createBoardService } from '../board.js';
import { createMemoryService } from '../memory-tools.js';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-log-kinds-'));
  fs.mkdirSync(path.join(root, 'inbox'), { recursive: true });
  const now = () => new Date(2026, 10, 30, 9, 15);
  const board = createBoardService({ memoryRoot: root, now });
  const memory = createMemoryService({ memoryRoot: root, boardService: board, now });
  return {
    root,
    board,
    memory,
    close() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('memory_log note stays in the inbox without a card', async () => {
  const ctx = setup();
  try {
    const result = await ctx.memory.log({ agent: 'opencode', text: 'A fact' });
    assert.equal(result.card, null);
    assert.equal((await ctx.board.list()).cards.length, 0);
    const inbox = fs.readFileSync(path.join(ctx.root, 'inbox', '2026-11-30.md'), 'utf8');
    assert.match(inbox, /### 09:15 \| opencode \| none/);
  } finally {
    ctx.close();
  }
});

test('memory_log task opens a dated card and marks the kind', async () => {
  const ctx = setup();
  try {
    const result = await ctx.memory.log({
      agent: 'cursor',
      text: 'Prepare the demo',
      kind: 'task',
      dueDate: '2026-12-02',
      project: 'demo',
    });
    assert.equal(result.card.status, 'todo');
    assert.equal(result.card.due, '2026-12-02');
    assert.equal(result.card.project, 'demo');
    const inbox = fs.readFileSync(path.join(ctx.root, 'inbox', '2026-11-30.md'), 'utf8');
    assert.match(inbox, /Prepare the demo \[task\]/);
  } finally {
    ctx.close();
  }
});

test('memory_log done closes the matching card, or creates a done card', async () => {
  const ctx = setup();
  try {
    const task = await ctx.memory.log({ agent: 'opencode', text: 'Prepare the demo', kind: 'task' });
    const done = await ctx.memory.log({
      agent: 'opencode',
      text: 'Prepare the demo',
      kind: 'done',
    });
    assert.equal(done.card.id, task.card.id);
    assert.equal(done.card.status, 'done');

    const extra = await ctx.memory.log({
      agent: 'opencode',
      text: 'Unplanned win',
      kind: 'done',
    });
    assert.equal(extra.card.status, 'done');
    assert.notEqual(extra.card.id, task.card.id);
    assert.equal((await ctx.board.list()).cards.length, 2);
  } finally {
    ctx.close();
  }
});
