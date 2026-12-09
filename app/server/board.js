import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { atomicWrite } from './atomic.js';
import { parseJson } from './json.js';

export class BoardError extends Error {
  constructor(message, code = 'board-error') {
    super(message);
    this.name = 'BoardError';
    this.code = code;
  }
}

const STATUSES = new Set(['todo', 'doing', 'done']);
const KINDS = new Set(['temporary', 'permanent']);
const PRIORITIES = new Set(['low', 'normal', 'high']);
const SOURCES = new Set(['manual', 'memory_log', 'routine', 'agent']);
const SCHEDULE_TYPES = new Set(['daily', 'weekly', 'monthly']);
const ARCHIVE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

function localDate(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function localStamp(date = new Date()) {
  return localDate(date).replaceAll('-', '');
}

function cleanText(value, max = 200) {
  const text = String(value ?? '').trim();
  return text.length > max ? text.slice(0, max) : text;
}

function optionalText(value) {
  const text = cleanText(value, 120);
  return text.length > 0 ? text : null;
}

function normaliseDate(value) {
  if (!value) {
    return null;
  }
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function normaliseTime(value) {
  const text = String(value ?? '');
  return /^\d{2}:\d{2}$/.test(text) ? text : null;
}

function normaliseCard(card) {
  return {
    startDate: null,
    time: null,
    quickNoteId: null,
    ...card,
  };
}

function normaliseSchedule(schedule) {
  const allowed = new Set([...SCHEDULE_TYPES, 'once']);
  const type = allowed.has(schedule?.type) ? schedule.type : 'daily';
  const time = /^\d{2}:\d{2}$/.test(String(schedule?.time ?? '')) ? schedule.time : '09:00';
  const days = Array.isArray(schedule?.days)
    ? [...new Set(schedule.days.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))]
    : [];
  const dayOfMonth = Number.isInteger(Number(schedule?.dayOfMonth))
    ? Math.min(31, Math.max(1, Number(schedule.dayOfMonth)))
    : 1;
  return { type, time, days, dayOfMonth, onDate: normaliseDate(schedule?.onDate) };
}

function normaliseReminders(value) {
  return {
    h24: value?.h24 !== false,
    h12: value?.h12 !== false,
    m30: value?.m30 !== false,
    atTime: value?.atTime !== false,
  };
}

function normaliseRoutine(routine) {
  return {
    ...routine,
    kind: routine.kind === 'system' ? 'system' : 'routine',
    note: cleanText(routine.note ?? '', 2000),
    schedule: normaliseSchedule(routine.schedule ?? {}),
    reminders: normaliseReminders(routine.reminders),
    archivedAt: routine.archivedAt ?? null,
  };
}

export function createBoardService({ memoryRoot, logger, now = () => new Date() }) {
  const tasksDir = path.join(memoryRoot, 'tasks');
  const boardFile = path.join(tasksDir, 'board.json');
  const archiveDir = path.join(memoryRoot, '_archived', 'tasks');
  const archiveFile = path.join(archiveDir, 'archive.json');
  const routinesFile = path.join(memoryRoot, 'system', 'routines.json');

  async function readBoard() {
    try {
      const parsed = parseJson(await fsp.readFile(boardFile, 'utf8'), 'board.json');
      return {
        version: 2,
        cards: Array.isArray(parsed.cards) ? parsed.cards.map(normaliseCard) : [],
      };
    } catch (error) {
      if (error.code === 'ENOENT') {
        return { version: 1, cards: [] };
      }
      throw error;
    }
  }

  async function writeBoard(board) {
    await fsp.mkdir(tasksDir, { recursive: true });
    await atomicWrite(boardFile, `${JSON.stringify({ ...board, version: 2 }, null, 2)}\n`);
  }

  async function readArchive() {
    try {
      const parsed = parseJson(await fsp.readFile(archiveFile, 'utf8'), 'archive.json');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async function archiveCards(cards) {
    if (cards.length === 0) {
      return;
    }
    const archive = await readArchive();
    await fsp.mkdir(archiveDir, { recursive: true });
    archive.push(...cards);
    await atomicWrite(archiveFile, `${JSON.stringify(archive, null, 2)}\n`);
  }

  async function archiveExpired(board) {
    const cutoff = now().getTime() - ARCHIVE_AFTER_MS;
    const expired = [];
    const remaining = [];
    for (const card of board.cards) {
      if (
        card.kind === 'temporary' &&
        card.status === 'done' &&
        card.doneAt &&
        Date.parse(card.doneAt) < cutoff
      ) {
        expired.push({ ...card, archivedAt: now().toISOString() });
      } else {
        remaining.push(card);
      }
    }
    if (expired.length > 0) {
      board.cards = remaining;
      await writeBoard(board);
      await archiveCards(expired);
      logger?.info(`board: archived ${expired.length} completed card(s)`);
    }
    return board;
  }

  function nextId(board, date) {
    const prefix = `t_${localStamp(date)}_`;
    const used = board.cards
      .filter((card) => String(card.id).startsWith(prefix))
      .map((card) => Number(String(card.id).slice(prefix.length)))
      .filter(Number.isFinite);
    const next = used.length > 0 ? Math.max(...used) + 1 : 1;
    return `${prefix}${String(next).padStart(4, '0')}`;
  }

  async function list() {
    const board = await archiveExpired(await readBoard());
    return board;
  }

  async function createCard(input = {}) {
    const board = await readBoard();
    const date = now();
    const title = cleanText(input.title);
    if (title.length === 0) {
      throw new BoardError('title is required', 'invalid-card');
    }
    const status = STATUSES.has(input.status) ? input.status : 'todo';
    const startDate = normaliseDate(input.startDate);
    const due = normaliseDate(input.due);
    if (startDate && due && startDate > due) {
      throw new BoardError('start date must be before the due date', 'invalid-card');
    }
    const card = {
      id: nextId(board, date),
      title,
      note: cleanText(input.note, 4000),
      status,
      kind: KINDS.has(input.kind) ? input.kind : 'temporary',
      department: optionalText(input.department),
      project: optionalText(input.project),
      startDate,
      due,
      time: normaliseTime(input.time),
      quickNoteId: input.quickNoteId ?? null,
      priority: PRIORITIES.has(input.priority) ? input.priority : 'normal',
      createdAt: date.toISOString(),
      updatedAt: date.toISOString(),
      doneAt: status === 'done' ? date.toISOString() : null,
      source: SOURCES.has(input.source) ? input.source : 'manual',
      history: [{ at: date.toISOString(), from: null, to: status, by: input.source === 'agent' ? 'agent' : 'ui' }],
    };
    board.cards.push(card);
    await writeBoard(board);
    return card;
  }

  async function updateCard(id, patch = {}) {
    const board = await readBoard();
    const index = board.cards.findIndex((card) => card.id === id);
    if (index === -1) {
      throw new BoardError(`card not found: ${id}`, 'card-not-found');
    }
    const card = board.cards[index];
    const next = { ...card };
    if (patch.title !== undefined) {
      const title = cleanText(patch.title);
      if (title.length === 0) {
        throw new BoardError('title cannot be empty', 'invalid-card');
      }
      next.title = title;
    }
    if (patch.note !== undefined) {
      next.note = cleanText(patch.note, 4000);
    }
    if (patch.due !== undefined) {
      next.due = normaliseDate(patch.due);
    }
    if (patch.startDate !== undefined) {
      next.startDate = normaliseDate(patch.startDate);
    }
    if (patch.time !== undefined) {
      next.time = normaliseTime(patch.time);
    }
    if (patch.quickNoteId !== undefined) {
      next.quickNoteId = patch.quickNoteId ?? null;
    }
    if (next.startDate && next.due && next.startDate > next.due) {
      throw new BoardError('start date must be before the due date', 'invalid-card');
    }
    if (patch.kind !== undefined && KINDS.has(patch.kind)) {
      next.kind = patch.kind;
    }
    if (patch.priority !== undefined && PRIORITIES.has(patch.priority)) {
      next.priority = patch.priority;
    }
    if (patch.department !== undefined) {
      next.department = optionalText(patch.department);
    }
    if (patch.project !== undefined) {
      next.project = optionalText(patch.project);
    }
    if (patch.status !== undefined) {
      if (!STATUSES.has(patch.status)) {
        throw new BoardError('invalid status', 'invalid-card');
      }
      if (patch.status !== card.status) {
        next.status = patch.status;
        next.history = [
          ...(Array.isArray(card.history) ? card.history : []),
          {
            at: now().toISOString(),
            from: card.status,
            to: patch.status,
            by: patch.by === 'agent' ? 'agent' : 'ui',
          },
        ];
        next.doneAt = patch.status === 'done' ? now().toISOString() : null;
      }
    }
    next.updatedAt = now().toISOString();
    board.cards[index] = next;
    await writeBoard(board);
    return next;
  }

  async function archiveCard(id) {
    const board = await readBoard();
    const index = board.cards.findIndex((card) => card.id === id);
    if (index === -1) {
      throw new BoardError(`card not found: ${id}`, 'card-not-found');
    }
    const [card] = board.cards.splice(index, 1);
    await writeBoard(board);
    await archiveCards([{ ...card, archivedAt: now().toISOString() }]);
    return { archived: true };
  }

  async function deleteCard(id) {
    const board = await readBoard();
    const index = board.cards.findIndex((card) => card.id === id);
    if (index === -1) {
      throw new BoardError(`card not found: ${id}`, 'card-not-found');
    }
    const [card] = board.cards.splice(index, 1);
    await writeBoard(board);
    return { deleted: true, id, title: card.title };
  }

  async function completeByTitle({ title, project, department, source = 'agent' }) {
    const wanted = cleanText(title).toLowerCase();
    if (wanted.length === 0) {
      throw new BoardError('title is required', 'invalid-card');
    }
    const board = await readBoard();
    const open = board.cards.filter((card) => card.status !== 'done');
    const match =
      open.find((card) => card.title.toLowerCase() === wanted) ??
      open.find((card) => card.title.toLowerCase().includes(wanted) || wanted.includes(card.title.toLowerCase()));
    if (match) {
      return updateCard(match.id, { status: 'done', by: 'agent' });
    }
    return createCard({
      title,
      status: 'done',
      kind: 'temporary',
      project,
      department,
      source,
    });
  }

  async function readRoutines() {
    try {
      const parsed = parseJson(await fsp.readFile(routinesFile, 'utf8'), 'routines.json');
      return {
        version: 2,
        routines: Array.isArray(parsed.routines) ? parsed.routines.map(normaliseRoutine) : [],
      };
    } catch (error) {
      if (error.code === 'ENOENT') {
        return { version: 1, routines: [] };
      }
      throw error;
    }
  }

  async function writeRoutines(value) {
    await fsp.mkdir(path.dirname(routinesFile), { recursive: true });
    await atomicWrite(routinesFile, `${JSON.stringify(value, null, 2)}\n`);
  }

  function scheduleMatches(schedule, date) {
    if (schedule.type === 'once') {
      return schedule.onDate === localDate(date);
    }
    if (schedule.type === 'weekly') {
      return Array.isArray(schedule.days) && schedule.days.includes(date.getDay());
    }
    if (schedule.type === 'monthly') {
      return Number(schedule.dayOfMonth) === date.getDate();
    }
    return true;
  }

  function routineDoneToday(routine, date) {
    return routine.lastDoneAt && localDate(new Date(routine.lastDoneAt)) === localDate(date);
  }

  async function listRoutines() {
    const value = await readRoutines();
    return {
      version: 2,
      routines: value.routines.filter((routine) => !routine.archivedAt),
    };
  }

  function routineKey(title) {
    return String(title ?? '')
      .toLocaleLowerCase('en')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function scheduleKey(schedule) {
    return [
      schedule.type,
      schedule.time,
      [...(schedule.days ?? [])].sort().join(','),
      schedule.dayOfMonth,
      schedule.onDate ?? '',
    ].join('|');
  }

  async function createRoutine(input = {}) {
    const value = await readRoutines();
    const title = cleanText(input.title);
    if (title.length === 0) {
      throw new BoardError('title is required', 'invalid-routine');
    }
    const date = now();
    const schedule = normaliseSchedule(input.schedule);
    if (schedule.type === 'once' && !schedule.onDate) {
      throw new BoardError('a one-time routine needs a date', 'invalid-routine');
    }

    // Routines are global. The same title and schedule from another bot must
    // not become a second routine; merge the short source note instead.
    const key = routineKey(title);
    const scheduleSignature = scheduleKey(schedule);
    const same = value.routines.find(
      (item) =>
        !item.archivedAt &&
        routineKey(item.title) === key &&
        scheduleKey(item.schedule) === scheduleSignature,
    );
    if (same) {
      const extra = cleanText(input.note ?? '', 2000);
      if (extra && !same.note.includes(extra)) {
        same.note = [same.note, extra].filter(Boolean).join('\n').slice(0, 2000);
      }
      await writeRoutines(value);
      return { ...same, duplicate: true, merged: true };
    }

    const similar = value.routines
      .filter((item) => !item.archivedAt && routineKey(item.title) === key)
      .map((item) => ({ id: item.id, title: item.title, schedule: item.schedule }));

    const routine = {
      id: `r_${date.getTime()}_${randomBytes(2).toString('hex')}`,
      title,
      note: cleanText(input.note ?? '', 2000),
      kind: 'routine',
      schedule,
      timezone: input.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
      department: optionalText(input.department),
      project: optionalText(input.project),
      active: input.active !== false,
      notify: input.notify !== false,
      reminders: normaliseReminders(input.reminders),
      archivedAt: null,
      lastDoneAt: null,
      createdAt: date.toISOString(),
    };
    value.routines.push(routine);
    await writeRoutines(value);
    return similar.length > 0 ? { ...routine, similar } : routine;
  }

  async function updateRoutine(id, patch = {}) {
    const value = await readRoutines();
    const index = value.routines.findIndex((routine) => routine.id === id);
    if (index === -1) {
      throw new BoardError(`routine not found: ${id}`, 'routine-not-found');
    }
    const routine = { ...value.routines[index] };
    if (patch.title !== undefined) {
      const title = cleanText(patch.title);
      if (title.length === 0) {
        throw new BoardError('title cannot be empty', 'invalid-routine');
      }
      routine.title = title;
    }
    if (patch.note !== undefined) {
      routine.note = cleanText(patch.note, 2000);
    }
    if (patch.schedule !== undefined) {
      routine.schedule = normaliseSchedule(patch.schedule);
      if (routine.schedule.type === 'once' && !routine.schedule.onDate) {
        throw new BoardError('a one-time routine needs a date', 'invalid-routine');
      }
    }
    if (patch.reminders !== undefined) {
      routine.reminders = normaliseReminders(patch.reminders);
    }
    if (patch.active !== undefined) {
      routine.active = patch.active === true;
    }
    if (patch.notify !== undefined) {
      routine.notify = patch.notify === true;
    }
    if (patch.department !== undefined) {
      routine.department = optionalText(patch.department);
    }
    if (patch.project !== undefined) {
      routine.project = optionalText(patch.project);
    }
    value.routines[index] = routine;
    await writeRoutines(value);
    return routine;
  }

  async function archiveRoutine(id) {
    return updateRoutine(id, { active: false });
  }

  async function deleteRoutine(id) {
    const value = await readRoutines();
    const index = value.routines.findIndex((routine) => routine.id === id);
    if (index === -1) {
      throw new BoardError(`routine not found: ${id}`, 'routine-not-found');
    }
    if (value.routines[index].kind === 'system') {
      throw new BoardError('system routines cannot be deleted', 'system-routine');
    }
    const [routine] = value.routines.splice(index, 1);
    await writeRoutines(value);
    return { deleted: true, id, title: routine.title };
  }

  async function routineDone(id) {
    const value = await readRoutines();
    const routine = value.routines.find((item) => item.id === id);
    if (!routine) {
      throw new BoardError(`routine not found: ${id}`, 'routine-not-found');
    }
    const date = now();
    if (routineDoneToday(routine, date)) {
      return { routine, card: null, alreadyDone: true };
    }
    routine.lastDoneAt = date.toISOString();
    if (routine.schedule?.type === 'once') {
      routine.archivedAt = date.toISOString();
    }
    await writeRoutines(value);
    const card = await createCard({
      title: routine.title,
      status: 'done',
      kind: 'temporary',
      department: routine.department,
      project: routine.project,
      source: 'routine',
    });
    return { routine, card };
  }

  function atTime(dateText, timeText) {
    const date = new Date(`${dateText}T${timeText || '09:00'}:00`);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  async function occurrences({ from, to } = {}) {
    const board = await archiveExpired(await readBoard());
    const start = normaliseDate(from) ?? localDate(now());
    const end = normaliseDate(to) ?? start;
    const items = [];

    for (const card of board.cards) {
      if (card.status === 'done') {
        continue;
      }
      const first = card.startDate ?? card.due;
      const last = card.due ?? card.startDate;
      if (!first || !last || first > end || last < start) {
        continue;
      }
      const date = card.due ?? card.startDate;
      const dueAt = atTime(date, card.time);
      items.push({
        id: `card:${card.id}`,
        kind: 'card',
        title: card.title,
        date,
        time: card.time,
        dueAt: dueAt?.toISOString() ?? null,
        startDate: card.startDate,
        endDate: card.due,
        status: card.status,
        project: card.project,
        department: card.department,
        reminders: null,
        source: card.source,
        createdAt: card.createdAt ?? null,
      });
    }

    // Routines are not projected onto future calendar days. A routine appears
    // only when its own day is TODAY; the calendar grid is for dated cards.
    const today = localDate(now());
    const todayInRange = today >= start && today <= end;
    const todayDate = new Date(`${today}T00:00:00`);
    for (const routine of (await readRoutines()).routines) {
      if (!todayInRange || routine.active === false || routine.archivedAt) {
        continue;
      }
      if (!scheduleMatches(routine.schedule, todayDate)) {
        continue;
      }
      const dueAt = atTime(today, routine.schedule.time);
      items.push({
        id: `routine:${routine.id}:${today}`,
        kind: 'routine',
        title: routine.title,
        date: today,
        time: routine.schedule.time,
        dueAt: dueAt?.toISOString() ?? null,
        status:
          routine.lastDoneAt && localDate(new Date(routine.lastDoneAt)) === today
            ? 'done'
            : 'todo',
        project: routine.project,
        department: routine.department,
        reminders: routine.reminders,
        source: 'routine',
        routineId: routine.id,
        createdAt: routine.createdAt ?? null,
      });
    }

    items.sort((left, right) => String(left.dueAt).localeCompare(String(right.dueAt)));
    return { from: start, to: end, items };
  }

  async function upcoming({ from, to } = {}) {
    const board = await archiveExpired(await readBoard());
    const start = normaliseDate(from) ?? localDate(now());
    const end = normaliseDate(to) ?? start;
    const cards = board.cards.filter((card) => {
      if (card.status === 'done') {
        return false;
      }
      const first = card.startDate ?? card.due;
      const last = card.due ?? card.startDate;
      return first && last && first <= end && last >= start;
    });
    const routines = (await readRoutines()).routines
      .filter((routine) => routine.active !== false && !routine.archivedAt)
      .filter((routine) => {
        if (routine.schedule?.type === 'once') {
          return routine.schedule.onDate >= start && routine.schedule.onDate <= end;
        }
        return true;
      });
    return { from: start, to: end, cards, routines };
  }

  async function today() {
    const board = await archiveExpired(await readBoard());
    const date = now();
    const day = localDate(date);
    const cards = board.cards.filter(
      (card) => card.status !== 'done' && card.due && card.due <= day,
    );
    const routines = (await readRoutines()).routines.filter(
      (routine) =>
        routine.active !== false &&
        !routine.archivedAt &&
        !routineDoneToday(routine, date) &&
        scheduleMatches(routine.schedule, date),
    );
    return {
      date: day,
      cards,
      routines,
      overdue: cards.filter((card) => card.due < day),
    };
  }

  return {
    list,
    createCard,
    updateCard,
    archiveCard,
    deleteCard,
    completeByTitle,
    listRoutines,
    createRoutine,
    updateRoutine,
    archiveRoutine,
    deleteRoutine,
    routineDone,
    today,
    upcoming,
    occurrences,
  };
}
