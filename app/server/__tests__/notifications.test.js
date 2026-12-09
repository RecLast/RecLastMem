import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createNotificationsService,
  isQuiet,
  normaliseNotificationSettings,
} from '../notifications.js';

function setup(overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-notifications-'));
  const settings = {
    general: { language: 'en' },
    notifications: normaliseNotificationSettings(overrides),
  };
  const board = {
    today: async () => ({
      date: '2026-11-30',
      routines: [
        {
          id: 'r1',
          title: 'Morning review',
          notify: true,
          schedule: { type: 'daily', time: '09:00' },
        },
      ],
      cards: [
        { id: 'c1', title: 'Ship it', due: '2026-11-30', status: 'todo' },
      ],
      overdue: [
        { id: 'c2', title: 'Old task', due: '2026-11-28', status: 'todo' },
      ],
    }),
  };
  const service = createNotificationsService({
    file: path.join(root, 'state', 'notifications.json'),
    settingsProvider: () => settings,
    boardService: board,
    now: () => new Date(2026, 10, 30, 9, 30),
  });
  return {
    root,
    service,
    settings,
    board,
    close() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('deduplicates notifications and tracks unread state', async () => {
  const ctx = setup();
  try {
    const first = await ctx.service.add({
      kind: 'task-due',
      titleKey: 'notifications.kinds.taskDue.title',
      bodyKey: 'notifications.kinds.taskDue.body',
      params: { title: 'Ship it' },
      dedupeKey: 'task:c1:2026-11-30',
    });
    assert.ok(first);
    const second = await ctx.service.add({
      kind: 'task-due',
      titleKey: 'notifications.kinds.taskDue.title',
      bodyKey: 'notifications.kinds.taskDue.body',
      params: { title: 'Ship it' },
      dedupeKey: 'task:c1:2026-11-30',
    });
    assert.equal(second, null);

    let list = await ctx.service.list();
    assert.equal(list.notifications.length, 1);
    assert.equal(list.unread, 1);

    await ctx.service.markRead(first.id);
    list = await ctx.service.list();
    assert.equal(list.unread, 0);

    await ctx.service.add({
      kind: 'task-due',
      titleKey: 'x',
      bodyKey: 'y',
      dedupeKey: 'other',
    });
    assert.equal((await ctx.service.list()).unread, 1);
    await ctx.service.markAllRead();
    assert.equal((await ctx.service.list()).unread, 0);
  } finally {
    ctx.close();
  }
});

test('clear removes every notification record', async () => {
  const ctx = setup();
  try {
    await ctx.service.add({ kind: 'task-due', titleKey: 'x', bodyKey: 'y' });
    const before = await ctx.service.list();
    assert.ok(before.notifications.length > 0);
    await ctx.service.clear();
    const after = await ctx.service.list();
    assert.equal(after.notifications.length, 0);
    assert.equal(after.unread, 0);
  } finally {
    ctx.close();
  }
});

test('the master switch and per-kind switches stop new records', async () => {
  const ctx = setup({ enabled: false });
  try {
    assert.equal(
      await ctx.service.add({ kind: 'task-due', titleKey: 'x', bodyKey: 'y' }),
      null,
    );
    ctx.settings.notifications = normaliseNotificationSettings({ tasks: false });
    assert.equal(
      await ctx.service.add({ kind: 'task-due', titleKey: 'x', bodyKey: 'y' }),
      null,
    );
    assert.ok(
      await ctx.service.add({ kind: 'routine-due', titleKey: 'x', bodyKey: 'y' }),
    );
  } finally {
    ctx.close();
  }
});

test('quiet hours suppress tray balloons but keep the record', async () => {
  const ctx = setup({
    quietHours: { enabled: true, from: '23:00', to: '08:00' },
  });
  try {
    // 09:30 is outside the quiet window, so this one is visible.
    await ctx.service.add({ kind: 'task-due', titleKey: 'x', bodyKey: 'y' });
    let tray = await ctx.service.forTray();
    assert.equal(tray.notifications.length, 1);

    const quietService = createNotificationsService({
      file: path.join(ctx.root, 'state', 'notifications.json'),
      settingsProvider: () => ({
        general: { language: 'en' },
        notifications: normaliseNotificationSettings({
          quietHours: { enabled: true, from: '09:00', to: '10:00' },
        }),
      }),
      boardService: null,
      now: () => new Date(2026, 10, 30, 9, 30),
    });
    tray = await quietService.forTray();
    assert.equal(tray.notifications.length, 0);
    assert.equal((await quietService.list()).notifications.length, 1);
    assert.equal(isQuiet({ quietHours: { enabled: true, from: '23:00', to: '08:00' } }, new Date(2026, 10, 30, 2, 0)), true);
  } finally {
    ctx.close();
  }
});

test('a routine with notify off produces no reminder and tray text follows the language', async () => {
  const ctx = setup();
  try {
    ctx.board.today = async () => ({
      date: '2026-11-30',
      routines: [
        {
          id: 'quiet-routine',
          title: 'Quiet routine',
          notify: false,
          schedule: { type: 'daily', time: '09:00' },
        },
      ],
      cards: [],
      overdue: [],
    });
    assert.equal((await ctx.service.check()).added, 0);

    ctx.settings.general.language = 'tr';
    await ctx.service.add({
      kind: 'routine-due',
      titleKey: 'x',
      bodyKey: 'y',
      params: { title: 'Sabah kontrolü', time: '09:00' },
    });
    const tray = await ctx.service.forTray();
    assert.equal(tray.notifications[0].title, 'Rutin zamanı');
    assert.match(tray.notifications[0].body, /Sabah kontrolü/);
  } finally {
    ctx.close();
  }
});

test('check creates routine, due and overdue notifications once', async () => {
  const ctx = setup();
  try {
    const first = await ctx.service.check();
    assert.equal(first.added, 3);
    const second = await ctx.service.check();
    assert.equal(second.added, 0);

    const list = await ctx.service.list();
    assert.equal(list.notifications.length, 3);
    assert.deepEqual(
      list.notifications.map((record) => record.kind).sort(),
      ['routine-due', 'task-due', 'task-overdue'],
    );
  } finally {
    ctx.close();
  }
});

test('balloon marking is idempotent and keeps the queue bounded', async () => {
  const ctx = setup();
  try {
    const record = await ctx.service.add({
      kind: 'system',
      titleKey: 'x',
      bodyKey: 'y',
    });
    const tray = await ctx.service.forTray();
    assert.equal(tray.notifications.length, 1);
    await ctx.service.markBalloon(record.id);
    assert.equal((await ctx.service.forTray()).notifications.length, 0);
    await ctx.service.markBalloon(record.id);

    for (let index = 0; index < 205; index += 1) {
      await ctx.service.add({
        kind: 'system',
        titleKey: 'x',
        bodyKey: 'y',
        dedupeKey: `bulk-${index}`,
      });
    }
    assert.equal((await ctx.service.list()).notifications.length, 200);
  } finally {
    ctx.close();
  }
});
