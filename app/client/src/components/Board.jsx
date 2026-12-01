import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Section, Switch, confirmAction, paletteStyle, Tick } from './ui.jsx';
import TodayBoard from './TodayBoard.jsx';
import QuickNotePage from './QuickNotePage.jsx';
import { Dialog } from './Dialog.jsx';

const COLUMNS = [
  ['todo', 'board.todo'],
  ['doing', 'board.doing'],
  ['done', 'board.done'],
];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
// Display order starts on Monday; stored values stay JavaScript getDay() (0=Sunday)
// so existing routines keep working without a migration.
const DAY_ORDER = [
  ['monday', 1],
  ['tuesday', 2],
  ['wednesday', 3],
  ['thursday', 4],
  ['friday', 5],
  ['saturday', 6],
  ['sunday', 0],
];
const COLUMN_COLORS = {
  todo: 'var(--danger)',
  doing: 'var(--warn)',
  done: 'var(--ok)',
};
const PRIORITY_META = {
  high: { level: 3, label: 'board.high', color: 'var(--danger)' },
  normal: { level: 2, label: 'board.normal', color: 'var(--accent)' },
  low: { level: 1, label: 'board.low', color: 'var(--border-strong)' },
};

function PriorityIcon({ level, color, title }) {
  return (
    <svg width="12" height="10" viewBox="0 0 12 10" role="img" aria-label={title} style={{ color }}>
      <title>{title}</title>
      {[0, 1, 2].map((index) => (
        <rect
          key={index}
          x={index * 4}
          y={8 - (index + 1) * 2.5}
          width="2.6"
          height={(index + 1) * 2.5}
          rx="0.8"
          fill="currentColor"
          opacity={index < level ? 1 : 0.25}
        />
      ))}
    </svg>
  );
}

function GripIcon() {
  return (
    <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true" className="muted">
      {[2, 6, 10].map((y) => (
        <g key={y}>
          <circle cx="3" cy={y} r="1" fill="currentColor" />
          <circle cx="7" cy={y} r="1" fill="currentColor" />
        </g>
      ))}
    </svg>
  );
}

