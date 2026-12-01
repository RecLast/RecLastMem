import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Section, Tick } from './ui.jsx';
import { Dialog } from './Dialog.jsx';

const COLUMNS = [
  ['todo', 'board.todo'],
  ['doing', 'board.doing'],
  ['done', 'board.done'],
];
const COLUMN_COLORS = {
  todo: 'var(--danger)',
  doing: 'var(--warn)',
  done: 'var(--ok)',
};

const TYPES = ['kanban', 'calendar', 'todo'];
const SLOT_LABEL = {
  kanban: 'dashboard.slot.kanban',
  calendar: 'dashboard.slot.calendar',
  todo: 'dashboard.slot.todo',
};

function dayKey(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The Today card, shared by the dashboard and Tasks > Today so both screens
 * cannot drift apart (plan P2). Slots stay user-configurable: default kanban,
 * up to three types, each type once.
 */
export default function TodayBoard({ t, notify, onOpenBoard }) {
  const [today, setToday] = useState(null);
  const [week, setWeek] = useState([]);
  const [settings, setSettings] = useState(null);
  const [slots, setSlots] = useState(['kanban']);
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [monthItems, setMonthItems] = useState([]);
  const [dayOpen, setDayOpen] = useState(null);
  const [boardCards, setBoardCards] = useState([]);

  const load = useCallback(async () => {
    const start = new Date();
    const end = new Date();
    end.setDate(end.getDate() + 6);
    const [todayData, calendar, current, board] = await Promise.all([
      api.boardToday(),
      api.calendar(dayKey(start), dayKey(end)),
      api.settings(),
      api.board(),
    ]);
    setToday(todayData);
    setWeek(calendar.items ?? []);
    setSettings(current.settings ?? null);
    setSlots(current.settings?.dashboard?.slots ?? ['kanban']);
    setBoardCards(board.cards ?? []);
  }, []);

  useEffect(() => {
    load().catch((error) => notify?.(error.message, 'error'));
  }, [load, notify]);

  // The calendar slot renders a real month grid, so it needs the whole window.
  useEffect(() => {
    if (!slots.includes('calendar')) {
      return undefined;
    }
    let alive = true;
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7;
    const from = new Date(first);
    from.setDate(from.getDate() - offset);
    const to = new Date(from);
    to.setDate(to.getDate() + 41);
    api
      .calendar(dayKey(from), dayKey(to))
      .then((data) => {
        if (alive) {
          setMonthItems(data.items ?? []);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [slots, month]);

  async function saveSlots(next) {
    setSlots(next);
    if (!settings) {
      return;
    }
    try {
      await api.saveSettings({
        ...settings,
        dashboard: { ...(settings.dashboard ?? {}), slots: next },
      });
    } catch (error) {
      notify?.(error.message, 'error');
    }
  }

  function addSlot() {
    const next = TYPES.find((type) => !slots.includes(type));
    if (next && slots.length < 3) {
      saveSlots([...slots, next]);
    }
  }

  async function completeCard(card) {
    try {
      const id = String(card.id).replace(/^card:/, '');
      await api.updateCard(id, { status: 'done' });
      await load();
    } catch (error) {
      notify?.(error.message, 'error');
    }
  }

  async function completeRoutine(routine) {
    try {
      await api.routineDone(routine.id);
      await load();
    } catch (error) {
      notify?.(error.message, 'error');
    }
  }

  function routineDoneToday(routine) {
    if (!routine?.lastDoneAt) {
      return false;
    }
    return dayKey(new Date(routine.lastDoneAt)) === dayKey(new Date());
  }

  return (
    <div className="card">
      <Section
        title={t('dashboard.today')}
        description={t('dashboard.todayDesc')}
        count={slots.length}
        actions={
          <div className="flex items-center gap-1">
            {onOpenBoard && (
              <button type="button" className="btn h-7 text-[11px]" onClick={onOpenBoard}>
                {t('dashboard.openBoard')}
              </button>
            )}
            <button
              type="button"
              className="btn h-7"
              title={t('dashboard.addSlot')}
              aria-label={t('dashboard.addSlot')}
              disabled={slots.length >= 3 || TYPES.every((type) => slots.includes(type))}
              onClick={addSlot}
            >
              +
            </button>
          </div>
        }
      >
        {slots.length === 0 && <p className="muted text-[11.5px]">{t('dashboard.emptySlots')}</p>}

        <div className="space-y-3">
          {slots.map((type) => {
            const available = TYPES.filter((option) => option === type || !slots.includes(option));
            const count =
              type === 'kanban'
                ? (today?.cards ?? []).length
                : type === 'calendar'
                  ? week.length
                  : (today?.routines ?? []).length + (today?.cards ?? []).length;
            return (
              <div
                key={type}
                className="rounded-lg border p-3"
                style={{ borderColor: 'var(--border)', background: 'var(--panel-2)' }}
              >
                <div className="mb-2 flex items-center gap-2">
                  <span className="text-[12px] font-semibold">{t(SLOT_LABEL[type])}</span>
                  <span className="chip">{count}</span>
                  <select
                    className="select ml-auto h-6 w-auto py-0 text-[10.5px]"
                    value={type}
                    onChange={(event) =>
                      saveSlots(slots.map((slot) => (slot === type ? event.target.value : slot)))
                    }
                    aria-label={t('dashboard.slotType')}
                  >
                    {available.map((option) => (
                      <option key={option} value={option}>
                        {t(SLOT_LABEL[option])}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-ghost h-6 w-6 p-0"
                    title={t('dashboard.removeSlot')}
                    aria-label={t('dashboard.removeSlot')}
                    onClick={() => saveSlots(slots.filter((slot) => slot !== type))}
                  >
                    ×
                  </button>
                </div>

                {type === 'kanban' && (() => {
                  // The slot mirrors the Kanban tab: every open card, not only
                  // today's, so the summary never hides existing work.
                  const cards = boardCards.length > 0 ? boardCards : (today?.cards ?? []);
                  return (
                    <div className="grid gap-2 md:grid-cols-3">
                      {COLUMNS.map(([status, label]) => {
                        const items = cards.filter((card) => (card.status ?? 'todo') === status);
                        return (
                          <div
                            key={status}
                            className="rounded-md border p-2"
                            style={{
                              borderColor: 'var(--border)',
                              borderTop: `2px solid ${COLUMN_COLORS[status]}`,
                              background: 'var(--panel)',
                            }}
                          >
                            <div className="mb-1 flex items-center gap-1">
                              <span className="text-[10.5px] font-semibold" style={{ color: COLUMN_COLORS[status] }}>
                                {t(label)}
                              </span>
                              <span className="muted ml-auto text-[10px]">{items.length}</span>
                            </div>
                            <div className="space-y-1">
                              {items.length === 0 && (
                                <p className="muted text-[10.5px]">{t('board.emptyColumn')}</p>
                              )}
                              {items.slice(0, 6).map((card) => (
                                <div
                                  key={card.id}
                                  className="rounded border px-2 py-1 text-[11px]"
                                  style={{ borderColor: 'var(--border)', background: 'var(--panel-2)' }}
                                >
                                  <div className="flex items-start gap-1">
                                    <Tick
                                      checked={status === 'done'}
                                      onChange={() => completeCard(card)}
                                      label={t('board.cardDone')}
                                    />
                                    <span
                                      className="min-w-0 flex-1 truncate"
                                      style={{ textDecoration: status === 'done' ? 'line-through' : 'none' }}
                                    >
                                      {card.title}
                                    </span>
                                  </div>
                                  <div className="muted mt-0.5 flex flex-wrap gap-1 text-[9.5px]">
                                    {card.due && <span>{card.due}</span>}
                                    {card.project && <span className="chip">{card.project}</span>}
                                    {card.department && <span className="chip">{card.department}</span>}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                {type === 'calendar' && (() => {
                  const first = new Date(month.getFullYear(), month.getMonth(), 1);
                  const offset = (first.getDay() + 6) % 7;
                  const start = new Date(first);
                  start.setDate(start.getDate() - offset);
                  const days = Array.from({ length: 42 }, (_, index) => {
                    const date = new Date(start);
                    date.setDate(start.getDate() + index);
                    return date;
                  });
                  return (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className="btn h-6 w-6 p-0"
                          aria-label={t('board.prevMonth')}
                          onClick={() =>
                            setMonth((value) => new Date(value.getFullYear(), value.getMonth() - 1, 1))
                          }
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" strokeLinecap="round" /></svg>
                        </button>
                        <span className="text-[11.5px] font-medium">
                          {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                        </span>
                        <button
                          type="button"
                          className="btn h-6 w-6 p-0"
                          aria-label={t('board.nextMonth')}
                          onClick={() =>
                            setMonth((value) => new Date(value.getFullYear(), value.getMonth() + 1, 1))
                          }
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 6l6 6-6 6" strokeLinecap="round" /></svg>
                        </button>
                      </div>
                      <div className="grid grid-cols-7 gap-1">
                        {['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) => (
                          <div key={day} className="muted text-center text-[9px] uppercase">
                            {t(`settings.days.${day}`).slice(0, 2)}
                          </div>
                        ))}
                        {days.map((date) => {
                          const key = dayKey(date);
                          const items = monthItems.filter((item) => item.date === key);
                          const ranges = monthItems.filter(
                            (item) =>
                              item.startDate &&
                              item.endDate &&
                              item.startDate !== item.endDate &&
                              item.startDate <= key &&
                              key <= item.endDate,
                          );
                          const inMonth = date.getMonth() === month.getMonth();
                          const isToday = key === dayKey(new Date());
                          return (
                            <button
                              key={key}
                              type="button"
                              className="min-h-[40px] rounded border p-0.5 text-left"
                              style={{
                                borderColor: isToday ? 'var(--accent)' : 'var(--border)',
                                background: inMonth ? 'var(--panel)' : 'transparent',
                                opacity: inMonth ? 1 : 0.45,
                              }}
                              onClick={() => setDayOpen(key)}
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-[9.5px]" style={{ color: isToday ? 'var(--accent)' : undefined }}>
                                  {date.getDate()}
                                </span>
                                {items.length + ranges.length > 0 && (
                                  <span className="muted text-[8.5px]">{items.length + ranges.length}</span>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap gap-0.5">
                                {items.slice(0, 4).map((item) => (
                                  <span
                                    key={item.id}
                                    className="dot"
                                    style={{
                                      background: item.kind === 'routine' ? 'var(--warn)' : 'var(--accent)',
                                    }}
                                  />
                                ))}
                              </div>
                              {ranges.slice(0, 1).map((item) => (
                                <div
                                  key={`r:${item.id}`}
                                  className="mt-0.5 h-[2px]"
                                  style={{
                                    background: 'var(--accent)',
                                    marginLeft: item.startDate === key ? 0 : -4,
                                    marginRight: item.endDate === key ? 0 : -4,
                                  }}
                                />
                              ))}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {type === 'todo' && (
                  <div className="space-y-1.5">
                    {(today?.routines ?? []).length === 0 && (today?.cards ?? []).length === 0 && (
                      <p className="muted text-[11.5px]">{t('dashboard.nothingToday')}</p>
                    )}
                    {(today?.routines ?? []).map((routine) => (
                      <div
                        key={`routine:${routine.id}`}
                        className="flex items-center gap-2 rounded-md px-1 py-1"
                      >
                        <Tick
                          checked={routineDoneToday(routine)}
                          onChange={() => completeRoutine(routine)}
                          label={t('board.routineDone')}
                        />
                        <span
                          className="min-w-0 flex-1 truncate text-[12px] font-medium"
                          style={{
                            textDecoration: routineDoneToday(routine) ? 'line-through' : 'none',
                            opacity: routineDoneToday(routine) ? 0.6 : 1,
                          }}
                        >
                          {routine.title}
                        </span>
                        {routine.project && <span className="chip">{routine.project}</span>}
                        {routine.department && <span className="chip">{routine.department}</span>}
                        <span className="muted text-[10.5px]">{routine.schedule?.time}</span>
                      </div>
                    ))}
                    {(today?.cards ?? []).map((card) => (
                      <div key={`card:${card.id}`} className="flex items-center gap-2 rounded-md px-1 py-1">
                        <Tick
                          checked={card.status === 'done'}
                          onChange={() => completeCard(card)}
                          label={t('board.cardDone')}
                        />
                        <span className="min-w-0 flex-1 truncate text-[12px] font-medium">
                          {card.title}
                        </span>
                        {card.project && <span className="chip">{card.project}</span>}
                        {card.department && <span className="chip">{card.department}</span>}
                        <span className="muted text-[10.5px]">{card.due}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <Dialog
          open={Boolean(dayOpen)}
          onClose={() => setDayOpen(null)}
          title={dayOpen ?? ''}
          width="max-w-lg"
        >
          <div className="space-y-1.5">
            {dayOpen &&
              monthItems.filter(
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
              monthItems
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
                    <span className="min-w-0 flex-1 truncate">{item.title}</span>
                    <span className="chip">
                      {item.kind === 'routine' ? t('board.routineBadge') : t(`board.${item.status}`)}
                    </span>
                  </div>
                ))}
          </div>
        </Dialog>
      </Section>
    </div>
  );
}
