import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createScheduler, isDailyDue, isWeeklyDue } from '../scheduler.js';

const daily = { enabled: true, time: '03:00' };
const weekly = { enabled: true, day: 'sunday', time: '04:00' };

test('daily is due after the scheduled time', () => {
  const now = new Date(2026, 10, 28, 3, 30);
  assert.equal(isDailyDue({ now, schedule: daily, lastRun: null }).due, true);
});

test('daily is not due before the scheduled time', () => {
  const now = new Date(2026, 10, 28, 2, 59);
  assert.equal(isDailyDue({ now, schedule: daily, lastRun: null }).due, false);
});

test('daily does not run twice in the same window', () => {
  const now = new Date(2026, 10, 28, 5, 0);
  const lastRun = new Date(2026, 10, 28, 3, 5).toISOString();
  assert.equal(isDailyDue({ now, schedule: daily, lastRun }).due, false);
});

test('daily runs again the next day', () => {
  const now = new Date(2026, 10, 29, 3, 5);
  const lastRun = new Date(2026, 10, 28, 3, 5).toISOString();
  assert.equal(isDailyDue({ now, schedule: daily, lastRun }).due, true);
});

test('a disabled routine never fires', () => {
  const now = new Date(2026, 10, 28, 23, 0);
  assert.equal(isDailyDue({ now, schedule: { enabled: false }, lastRun: null }).due, false);
});

test('weekly fires on its day after the time', () => {
  const sunday = new Date(2026, 10, 29, 4, 30);
  assert.equal(sunday.getDay(), 0);
  assert.equal(isWeeklyDue({ now: sunday, schedule: weekly, lastRun: null }).due, true);
});

test('weekly catches up a missed window but does not run twice', () => {
  // The app was closed on Sunday, so the first tick on Monday runs it once.
  const monday = new Date(2026, 10, 30, 4, 30);
  assert.equal(isWeeklyDue({ now: monday, schedule: weekly, lastRun: null }).due, true);

  const lastRun = new Date(2026, 10, 29, 4, 5).toISOString();
  assert.equal(isWeeklyDue({ now: monday, schedule: weekly, lastRun }).due, false);
});

test('tick records history and only runs once per window', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-sched-'));
  try {
    let dailyCalls = 0;
    const scheduler = createScheduler({
      settings: { routines: { daily, weekly: { enabled: false } } },
      stateFile: path.join(dir, 'state.json'),
      handlers: {
        daily: async () => {
          dailyCalls += 1;
          return { files: 3 };
        },
      },
      now: () => new Date(2026, 10, 28, 3, 30),
    });

    const first = await scheduler.tick();
    assert.equal(first.executed.length, 1);
    assert.equal(dailyCalls, 1);

    const second = await scheduler.tick();
    assert.equal(second.executed.length, 0);
    assert.equal(dailyCalls, 1);

    const history = await scheduler.history();
    assert.equal(history.history.length, 1);
    assert.equal(history.history[0].routine, 'daily');
    assert.equal(history.history[0].ok, true);

    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
    assert.equal(typeof saved.lastDaily, 'string');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a failing handler is recorded without crashing the scheduler', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-sched-'));
  try {
    const scheduler = createScheduler({
      settings: { routines: { daily, weekly: { enabled: false } } },
      stateFile: path.join(dir, 'state.json'),
      handlers: {
        daily: async () => {
          throw new Error('boom');
        },
      },
      now: () => new Date(2026, 10, 28, 3, 30),
    });

    const result = await scheduler.tick();
    assert.equal(result.executed[0].ok, false);
    assert.match(result.executed[0].error, /boom/);

    const history = await scheduler.history();
    assert.equal(history.history[0].ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
