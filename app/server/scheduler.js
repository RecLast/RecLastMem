import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite, readIfExists } from './atomic.js';
import { parseJson } from './json.js';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const TICK_MS = 60_000;
const HISTORY_LIMIT = 30;

function parseTime(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? ''));
  if (!match) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) {
    return null;
  }
  return { hours, minutes };
}

function atTime(base, time) {
  const parsed = parseTime(time);
  if (!parsed) {
    return null;
  }
  const date = new Date(base);
  date.setHours(parsed.hours, parsed.minutes, 0, 0);
  return date;
}

/** Most recent scheduled moment at or before now. */
export function scheduledFor(now, time) {
  return atTime(now, time);
}

export function isDailyDue({ now, schedule, lastRun }) {
  if (!schedule?.enabled) {
    return { due: false, reason: 'disabled' };
  }
  const scheduled = atTime(now, schedule.time);
  if (!scheduled || now < scheduled) {
    return { due: false, reason: 'not-yet' };
  }
  if (lastRun && new Date(lastRun) >= scheduled) {
    return { due: false, reason: 'already-ran', scheduled };
  }
  return { due: true, scheduled };
}

export function isWeeklyDue({ now, schedule, lastRun }) {
  if (!schedule?.enabled) {
    return { due: false, reason: 'disabled' };
  }
  const dayIndex = DAYS.indexOf(String(schedule.day ?? '').toLowerCase());
  if (dayIndex === -1) {
    return { due: false, reason: 'invalid-day' };
  }

  const scheduled = atTime(now, schedule.time);
  if (!scheduled) {
    return { due: false, reason: 'invalid-time' };
  }
  const delta = (scheduled.getDay() - dayIndex + 7) % 7;
  scheduled.setDate(scheduled.getDate() - delta);

  if (now < scheduled) {
    return { due: false, reason: 'not-yet' };
  }
  if (lastRun && new Date(lastRun) >= scheduled) {
    return { due: false, reason: 'already-ran', scheduled };
  }
  return { due: true, scheduled };
}

/**
 * Runs daily and weekly routines. Handlers are injected so the scheduler stays
 * testable and knows nothing about git, graphify or the manifest.
 */
export function createScheduler({
  settings,
  stateFile,
  handlers = {},
  logger,
  now = () => new Date(),
  intervalMs = TICK_MS,
}) {
  let daily = settings?.routines?.daily ?? { enabled: false };
  let weekly = settings?.routines?.weekly ?? { enabled: false };
  let state = { lastDaily: null, lastWeekly: null, history: [] };
  let timer = null;
  let loaded = false;
  let running = false;

  async function load() {
    if (loaded) {
      return;
    }
    const raw = await readIfExists(stateFile);
    if (raw) {
      try {
        const parsed = parseJson(raw, stateFile);
        state = {
          lastDaily: parsed.lastDaily ?? null,
          lastWeekly: parsed.lastWeekly ?? null,
          history: Array.isArray(parsed.history) ? parsed.history.slice(-HISTORY_LIMIT) : [],
        };
      } catch {
        state = { lastDaily: null, lastWeekly: null, history: [] };
      }
    }
    loaded = true;
  }

  async function save() {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    await atomicWrite(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  }

  function record(routine, result) {
    state.history.push({
      at: now().toISOString(),
      routine,
      ok: result.ok,
      detail: result.detail ?? null,
      error: result.error ?? null,
    });
    state.history = state.history.slice(-HISTORY_LIMIT);
  }

  async function runRoutine(name, handler) {
    if (typeof handler !== 'function') {
      return { ok: false, error: 'no handler' };
    }
    try {
      const detail = await handler();
      logger?.info(`routine ${name}: ok`);
      return { ok: true, detail: detail ?? null };
    } catch (error) {
      logger?.error(`routine ${name} failed: ${error.message}`);
      return { ok: false, error: error.message };
    }
  }

  async function tick() {
    if (running) {
      return { skipped: true };
    }
    running = true;
    try {
      await load();
      const moment = now();
      const executed = [];

      const dailyCheck = isDailyDue({ now: moment, schedule: daily, lastRun: state.lastDaily });
      if (dailyCheck.due) {
        const result = await runRoutine('daily', handlers.daily);
        state.lastDaily = moment.toISOString();
        record('daily', result);
        executed.push({ routine: 'daily', ...result });
      }

      const weeklyCheck = isWeeklyDue({ now: moment, schedule: weekly, lastRun: state.lastWeekly });
      if (weeklyCheck.due) {
        const result = await runRoutine('weekly', handlers.weekly);
        state.lastWeekly = moment.toISOString();
        record('weekly', result);
        executed.push({ routine: 'weekly', ...result });
      }

      if (typeof handlers.minute === 'function') {
        try {
          await handlers.minute();
        } catch (error) {
          logger?.error(`scheduler minute: ${error.message}`);
        }
      }

      if (executed.length > 0) {
        await save();
      }
      return { executed };
    } finally {
      running = false;
    }
  }

  return {
    tick,
    reconfigure(nextSettings) {
      daily = nextSettings?.routines?.daily ?? { enabled: false };
      weekly = nextSettings?.routines?.weekly ?? { enabled: false };
    },
    async history() {
      await load();
      return { lastDaily: state.lastDaily, lastWeekly: state.lastWeekly, history: state.history };
    },
    start() {
      if (timer) {
        return;
      }
      timer = setInterval(() => {
        tick().catch((error) => logger?.error(`scheduler: ${error.message}`));
      }, intervalMs);
      timer.unref?.();
      tick().catch((error) => logger?.error(`scheduler: ${error.message}`));
    },
    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}