function localDate(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Daily ticks reset at local midnight because only today's date counts. */
function routineIsDoneToday(routine) {
  return Boolean(routine?.lastDoneAt) && localDate(new Date(routine.lastDoneAt)) === localDate();
}

function Modal({ title, onClose, children }) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4"
      onClick={onClose}
    >
      <div
        className="card max-h-[85vh] w-full max-w-lg overflow-y-auto p-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center">
          <h3 className="section-title">{title}</h3>
          <button type="button" className="btn btn-ghost ml-auto h-7 w-7 p-0" onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function emptyCard() {
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return {
    title: '',
    note: '',
    due: localDate(tomorrow),
    startDate: localDate(today),
    time: '',
    project: '',
    department: '',
    projectCustom: '',
    departmentCustom: '',
    kind: 'temporary',
    priority: 'normal',
    status: 'todo',
  };
}

function customSelectValue(value, options) {
  if (!value) {
    return { select: '', custom: '' };
  }
  return options.includes(value)
    ? { select: value, custom: '' }
    : { select: '__custom__', custom: value };
}

function resolveSelect(select, custom) {
  return select === '__custom__' ? custom.trim() : select;
}

function emptyRoutine() {
  return {
    title: '',
    note: '',
    type: 'daily',
    time: '09:00',
    days: [1, 2, 3, 4, 5],
    dayOfMonth: 1,
    onDate: localDate(),
    project: '',
    department: '',
    projectCustom: '',
    departmentCustom: '',
    active: true,
    notify: true,
    reminders: { h24: true, h12: true, m30: true, atTime: true },
  };
}

export default function Board({ t, notify, onOpenSettings }) {
  const [view, setView] = useState('today');
  const [cards, setCards] = useState([]);
  const [routines, setRoutines] = useState([]);
  const [today, setToday] = useState(null);
  const [projects, setProjects] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [projectColors, setProjectColors] = useState({});
  const [departmentColors, setDepartmentColors] = useState({});
  const [monthCursor, setMonthCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [monthItems, setMonthItems] = useState([]);
  const [systemRoutines, setSystemRoutines] = useState({});
  const [projectFilter, setProjectFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [dayOpen, setDayOpen] = useState(null);
  const [quickNotes, setQuickNotes] = useState([]);
  const [quickText, setQuickText] = useState('');
  const [quickProject, setQuickProject] = useState('');
  const [quickDepartment, setQuickDepartment] = useState('');
  const [quickImages, setQuickImages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [cardModal, setCardModal] = useState(null);
  const [routineModal, setRoutineModal] = useState(null);

  const refresh = useCallback(async () => {
    const [board, routineList, todayData, projectList, departmentList, quickList, settingsData] =
      await Promise.all([
        api.board(),
        api.boardRoutines(),
        api.boardToday(),
        api.projects(),
        api.departments(),
        api.quickNotes(),
        api.routines(),
      ]);
    setCards(board.cards ?? []);
    setRoutines(routineList.routines ?? []);
    setToday(todayData);
    setProjects((projectList.active ?? []).map((project) => project.slug));
    setProjectColors(
      Object.fromEntries((projectList.active ?? []).map((project) => [project.slug, project.color])),
    );
    setDepartments((departmentList.active ?? []).map((department) => department.id));
    setDepartmentColors(
      Object.fromEntries(
        (departmentList.active ?? []).map((department) => [department.id, department.color]),
      ),
    );
    setQuickNotes(quickList.notes ?? []);
    setSystemRoutines(settingsData.routines ?? {});
  }, []);

  // The month grid needs the six week window that contains the visible month.
  useEffect(() => {
    if (view !== 'calendar') {
      return undefined;
    }
    let alive = true;
    const first = new Date(monthCursor.getFullYear(), monthCursor.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7;
    const from = new Date(first);
    from.setDate(from.getDate() - offset);
    const to = new Date(from);
    to.setDate(to.getDate() + 41);
    api
      .calendar(localDate(from), localDate(to))
      .then((data) => {
        if (alive) {
          setMonthItems(data.items ?? []);
        }
      })
      .catch((error) => {
        if (alive) {
          notify(error.message, 'error');
        }
      });
    return () => {
      alive = false;
    };
  }, [view, monthCursor, notify]);

  useEffect(() => {
    refresh().catch((error) => notify(error.message, 'error'));
  }, [refresh, notify]);

  async function moveCard(id, status) {
    try {
      await api.updateCard(id, { status });
      await refresh();
      window.setTimeout(() => {
        document.querySelector(`[data-card-id="${id}"]`)?.focus();
      }, 0);
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function saveCard() {
    if (!cardModal?.title?.trim()) {
      return;
    }
    setBusy(true);
    try {
      const payload = {
        title: cardModal.title,
        note: cardModal.note,
        startDate: cardModal.startDate || null,
        due: cardModal.due || null,
        time: cardModal.time || null,
        project: resolveSelect(cardModal.project, cardModal.projectCustom),
        department: resolveSelect(cardModal.department, cardModal.departmentCustom),
        kind: cardModal.kind,
        priority: cardModal.priority,
        status: cardModal.status,
      };
      if (cardModal.id) {
        await api.updateCard(cardModal.id, payload);
      } else {
        await api.createCard(payload);
      }
      setCardModal(null);
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function archiveCard(id) {
    if (!(await confirmAction(t('board.archiveConfirm')))) {
      return;
    }
    try {
      await api.archiveCard(id);
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function deleteCard(id, title) {
    if (!(await confirmAction(t('board.deleteCardConfirm', { title })))) {
      return;
    }
    setBusy(true);
    try {
      await api.deleteCard(id);
      setCardModal(null);
      await refresh();
      notify(t('common.deleted'), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveRoutine() {
    if (!routineModal?.title?.trim()) {
      return;
    }
    setBusy(true);
    try {
      const payload = {
        title: routineModal.title,
        note: routineModal.note,
        schedule: {
          type: routineModal.type,
          time: routineModal.time,
          days: routineModal.days,
          dayOfMonth: Number(routineModal.dayOfMonth),
          onDate: routineModal.type === 'once' ? routineModal.onDate : null,
        },
        project: resolveSelect(routineModal.project, routineModal.projectCustom),
        department: resolveSelect(routineModal.department, routineModal.departmentCustom),
        active: routineModal.active,
        notify: routineModal.notify,
        reminders: routineModal.reminders,
      };
      if (routineModal.id) {
        await api.updateRoutine(routineModal.id, payload);
      } else {
        await api.createRoutine(payload);
      }
      setRoutineModal(null);
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function deleteRoutine(id, title) {
    if (!(await confirmAction(t('board.deleteRoutineConfirm', { title })))) {
      return;
    }
    setBusy(true);
    try {
      await api.deleteRoutine(id);
      setRoutineModal(null);
      await refresh();
      notify(t('common.deleted'), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function markRoutineDone(id) {
    try {
      await api.routineDone(id);
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function toggleRoutine(id, patch) {
    try {
      await api.updateRoutine(id, patch);
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  function scheduleText(routine) {
    const time = routine.schedule?.time ?? '09:00';
    if (routine.schedule?.type === 'once') {
      return `${routine.schedule.onDate ?? ''} ${time}`;
    }
    if (routine.schedule?.type === 'weekly') {
      const days = (routine.schedule.days ?? [])
        .map((day) => t(`settings.days.${DAYS[day]}`))
        .join(', ');
      return t('board.everyWeek', { days, time });
    }
    if (routine.schedule?.type === 'monthly') {
      return t('board.everyMonth', { day: routine.schedule.dayOfMonth, time });
    }
    return t('board.everyDay', { time });
  }

  async function addQuickNote() {
    if (!quickText.trim()) {
      return;
    }
    try {
      await api.addQuickNote({
        text: quickText,
        project: quickProject || null,
        department: quickDepartment || null,
        images: quickImages,
      });
      setQuickText('');
      setQuickImages([]);
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function pickImages(event) {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    const encoded = await Promise.all(
      files.map(
        (file) =>
          new Promise((resolve) => {
            const reader = new window.FileReader();
            reader.onload = () => {
              const [prefix, base64] = String(reader.result).split(',');
              const mime = prefix.slice(5, prefix.indexOf(';'));
              resolve({ base64, mime, name: file.name });
            };
            reader.readAsDataURL(file);
          }),
      ),
    );
    setQuickImages((current) => [...current, ...encoded].slice(0, 6));
  }

  async function convertQuick(note, kind) {
    try {
      const title = note.text.split(/\r?\n/)[0].slice(0, 200);
      if (kind === 'card') {
        const card = await api.createCard({
          title,
          note: note.text,
          status: 'todo',
          due: localDate(),
          project: note.project,
          department: note.department,
          quickNoteId: note.id,
        });
        await api.markQuickConverted(note.id, { kind, id: card.id });
      } else {
        const routine = await api.createRoutine({
          title,
          note: note.text,
          schedule: { type: 'once', time: '09:00', onDate: localDate() },
          project: note.project,
          department: note.department,
        });
        await api.markQuickConverted(note.id, { kind, id: routine.id });
      }
      await api.archiveQuickNote(note.id);
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function archiveQuick(id) {
    try {
      await api.archiveQuickNote(id);
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  const todayDate = localDate();
  const virtualRoutines = (today?.routines ?? []).map((routine) => ({
    id: `routine:${routine.id}:${todayDate}`,
    title: routine.title,
    status: 'todo',
    kind: 'temporary',
    source: 'routine',
    routineId: routine.id,
    project: routine.project,
    department: routine.department,
    time: routine.schedule?.time,
    due: todayDate,
    virtual: true,
  }));
  const allCards = [...cards, ...virtualRoutines];

  const filteredMonthItems = monthItems.filter((item) => {
    if (projectFilter && item.project !== projectFilter) {
      return false;
    }
    if (departmentFilter && item.department !== departmentFilter) {
      return false;
    }
    return true;
  });

  // Ranges (startDate..due) draw a continuous line across their days.
  function rangeLine(item, key) {
    if (!item.startDate || !item.endDate || item.startDate === item.endDate) {
      return null;
    }
    return {
      isStart: item.startDate === key,
      isEnd: item.endDate === key,
      covers: item.startDate <= key && key <= item.endDate,
      color: item.kind === 'routine' ? 'var(--warn)' : 'var(--accent)',
    };
  }

  return (
    <div className="space-y-4">
      <div className="card">
        <Section
          title={t('board.title')}
          description={t('board.intro')}
          actions={
            <>
              <button
                type="button"
                className={`btn ${view === 'today' ? 'btn-primary' : ''}`}
                onClick={() => setView('today')}
              >
                {t('board.today')}
              </button>
              <button
                type="button"
                className={`btn ${view === 'kanban' ? 'btn-primary' : ''}`}
                onClick={() => setView('kanban')}
              >
                {t('board.kanban')}
              </button>
              <button
                type="button"
                className={`btn ${view === 'calendar' ? 'btn-primary' : ''}`}
                onClick={() => setView('calendar')}
              >
                {t('board.calendar')}
              </button>
              <button
                type="button"
                className={`btn ${view === 'routines' ? 'btn-primary' : ''}`}
                onClick={() => setView('routines')}
              >
                {t('board.routines')}
              </button>
              <button
                type="button"
                className={`btn ${view === 'quick' ? 'btn-primary' : ''}`}
                onClick={() => setView('quick')}
              >
                {t('board.quick')}
              </button>
            </>
          }
        >
          {view === 'kanban' && (
            <div className="space-y-2">
              <p className="muted flex items-center gap-1.5 text-[11px]">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20" strokeLinecap="round" />
                </svg>
                {t('board.kanbanHint')}
              </p>
              <div className="grid gap-3 md:grid-cols-3">
              {COLUMNS.map(([status, label]) => (
                <div
                  key={status}
                  className="rounded-lg border p-2"
                  style={{
                    borderColor: 'var(--border)',
                    borderTop: `3px solid ${COLUMN_COLORS[status]}`,
                    background: 'var(--panel-2)',
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    const id = event.dataTransfer.getData('text/plain');
                    if (id) {
                      moveCard(id, status);
                    }
                  }}
                >
                  <div className="mb-2 flex items-center px-1">
                    <span className="text-[12px] font-semibold" style={{ color: COLUMN_COLORS[status] }}>
                      {t(label)}
                    </span>
                    <span className="muted ml-auto text-[11px]">
                      {allCards.filter((card) => card.status === status).length}                    </span>
                  </div>
                  <div className="space-y-2">
                    {allCards
                      .filter((card) => card.status === status)
                      .map((card) => (
                        <div
                          key={card.id}
                          data-card-id={card.id}
                          draggable={!card.virtual}
                          onDragStart={(event) => {
                            if (!card.virtual) {
                              event.dataTransfer.setData('text/plain', card.id);
                            }
                          }}
                          tabIndex={0}
                          title={card.virtual ? t('board.routineNotDraggable') : t('board.dragHint')}
                          onKeyDown={(event) => {
                            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
                              return;
                            }
                            event.preventDefault();
                            const index = COLUMNS.findIndex(([value]) => value === card.status);
                            const next = COLUMNS[index + (event.key === 'ArrowRight' ? 1 : -1)];
                            if (next) {
                              moveCard(card.id, next[0]);
                            }
                          }}
                          className="rounded-lg border p-2"
                          style={{
                            borderColor: 'var(--border)',
                            borderLeft: `3px solid ${COLUMN_COLORS[card.status]}`,
                            background: 'var(--panel)',
                            opacity: card.status === 'done' ? 0.65 : 1,
                            cursor: card.virtual ? 'default' : 'grab',
                          }}
                        >
                          <div className="flex items-start gap-2">
                            <span className="mt-0.5 w-4 shrink-0 text-center">
                              <PriorityIcon
                                level={(PRIORITY_META[card.priority] ?? PRIORITY_META.normal).level}
                                color={(PRIORITY_META[card.priority] ?? PRIORITY_META.normal).color}
                                title={t((PRIORITY_META[card.priority] ?? PRIORITY_META.normal).label)}
                              />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start gap-1">
                                <div
                                  className="min-w-0 flex-1 text-[12.5px] font-medium"
                                  style={{ textDecoration: card.status === 'done' ? 'line-through' : 'none' }}
                                >
                                  {card.title}
                                </div>
                                {!card.virtual && (
                                  <span className="shrink-0" aria-hidden="true">
                                    <GripIcon />
                                  </span>
                                )}
                              </div>
                              <div className="muted mt-1 flex flex-wrap gap-1.5 text-[10.5px]">
                                {(card.due || card.startDate) && (
                                  <span
                                    style={{
                                      color:
                                        card.due && card.due < todayDate
                                          ? 'var(--danger)'
                                          : card.due === todayDate
                                            ? 'var(--warn)'
                                            : undefined,
                                    }}
                                  >
                                    {card.startDate && card.due && card.startDate !== card.due
                                      ? `${card.startDate} - ${card.due}`
                                      : card.due ?? card.startDate}
                                  </span>
                                )}
                                {card.project && (
                                  <span className="chip" style={paletteStyle(projectColors[card.project] ?? 'slate')}>
                                    {card.project}
                                  </span>
                                )}
                                {card.department && (
                                  <span className="chip" style={paletteStyle(departmentColors[card.department] ?? 'slate')}>
                                    {card.department}
                                  </span>
                                )}
                                <span
                                  className="chip"
                                  style={paletteStyle(card.kind === 'permanent' ? 'violet' : 'blue')}
                                >
                                  {card.kind === 'permanent' ? t('board.permanent') : t('board.temporary')}
                                </span>
                                {card.source === 'routine' && (
                                  <span className="chip" style={{ color: 'var(--warn)' }}>
                                    {t('board.routineBadge')}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="mt-2 flex justify-end gap-1">
                            {card.virtual ? (
                              <Tick
                                checked={card.status === 'done'}
                                onChange={() => markRoutineDone(card.routineId)}
                                label={t('board.doneToday')}
                              />
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-ghost h-6 text-[10.5px]"
                                  onClick={() => {
                                    const project = customSelectValue(card.project, projects);
                                    const department = customSelectValue(card.department, departments);
                                    setCardModal({
                                      ...emptyCard(),
                                      ...card,
                                      due: card.due ?? '',
                                      startDate: card.startDate ?? '',
                                      time: card.time ?? '',
                                      project: project.select,
                                      projectCustom: project.custom,
                                      department: department.select,
                                      departmentCustom: department.custom,
                                    });
                                  }}
                                >
                                  {t('common.edit')}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost h-6 text-[10.5px]"
                                  onClick={() => archiveCard(card.id)}
                                >
                                  {t('board.archive')}
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    {allCards.filter((card) => card.status === status).length === 0 && (
                      <p className="muted px-1 py-3 text-center text-[11px]">
                        {t('board.emptyColumn')}
                      </p>
                    )}
                  </div>
                </div>
              ))}
              </div>
            </div>
          )}

          {view === 'kanban' && (
            <button
              type="button"
              className="btn btn-primary mt-3"
              onClick={() => setCardModal(emptyCard())}
            >
              {t('board.newCard')}
            </button>
          )}

          {view === 'quick' && (
            <div className="space-y-3">
              <textarea
                className="input min-h-[90px]"
                placeholder={t('board.quickPlaceholder')}
                value={quickText}
                onChange={(event) => setQuickText(event.target.value)}
              />
              <div className="grid gap-2 sm:grid-cols-3">
                <select
                  className="select"
                  value={quickProject}
                  onChange={(event) => setQuickProject(event.target.value)}
                >
                  <option value="">{t('board.general')}</option>
                  {projects.map((project) => (
                    <option key={project} value={project}>{project}</option>
                  ))}
                </select>
                <select
                  className="select"
                  value={quickDepartment}
                  onChange={(event) => setQuickDepartment(event.target.value)}
                >
                  <option value="">{t('board.general')}</option>
                  {departments.map((department) => (
                    <option key={department} value={department}>{department}</option>
                  ))}
                </select>
                <p className="muted text-[10.5px] md:col-span-2">{t('board.quickNoteHint')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  multiple
                  className="text-[11px]"
                  onChange={pickImages}
                />
                {quickImages.map((image, index) => (
                  <img
                    key={index}
                    src={`data:${image.mime};base64,${image.base64}`}
                    alt=""
                    className="h-10 w-10 rounded border object-cover"
                    style={{ borderColor: 'var(--border)' }}
                  />
                ))}
                <button type="button" className="btn btn-primary ml-auto" onClick={addQuickNote}>
                  {t('board.quickAdd')}
                </button>
              </div>

              <div className="space-y-2">
                {quickNotes.map((note) => (
                  <QuickNotePage
                    key={note.id}
                    t={t}
                    note={note}
                    notes={quickNotes}
                    notify={notify}
                    onChanged={refresh}
                    onArchive={archiveQuick}
                    onConvert={convertQuick}
                  />
                ))}
              </div>
            </div>
          )}

          {view === 'calendar' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn h-7 w-7 p-0"
                  aria-label={t('board.prevMonth')}
                  onClick={() =>
                    setMonthCursor((value) => new Date(value.getFullYear(), value.getMonth() - 1, 1))
                  }
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <span className="text-[12.5px] font-medium">
                  {monthCursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                </span>
                <button
                  type="button"
                  className="btn h-7 w-7 p-0"
                  aria-label={t('board.nextMonth')}
                  onClick={() =>
                    setMonthCursor((value) => new Date(value.getFullYear(), value.getMonth() + 1, 1))
                  }
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="btn btn-ghost h-7"
                  onClick={() => {
                    const now = new Date();
                    setMonthCursor(new Date(now.getFullYear(), now.getMonth(), 1));
                  }}
                >
                  {t('board.today')}
                </button>
                <div className="ml-auto flex items-center gap-2">
                  <select
                    className="select h-7 w-auto py-0 text-[11px]"
                    value={projectFilter}
                    onChange={(event) => setProjectFilter(event.target.value)}
                    aria-label={t('board.filterProject')}
                  >
                    <option value="">{t('board.filterProjectAll')}</option>
                    {projects.map((project) => (
                      <option key={project} value={project}>{project}</option>
                    ))}
                  </select>
                  <select
                    className="select h-7 w-auto py-0 text-[11px]"
                    value={departmentFilter}
                    onChange={(event) => setDepartmentFilter(event.target.value)}
                    aria-label={t('board.filterDepartment')}
                  >
                    <option value="">{t('board.filterDepartmentAll')}</option>
                    {departments.map((department) => (
                      <option key={department} value={department}>{department}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-primary h-7"
                    onClick={() => {
                      const day = dayOpen ?? localDate();
                      setCardModal({ ...emptyCard(), startDate: day, due: day });
                    }}
                  >
                    + {t('board.newCard')}
                  </button>
                </div>
              </div>

              <div className="hidden md:block">
                <div className="grid grid-cols-7 gap-1 pb-1">
                  {['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(
                    (day) => (
                      <div key={day} className="muted px-1 text-[10.5px] uppercase tracking-wide">
                        {t(`settings.days.${day}`).slice(0, 3)}
                      </div>
                    ),
                  )}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {(() => {
                    const first = new Date(monthCursor.getFullYear(), monthCursor.getMonth(), 1);
                    const offset = (first.getDay() + 6) % 7;
                    const start = new Date(first);
                    start.setDate(start.getDate() - offset);
                    return Array.from({ length: 42 }, (_, index) => {
                      const day = new Date(start);
                      day.setDate(start.getDate() + index);
                      const key = localDate(day);
                      const inMonth = day.getMonth() === monthCursor.getMonth();
                      const items = filteredMonthItems.filter((item) => item.date === key);
                      const ranges = filteredMonthItems.filter(
                        (item) =>
                          item.startDate &&
                          item.endDate &&
                          item.startDate !== item.endDate &&
                          item.startDate <= key &&
                          key <= item.endDate,
                      );
                      const singles = items.filter(
                        (item) => !item.startDate || item.startDate === item.endDate,
                      );
                      const dayCount = singles.length + ranges.length;
                      const isToday = key === localDate();
                      return (
                        <button
                          key={key}
                          type="button"
                          className="min-h-[86px] rounded-md border p-1 text-left align-top"
                          style={{
                            borderColor: dayOpen === key ? 'var(--accent)' : 'var(--border)',
                            background: inMonth ? 'var(--panel-2)' : 'transparent',
                            opacity: inMonth ? 1 : 0.45,
                          }}
                          onClick={() => setDayOpen(key)}
                          onDoubleClick={() => setCardModal({ ...emptyCard(), startDate: key, due: key })}
                        >
                          <div className="flex items-center justify-between">
                            <span
                              className="text-[10.5px] font-medium"
                              style={{ color: isToday ? 'var(--accent)' : undefined }}
                            >
                              {day.getDate()}
                            </span>
                            {dayCount > 0 && (
                              <span className="muted text-[10px]">{dayCount}</span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {singles
                              .slice(0, 5)
                              .map((item) => (
                                <span
                                  key={item.id}
                                  className="dot"
                                  style={{
                                    background:
                                      item.kind === 'routine' ? 'var(--warn)' : 'var(--accent)',
                                    opacity: item.status === 'done' ? 0.4 : 1,
                                  }}
                                />
                              ))}
                          </div>
                          {ranges.map((item) => {
                            const line = rangeLine(item, key);
                            return (
                              <div
                                key={`range:${item.id}`}
                                className="mt-0.5 h-[3px]"
                                style={{
                                  background: line.color,
                                  marginLeft: line.isStart ? 0 : -8,
                                  marginRight: line.isEnd ? 0 : -8,
                                  borderRadius: line.isStart || line.isEnd ? 999 : 0,
                                  opacity: 0.75,
                                }}
                              />
                            );
                          })}
                        </button>
                      );
                    });
                  })()}
                </div>
              </div>

              <div className="space-y-2 md:hidden">
                {filteredMonthItems.length === 0 && (
                  <p className="muted text-[12px]">{t('board.nothingThisMonth')}</p>
                )}
                {[...new Set(filteredMonthItems.map((item) => item.date))].sort().map((date) => (
                  <div key={date} className="rounded-lg border" style={{ borderColor: 'var(--border)' }}>
                    <div
                      className="border-b px-3 py-1.5 text-[11.5px] font-medium"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      {date}
                    </div>
                    <div className="space-y-1 p-2">
                      {filteredMonthItems
                        .filter((item) => item.date === date)
                        .map((item) => (
                          <div key={item.id} className="flex items-center gap-2 text-[12px]">
                            <span className="muted text-[10.5px]">{item.time ?? '-'}</span>
                            <span
                              className="min-w-0 flex-1 truncate"
                              style={{
                                textDecoration: item.status === 'done' ? 'line-through' : 'none',
                                opacity: item.status === 'done' ? 0.6 : 1,
                              }}
                            >
                              {item.title}
                            </span>
                            <span className="chip">
                              {item.kind === 'routine' ? t('board.routineBadge') : t(`board.${item.status}`)}
                            </span>
                          </div>
                        ))}
                    </div>
                  </div>
                ))}
              </div>

              <Dialog
                open={Boolean(dayOpen)}
                onClose={() => setDayOpen(null)}
                title={dayOpen ?? ''}
                width="max-w-lg"
              >
                <div className="space-y-1.5">
                  {dayOpen &&
                    filteredMonthItems.filter(
                      (item) =>
                        item.date === dayOpen ||
                        (item.startDate &&
                          item.endDate &&
                          item.startDate !== item.endDate &&
                          item.startDate <= dayOpen &&
                          dayOpen <= item.endDate),
                    ).length === 0 && (
                      <p className="muted text-[11.5px]">{t('board.nothingToday')}</p>
                    )}
                  {dayOpen &&
                    filteredMonthItems
                      .filter(
                        (item) =>
                          item.date === dayOpen ||
                          (item.startDate &&
                            item.endDate &&
                            item.startDate !== item.endDate &&
                            item.startDate <= dayOpen &&
                            dayOpen <= item.endDate),
                      )
                      .map((item) => (
                        <div key={item.id} className="flex items-center gap-2 text-[12px]">
                          <span className="muted text-[10.5px]">{item.time ?? '-'}</span>
                          <span
                            className="min-w-0 flex-1 truncate"
                            style={{
                              textDecoration: item.status === 'done' ? 'line-through' : 'none',
                              opacity: item.status === 'done' ? 0.6 : 1,
                            }}
                          >
                            {item.title}
                          </span>
                          <span className="chip">
                            {item.kind === 'routine'
                              ? t('board.routineBadge')
                              : t(`board.${item.status}`)}
                          </span>
                        </div>
                      ))}
                </div>
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    className="btn btn-primary h-7 text-[11px]"
                    onClick={() => {
                      setCardModal({ ...emptyCard(), startDate: dayOpen, due: dayOpen });
                      setDayOpen(null);
                    }}
                  >
                    + {t('board.newCard')}
                  </button>
                </div>
              </Dialog>
            </div>
          )}

          {view === 'routines' && (
            <div className="space-y-2">
              {(systemRoutines.daily || systemRoutines.weekly) && (
                <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
                  <div className="mb-2 text-[12px] font-semibold">{t('board.systemRoutines')}</div>
                  <div className="space-y-1.5">
                    {['daily', 'weekly'].map((key) => {
                      const entry = systemRoutines[key];
                      if (!entry) {
                        return null;
                      }
                      return (
                        <div key={key} className="flex flex-wrap items-center gap-2 text-[12px]">
                          <span className="chip">{t('board.systemBadge')}</span>
                          <span className="min-w-0 flex-1 truncate">
                            {t(key === 'daily' ? 'settings.routineDaily.title' : 'settings.routineWeekly.title')}
                          </span>
                          <span className="muted text-[10.5px]">
                            {key === 'weekly' ? `${entry.day ?? 'sunday'} · ` : ''}
                            {entry.time ?? '—'}
                          </span>
                          <span className="chip" style={{ color: entry.enabled === true ? 'var(--ok)' : 'var(--border-strong)' }}>
                            {entry.enabled === true ? t('board.activeOn') : t('board.activeOff')}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <p className="field-hint mt-2">{t('board.systemRoutinesHint')}</p>
                  {onOpenSettings && (
                    <button
                      type="button"
                      className="btn btn-primary mt-2 h-7 text-[11px]"
                      onClick={onOpenSettings}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <circle cx="12" cy="12" r="3" />
                        <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" strokeLinecap="round" />
                      </svg>
                      {t('board.openSettings')}
                    </button>
                  )}
                </div>
              )}
              {routines.length === 0 && <p className="muted text-[12px]">{t('board.noRoutines')}</p>}
              {routines.map((routine) => (
                <div
                  key={routine.id}
                  className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <Tick
                    checked={routineIsDoneToday(routine)}
                    onChange={() => markRoutineDone(routine.id)}
                    label={t('board.doneToday')}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="text-[12.5px] font-medium"
                        style={{
                          textDecoration: routineIsDoneToday(routine) ? 'line-through' : 'none',
                          opacity: routineIsDoneToday(routine) ? 0.6 : 1,
                        }}
                      >
                        {routine.title}
                      </span>
                      <span className="chip" style={{ color: routine.active !== false ? 'var(--ok)' : 'var(--border-strong)' }}>
                        {routine.active !== false ? t('board.activeOn') : t('board.activeOff')}
                      </span>
                      <span className="chip" style={{ color: routine.notify !== false ? 'var(--accent)' : 'var(--border-strong)' }}>
                        {routine.notify !== false ? t('board.notifyOn') : t('board.notifyOff')}
                      </span>
                      {routine.schedule?.type === 'once' && (
                        <span className="chip" style={paletteStyle('violet')}>{t('board.once')}</span>
                      )}
                      {routine.lastDoneAt &&
                        localDate(new Date(routine.lastDoneAt)) === todayDate && (
                          <span className="chip" style={{ color: 'var(--ok)' }}>
                            {t('board.doneTodayBadge')}
                          </span>
                        )}
                    </div>
                    <div className="muted text-[11px]">
                      {scheduleText(routine)}
                      {routine.note && <span> - {routine.note}</span>}
                      {routine.lastDoneAt && (
                        <span>
                          {' - '}
                          {t('board.lastDone')}: {new Date(routine.lastDoneAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="muted" title={t('board.activeHelp')}>
                      {t('board.active')}
                    </span>
                    <Switch
                      checked={routine.active !== false}
                      onChange={(value) => toggleRoutine(routine.id, { active: value })}
                      label={t('board.active')}
                    />
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="muted" title={t('board.notifyHelp')}>
                      {t('board.notify')}
                    </span>
                    <Switch
                      checked={routine.notify !== false}
                      onChange={(value) => toggleRoutine(routine.id, { notify: value })}
                      label={t('board.notify')}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="btn btn-ghost h-7 text-[11px]"
                      onClick={() =>
                        setRoutineModal({
                          ...emptyRoutine(),
                          ...routine,
                          type: routine.schedule?.type ?? 'daily',
                          time: routine.schedule?.time ?? '09:00',
                          days: routine.schedule?.days ?? [],
                          dayOfMonth: routine.schedule?.dayOfMonth ?? 1,
                          onDate: routine.schedule?.onDate ?? localDate(),
                          note: routine.note ?? '',
                          reminders: routine.reminders ?? emptyRoutine().reminders,
                          project: customSelectValue(routine.project, projects).select,
                          projectCustom: customSelectValue(routine.project, projects).custom,
                          department: customSelectValue(routine.department, departments).select,
                          departmentCustom: customSelectValue(routine.department, departments).custom,
                        })
                      }
                    >
                      {t('common.edit')}
                    </button>
                  </div>
                </div>
              ))}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setRoutineModal(emptyRoutine())}
              >
                {t('board.newRoutine')}
              </button>
            </div>
          )}

          {view === 'today' && (
            <TodayBoard t={t} notify={notify} />
          )}
        </Section>
      </div>

      {cardModal && (
        <Modal title={cardModal.id ? t('board.editCard') : t('board.newCard')} onClose={() => setCardModal(null)}>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="field sm:col-span-2">
              <span className="field-label">{t('board.cardTitle')}</span>
              <input
                className="input"
                value={cardModal.title}
                onChange={(event) => setCardModal({ ...cardModal, title: event.target.value })}
              />
            </label>
            <label className="field">
              <span className="field-label">{t('board.startDate')}</span>
              <input
                className="input"
                type="date"
                value={cardModal.startDate ?? ''}
                onChange={(event) => setCardModal({ ...cardModal, startDate: event.target.value })}
              />
            </label>
            <label className="field">
              <span className="field-label">{t('board.due')}</span>
              <input
                className="input"
                type="date"
                value={cardModal.due ?? ''}
                onChange={(event) => setCardModal({ ...cardModal, due: event.target.value })}
              />
            </label>
            <label className="field">
              <span className="field-label">{t('board.time')}</span>
              <input
                className="input"
                type="time"
                value={cardModal.time ?? ''}
                onChange={(event) => setCardModal({ ...cardModal, time: event.target.value })}
              />
            </label>
            <label className="field">
              <span className="field-label">{t('board.priority')}</span>
              <select
                className="select"
                value={cardModal.priority}
                onChange={(event) => setCardModal({ ...cardModal, priority: event.target.value })}
              >
                <option value="low">{t('board.low')}</option>
                <option value="normal">{t('board.normal')}</option>
                <option value="high">{t('board.high')}</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">{t('board.project')}</span>
              <select
                className="select"
                value={cardModal.project ?? ''}
                onChange={(event) => setCardModal({ ...cardModal, project: event.target.value })}
              >
                <option value="">{t('board.general')}</option>
                {projects.map((project) => (
                  <option key={project} value={project}>
                    {project}
                  </option>
                ))}
                <option value="__custom__">{t('board.other')}</option>
              </select>
              {cardModal.project === '__custom__' && (
                <input
                  className="input mt-1"
                  value={cardModal.projectCustom ?? ''}
                  onChange={(event) => setCardModal({ ...cardModal, projectCustom: event.target.value })}
                />
              )}
            </label>
            <label className="field">
              <span className="field-label">{t('board.department')}</span>
              <select
                className="select"
                value={cardModal.department ?? ''}
                onChange={(event) => setCardModal({ ...cardModal, department: event.target.value })}
              >
                <option value="">{t('board.general')}</option>
                {departments.map((department) => (
                  <option key={department} value={department}>
                    {department}
                  </option>
                ))}
                <option value="__custom__">{t('board.other')}</option>
              </select>
              {cardModal.department === '__custom__' && (
                <input
                  className="input mt-1"
                  value={cardModal.departmentCustom ?? ''}
                  onChange={(event) =>
                    setCardModal({ ...cardModal, departmentCustom: event.target.value })
                  }
                />
              )}
            </label>
            <label className="field">
              <span className="field-label">{t('board.kind')}</span>
              <select
                className="select"
                value={cardModal.kind}
                onChange={(event) => setCardModal({ ...cardModal, kind: event.target.value })}
              >
                <option value="temporary">{t('board.temporary')}</option>
                <option value="permanent">{t('board.permanent')}</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">{t('board.status')}</span>
              <select
                className="select"
                value={cardModal.status}
                onChange={(event) => setCardModal({ ...cardModal, status: event.target.value })}
              >
                {COLUMNS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field sm:col-span-2">
              <span className="field-label">{t('board.note')}</span>
              <textarea
                className="input min-h-[70px]"
                value={cardModal.note ?? ''}
                onChange={(event) => setCardModal({ ...cardModal, note: event.target.value })}
              />
            </label>
          </div>
          <div className="mt-4 flex gap-2">
            <button type="button" className="btn btn-primary" onClick={saveCard} disabled={busy}>
              {t('common.save')}
            </button>
            {cardModal.id && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => deleteCard(cardModal.id, cardModal.title)}
                disabled={busy}
              >
                {t('common.delete')}
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={() => setCardModal(null)}>
              {t('common.cancel')}
            </button>
          </div>
        </Modal>
      )}

      {routineModal && (
        <Modal
          title={routineModal.id ? t('board.editRoutine') : t('board.newRoutine')}
          onClose={() => setRoutineModal(null)}
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="field sm:col-span-2">
              <span className="field-label">{t('board.cardTitle')}</span>
              <input
                className="input"
                value={routineModal.title}
                onChange={(event) => setRoutineModal({ ...routineModal, title: event.target.value })}
              />
            </label>
            <label className="field sm:col-span-2">
              <span className="field-label">{t('board.note')}</span>
              <textarea
                className="input min-h-[60px]"
                value={routineModal.note ?? ''}
                onChange={(event) => setRoutineModal({ ...routineModal, note: event.target.value })}
              />
            </label>
            <label className="field">
              <span className="field-label">{t('board.schedule')}</span>
              <select
                className="select"
                value={routineModal.type}
                onChange={(event) => setRoutineModal({ ...routineModal, type: event.target.value })}
              >
                <option value="daily">{t('board.daily')}</option>
                <option value="weekly">{t('board.weekly')}</option>
                <option value="monthly">{t('board.monthly')}</option>
                <option value="once">{t('board.once')}</option>
              </select>
            </label>
            {routineModal.type === 'once' && (
              <label className="field">
                <span className="field-label">{t('board.onceDate')}</span>
                <input
                  className="input"
                  type="date"
                  value={routineModal.onDate ?? ''}
                  onChange={(event) => setRoutineModal({ ...routineModal, onDate: event.target.value })}
                />
              </label>
            )}
            <label className="field">
              <span className="field-label">{t('board.time')}</span>
              <input
                className="input"
                type="time"
                value={routineModal.time}
                onChange={(event) => setRoutineModal({ ...routineModal, time: event.target.value })}
              />
            </label>
            {routineModal.type === 'weekly' && (
              <div className="field sm:col-span-2">
                <span className="field-label">{t('board.days')}</span>
                <div className="flex flex-wrap gap-2">
                  {DAY_ORDER.map(([day, value]) => (
                    <label key={day} className="check">
                      <input
                        type="checkbox"
                        checked={(routineModal.days ?? []).includes(value)}
                        onChange={(event) =>
                          setRoutineModal({
                            ...routineModal,
                            days: event.target.checked
                              ? [...new Set([...(routineModal.days ?? []), value])]
                              : (routineModal.days ?? []).filter((item) => item !== value),
                          })
                        }
                      />
                      {t(`settings.days.${day}`)}
                    </label>
                  ))}
                </div>
              </div>
            )}
            {routineModal.type === 'monthly' && (
              <label className="field">
                <span className="field-label">{t('board.dayOfMonth')}</span>
                <input
                  className="input"
                  type="number"
                  min="1"
                  max="31"
                  value={routineModal.dayOfMonth}
                  onChange={(event) =>
                    setRoutineModal({ ...routineModal, dayOfMonth: event.target.value })
                  }
                />
              </label>
            )}
            <label className="field">
              <span className="field-label">{t('board.project')}</span>
              <select
                className="select"
                value={routineModal.project ?? ''}
                onChange={(event) => setRoutineModal({ ...routineModal, project: event.target.value })}
              >
                <option value="">{t('board.general')}</option>
                {projects.map((project) => (
                  <option key={project} value={project}>
                    {project}
                  </option>
                ))}
                <option value="__custom__">{t('board.other')}</option>
              </select>
              {routineModal.project === '__custom__' && (
                <input
                  className="input mt-1"
                  value={routineModal.projectCustom ?? ''}
                  onChange={(event) =>
                    setRoutineModal({ ...routineModal, projectCustom: event.target.value })
                  }
                />
              )}
            </label>
            <label className="field">
              <span className="field-label">{t('board.department')}</span>
              <select
                className="select"
                value={routineModal.department ?? ''}
                onChange={(event) =>
                  setRoutineModal({ ...routineModal, department: event.target.value })
                }
              >
                <option value="">{t('board.general')}</option>
                {departments.map((department) => (
                  <option key={department} value={department}>
                    {department}
                  </option>
                ))}
                <option value="__custom__">{t('board.other')}</option>
              </select>
              {routineModal.department === '__custom__' && (
                <input
                  className="input mt-1"
                  value={routineModal.departmentCustom ?? ''}
                  onChange={(event) =>
                    setRoutineModal({ ...routineModal, departmentCustom: event.target.value })
                  }
                />
              )}
            </label>
            <div className="space-y-1">
              <label className="check">
                <Switch
                  checked={routineModal.active !== false}
                  onChange={(value) => setRoutineModal({ ...routineModal, active: value })}
                  label={t('board.active')}
                />
                {t('board.active')}
              </label>
              <p className="field-hint">{t('board.activeHelp')}</p>
            </div>
            <div className="space-y-1">
              <label className="check">
                <Switch
                  checked={routineModal.notify !== false}
                  onChange={(value) => setRoutineModal({ ...routineModal, notify: value })}
                  label={t('board.notify')}
                />
                {t('board.notify')}
              </label>
              <p className="field-hint">{t('board.notifyHelp')}</p>
            </div>
            <div className="sm:col-span-2">
              <span className="field-label">{t('board.reminders')}</span>
              <div className="mt-1 flex flex-wrap gap-3">
                {['h24', 'h12', 'm30', 'atTime'].map((key) => (
                  <label key={key} className="check">
                    <input
                      type="checkbox"
                      checked={routineModal.reminders?.[key] !== false}
                      onChange={(event) =>
                        setRoutineModal({
                          ...routineModal,
                          reminders: {
                            ...routineModal.reminders,
                            [key]: event.target.checked,
                          },
                        })
                      }
                    />
                    {t(`board.reminder.${key}`)}
                  </label>
                ))}
              </div>
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            <button type="button" className="btn btn-primary" onClick={saveRoutine} disabled={busy}>
              {t('common.save')}
            </button>
            {routineModal.id && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => deleteRoutine(routineModal.id, routineModal.title)}
                disabled={busy}
              >
                {t('common.delete')}
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={() => setRoutineModal(null)}>
              {t('common.cancel')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
