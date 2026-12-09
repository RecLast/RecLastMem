import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createBoardService } from '../board.js';

function setup(initial = new Date(2026, 10, 30, 9, 0)) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-board-'));
  let current = initial;
  const service = createBoardService({
    memoryRoot: root,
    now: () => new Date(current),
  });
  return {
    root,
    service,
    setNow(value) {
      current = value;
    },
    close() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('creates, moves and archives a card with history', async () => {
  const ctx = setup();
  try {
    const card = await ctx.service.createCard({
      title: 'Ship the release',
      due: '2026-12-01',
      priority: 'high',
      project: 'demo',
    });
    assert.equal(card.status, 'todo');
    assert.equal(card.due, '2026-12-01');

    const moved = await ctx.service.updateCard(card.id, { status: 'doing' });
    assert.equal(moved.status, 'doing');
    assert.equal(moved.history.length, 2);
    assert.equal(moved.history[1].from, 'todo');
    assert.equal(moved.history[1].to, 'doing');

    await ctx.service.archiveCard(card.id);
    assert.equal((await ctx.service.list()).cards.length, 0);
    const archive = JSON.parse(
      fs.readFileSync(path.join(ctx.root, '_archived', 'tasks', 'archive.json'), 'utf8'),
    );
    assert.equal(archive.length, 1);
    assert.equal(archive[0].title, 'Ship the release');
  } finally {
    ctx.close();
  }
});

test('archives temporary done cards after 30 days but keeps permanent ones', async () => {
  const ctx = setup(new Date(2026, 9, 1, 9, 0));
  try {
    await ctx.service.createCard({ title: 'Temporary', status: 'done', kind: 'temporary' });
    await ctx.service.createCard({ title: 'Permanent', status: 'done', kind: 'permanent' });

    ctx.setNow(new Date(2026, 10, 2, 9, 0));
    const board = await ctx.service.list();
    assert.deepEqual(
      board.cards.map((card) => card.title),
      ['Permanent'],
    );
  } finally {
    ctx.close();
  }
});

test('completeByTitle closes the matching open card', async () => {
  const ctx = setup();
  try {
    const card = await ctx.service.createCard({ title: 'Write the docs' });
    const done = await ctx.service.completeByTitle({ title: 'write the docs' });
    assert.equal(done.id, card.id);
    assert.equal(done.status, 'done');
    assert.ok(done.doneAt);

    const missing = await ctx.service.completeByTitle({ title: 'Unknown task' });
    assert.equal(missing.status, 'done');
    assert.notEqual(missing.id, card.id);
  } finally {
    ctx.close();
  }
});

test('routines match their schedule and completion creates a card', async () => {
  const ctx = setup(new Date(2026, 10, 30, 9, 0));
  try {
    const daily = await ctx.service.createRoutine({
      title: 'Morning review',
      schedule: { type: 'daily', time: '09:00' },
    });
    const weekly = await ctx.service.createRoutine({
      title: 'Weekly backup',
      schedule: { type: 'weekly', time: '10:00', days: [1] },
    });
    const monthly = await ctx.service.createRoutine({
      title: 'Monthly report',
      schedule: { type: 'monthly', time: '11:00', dayOfMonth: 30 },
    });
    const off = await ctx.service.createRoutine({
      title: 'Disabled',
      schedule: { type: 'daily', time: '12:00' },
      active: false,
    });

    const today = await ctx.service.today();
    const ids = today.routines.map((routine) => routine.id);
    assert.ok(ids.includes(daily.id));
    assert.ok(ids.includes(weekly.id));
    assert.ok(ids.includes(monthly.id));
    assert.ok(!ids.includes(off.id));

    const completed = await ctx.service.routineDone(daily.id);
    assert.equal(completed.card.status, 'done');
    assert.ok(completed.routine.lastDoneAt);

    const repeated = await ctx.service.routineDone(daily.id);
    assert.equal(repeated.alreadyDone, true);
    assert.equal(repeated.card, null);

    const after = await ctx.service.today();
    assert.ok(!after.routines.some((routine) => routine.id === daily.id));
  } finally {
    ctx.close();
  }
});

test('migrates a version 1 board and rejects an inverted date range', async () => {
  const ctx = setup();
  try {
    fs.mkdirSync(path.join(ctx.root, 'tasks'), { recursive: true });
    fs.writeFileSync(
      path.join(ctx.root, 'tasks', 'board.json'),
      JSON.stringify({
        version: 1,
        cards: [{ id: 't_20261130_0001', title: 'Old card', status: 'todo', kind: 'temporary' }],
      }),
    );
    const board = await ctx.service.list();
    assert.equal(board.version, 2);
    assert.equal(board.cards[0].startDate, null);
    assert.equal(board.cards[0].time, null);

    await ctx.service.updateCard('t_20261130_0001', { status: 'doing' });
    const saved = JSON.parse(fs.readFileSync(path.join(ctx.root, 'tasks', 'board.json'), 'utf8'));
    assert.equal(saved.version, 2);

    await assert.rejects(
      ctx.service.createCard({ title: 'Bad range', startDate: '2026-12-10', due: '2026-12-01' }),
      (error) => error.code === 'invalid-card',
    );
  } finally {
    ctx.close();
  }
});

test('a one-time routine appears today and archives after completion', async () => {
  const ctx = setup(new Date(2026, 10, 30, 9, 0));
  try {
    const routine = await ctx.service.createRoutine({
      title: 'One shot',
      schedule: { type: 'once', time: '09:00', onDate: '2026-11-30' },
    });
    const today = await ctx.service.today();
    assert.ok(today.routines.some((item) => item.id === routine.id));

    const done = await ctx.service.routineDone(routine.id);
    assert.equal(done.card.status, 'done');
    const list = await ctx.service.listRoutines();
    assert.ok(!list.routines.some((item) => item.id === routine.id));
  } finally {
    ctx.close();
  }
});

test('an equivalent routine from another source is merged, not duplicated', async () => {
  const ctx = setup(new Date(2026, 10, 30, 9, 0));
  try {
    const first = await ctx.service.createRoutine({
      title: 'Weekly backup',
      schedule: { type: 'weekly', time: '02:00', days: [0] },
      note: 'Source: ceobot',
    });
    const second = await ctx.service.createRoutine({
      title: ' Weekly   Backup ',
      schedule: { type: 'weekly', time: '02:00', days: [0] },
      note: 'Source: gunlukbot',
    });
    assert.equal(second.id, first.id);
    assert.equal(second.duplicate, true);
    assert.match(second.note, /ceobot/);
    assert.match(second.note, /gunlukbot/);
    const list = await ctx.service.listRoutines();
    assert.equal(
      list.routines.filter((routine) => routine.title === 'Weekly backup').length,
      1,
    );
  } finally {
    ctx.close();
  }
});

test('occurrences include card ranges and routines only on today', async () => {
  const ctx = setup(new Date(2026, 10, 30, 9, 0));
  try {
    await ctx.service.createCard({
      title: 'Sprint',
      startDate: '2026-11-30',
      due: '2026-12-02',
    });
    await ctx.service.createRoutine({
      title: 'Daily check',
      schedule: { type: 'daily', time: '09:00' },
    });
    await ctx.service.createRoutine({
      title: 'Weekly review',
      schedule: { type: 'weekly', time: '09:00', days: [1] },
    });
    const result = await ctx.service.occurrences({ from: '2026-11-30', to: '2026-12-02' });
    assert.ok(result.items.some((item) => item.title === 'Sprint'));
    // Today (2026-11-30) is the only day routines may appear in the calendar.
    assert.equal(result.items.filter((item) => item.title === 'Daily check').length, 1);
    assert.equal(result.items.filter((item) => item.title === 'Weekly review').length, 1);

    // A future window must not project recurring routines onto future days.
    const future = await ctx.service.occurrences({ from: '2026-12-01', to: '2026-12-07' });
    assert.equal(future.items.filter((item) => item.kind === 'routine').length, 0);
  } finally {
    ctx.close();
  }
});

test('today lists due and overdue cards', async () => {
  const ctx = setup(new Date(2026, 10, 30, 9, 0));
  try {
    await ctx.service.createCard({ title: 'Overdue', due: '2026-11-28' });
    await ctx.service.createCard({ title: 'Today', due: '2026-11-30' });
    await ctx.service.createCard({ title: 'Future', due: '2026-12-05' });
    const today = await ctx.service.today();
    assert.deepEqual(
      today.cards.map((card) => card.title).sort(),
      ['Overdue', 'Today'],
    );
    assert.deepEqual(today.overdue.map((card) => card.title), ['Overdue']);
  } finally {
    ctx.close();
  }
});

test('permanently deletes a card and a routine', async () => {
  const ctx = setup();
  try {
    const card = await ctx.service.createCard({ title: 'Throwaway' });
    const cardResult = await ctx.service.deleteCard(card.id);
    assert.equal(cardResult.deleted, true);
    assert.equal((await ctx.service.list()).cards.length, 0);
    await assert.rejects(
      () => ctx.service.deleteCard(card.id),
      (error) => error.code === 'card-not-found',
    );

    const routine = await ctx.service.createRoutine({
      title: 'Throwaway routine',
      schedule: { type: 'daily', time: '09:00' },
    });
    const routineResult = await ctx.service.deleteRoutine(routine.id);
    assert.equal(routineResult.deleted, true);
    assert.equal((await ctx.service.listRoutines()).routines.length, 0);
  } finally {
    ctx.close();
  }
});