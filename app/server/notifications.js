import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWrite } from './atomic.js';
import { parseJson } from './json.js';
import { renderNotification } from './notification-text.js';

export const DEFAULT_NOTIFICATION_SETTINGS = {
  enabled: true,
  routines: true,
  tasks: true,
  overdue: true,
  sound: true,
  uiToast: true,
  trayBalloon: true,
  quietHours: { enabled: false, from: '23:00', to: '08:00' },
  reminderTypes: { h24: true, h12: true, m30: true },
};

const MAX_RECORDS = 200;

export function normaliseNotificationSettings(value = {}) {
  const source = value && typeof value === 'object' ? value : {};
  const quiet = source.quietHours && typeof source.quietHours === 'object' ? source.quietHours : {};
  return {
    enabled: source.enabled !== false,
    routines: source.routines !== false,
    tasks: source.tasks !== false,
    overdue: source.overdue !== false,
    sound: source.sound !== false,
    uiToast: source.uiToast !== false,
    trayBalloon: source.trayBalloon !== false,
    quietHours: {
      enabled: quiet.enabled === true,
      from: /^\d{2}:\d{2}$/.test(String(quiet.from ?? '')) ? quiet.from : '23:00',
      to: /^\d{2}:\d{2}$/.test(String(quiet.to ?? '')) ? quiet.to : '08:00',
    },
    reminderTypes: {
      h24: source.reminderTypes?.h24 !== false,
      h12: source.reminderTypes?.h12 !== false,
      m30: source.reminderTypes?.m30 !== false,
    },
  };
}

function minutes(value) {
  const [hours, mins] = String(value).split(':').map(Number);
  return hours * 60 + mins;
}

export function isQuiet(settings, date = new Date()) {
  const quiet = settings?.quietHours;
  if (!quiet?.enabled) {
    return false;
  }
  const now = date.getHours() * 60 + date.getMinutes();
  const from = minutes(quiet.from ?? '23:00');
  const to = minutes(quiet.to ?? '08:00');
  return from <= to ? now >= from && now < to : now >= from || now < to;
}

export function createNotificationsService({
  file,
  settingsProvider,
  boardService,
  logger,
  now = () => new Date(),
}) {
  let cache = null;

  function settings() {
    return normaliseNotificationSettings(settingsProvider?.()?.notifications);
  }

  async function read() {
    if (cache) {
      return cache;
    }
    try {
      const parsed = parseJson(await fsp.readFile(file, 'utf8'), 'notifications.json');
      cache = Array.isArray(parsed.records) ? parsed.records : [];
    } catch (error) {
      if (error.code !== 'ENOENT') {
        logger?.warn(`notifications: cannot read ${file}: ${error.message}`);
      }
      cache = [];
    }
    return cache;
  }

  async function write() {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await atomicWrite(file, `${JSON.stringify({ records: cache }, null, 2)}\n`);
  }

  async function add({ kind, titleKey, bodyKey, params = {}, dedupeKey = null }) {
    const config = settings();
    if (!config.enabled) {
      return null;
    }
    if (kind === 'routine-due' && !config.routines) {
      return null;
    }
    if (kind === 'task-due' && !config.tasks) {
      return null;
    }
    if (kind === 'task-overdue' && !config.overdue) {
      return null;
    }

    const records = await read();
    if (dedupeKey && records.some((record) => record.dedupeKey === dedupeKey)) {
      return null;
    }
    const record = {
      id: randomUUID(),
      kind,
      titleKey,
      bodyKey,
      params,
      createdAt: now().toISOString(),
      readAt: null,
      balloonShownAt: null,
      dedupeKey,
    };
    records.push(record);
    if (records.length > MAX_RECORDS) {
      records.splice(0, records.length - MAX_RECORDS);
    }
    await write();
    logger?.info(`notification: ${kind}`);
    return record;
  }

  async function list({ unreadOnly = false } = {}) {
    const records = await read();
    const items = unreadOnly ? records.filter((record) => !record.readAt) : records;
    return {
      notifications: [...items].reverse(),
      unread: records.filter((record) => !record.readAt).length,
    };
  }

  async function markRead(id) {
    const records = await read();
    const record = records.find((item) => item.id === id);
    if (!record) {
      return { read: false };
    }
    record.readAt = record.readAt ?? now().toISOString();
    await write();
    return { read: true };
  }

  async function markAllRead() {
    const records = await read();
    const stamp = now().toISOString();
    for (const record of records) {
      record.readAt = record.readAt ?? stamp;
    }
    await write();
    return { read: records.length };
  }

  async function clear() {
    cache = [];
    await write();
    return { cleared: true };
  }

  async function forTray() {
    const config = settings();
    if (!config.enabled || !config.trayBalloon || isQuiet(config, now())) {
      return { notifications: [] };
    }
    const records = await read();
    const language = settingsProvider?.()?.general?.language === 'tr' ? 'tr' : 'en';
    const pending = records
      .filter((record) => !record.balloonShownAt && !record.readAt)
      .slice(-3);
    return {
      notifications: pending.map((record) => ({
        id: record.id,
        kind: record.kind,
        createdAt: record.createdAt,
        ...renderNotification(record, language),
      })),
    };
  }

  async function markBalloon(id) {
    const records = await read();
    const record = records.find((item) => item.id === id);
    if (!record) {
      return { shown: false };
    }
    record.balloonShownAt = record.balloonShownAt ?? now().toISOString();
    await write();
    return { shown: true };
  }

  async function checkReminders(moment, config) {
    if (typeof boardService?.occurrences !== 'function') {
      return 0;
    }
    const start = new Date(moment);
    const end = new Date(moment);
    end.setDate(end.getDate() + 2);
    const date = (value) =>
      `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
    const calendar = await boardService.occurrences({
      from: date(start),
      to: date(end),
    });
    const windows = [
      ['h24', 24 * 60 * 60 * 1000],
      ['h12', 12 * 60 * 60 * 1000],
      ['m30', 30 * 60 * 1000],
    ];
    let added = 0;
    for (const item of calendar.items ?? []) {
      if (item.status === 'done' || !item.dueAt) {
        continue;
      }
      if (item.reminders && item.reminders.h24 === false && item.reminders.h12 === false && item.reminders.m30 === false) {
        continue;
      }
      const due = new Date(item.dueAt).getTime();
      for (const [type, offset] of windows) {
        if (!config.reminderTypes[type]) {
          continue;
        }
        if (item.reminders && item.reminders[type] === false) {
          continue;
        }
        const reminderAt = due - offset;
        if (moment.getTime() < reminderAt || moment.getTime() - reminderAt >= 120000) {
          continue;
        }
        if (item.createdAt && new Date(item.createdAt).getTime() > reminderAt) {
          continue;
        }
        const record = await add({
          kind: 'reminder',
          titleKey: `notifications.reminder.${type}.title`,
          bodyKey: `notifications.reminder.${type}.body`,
          params: { title: item.title, time: item.time ?? '' },
          dedupeKey: `reminder:${item.id}:${type}`,
        });
        if (record) {
          added += 1;
        }
      }
    }
    return added;
  }

  async function check() {
    const config = settings();
    if (!config.enabled || !boardService) {
      return { added: 0 };
    }

    const moment = now();
    let reminderCount = 0;
    try {
      reminderCount = await checkReminders(moment, config);
    } catch (error) {
      logger?.warn(`notifications: reminders failed: ${error.message}`);
    }
    const time = `${String(moment.getHours()).padStart(2, '0')}:${String(moment.getMinutes()).padStart(2, '0')}`;
    const day = await boardService.today();
    let added = 0;

    if (config.routines) {
      for (const routine of day.routines) {
        if (routine.notify === false || (routine.schedule?.time ?? '00:00') > time) {
          continue;
        }
        const record = await add({
          kind: 'routine-due',
          titleKey: 'notifications.kinds.routineDue.title',
          bodyKey: 'notifications.kinds.routineDue.body',
          params: { title: routine.title, time: routine.schedule?.time ?? '' },
          dedupeKey: `routine:${routine.id}:${day.date}`,
        });
        if (record) {
          added += 1;
        }
      }
    }

    if (time >= '09:00' && config.tasks) {
      for (const card of day.cards.filter((item) => item.due === day.date)) {
        const record = await add({
          kind: 'task-due',
          titleKey: 'notifications.kinds.taskDue.title',
          bodyKey: 'notifications.kinds.taskDue.body',
          params: { title: card.title, due: card.due },
          dedupeKey: `task:${card.id}:${day.date}`,
        });
        if (record) {
          added += 1;
        }
      }
    }

    if (time >= '09:00' && config.overdue) {
      for (const card of day.overdue) {
        const record = await add({
          kind: 'task-overdue',
          titleKey: 'notifications.kinds.taskOverdue.title',
          bodyKey: 'notifications.kinds.taskOverdue.body',
          params: { title: card.title, due: card.due },
          dedupeKey: `overdue:${card.id}:${day.date}`,
        });
        if (record) {
          added += 1;
        }
      }
    }

    return { added: added + reminderCount };
  }

  return {
    add,
    check,
    list,
    clear,
    markRead,
    markAllRead,
    forTray,
    markBalloon,
    settings,
  };
}

export function notificationStateFile(configDir) {
  return path.join(configDir, 'state', 'notifications.json');
}

export function ensureNotificationFile(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
}
