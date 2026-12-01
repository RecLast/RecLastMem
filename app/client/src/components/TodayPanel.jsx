import { Tick } from './ui.jsx';

/**
 * One row shape for every "today" list: tick on the left, title, meta on the
 * right. The dashboard and the Tasks > Today tab both render through this
 * component so the two views cannot drift apart (plan 5, 6).
 */export function TodayRow({ t, title, meta, done = false, onToggle, onOpen, label }) {
  return (
    <div className="flex items-center gap-2 text-[12px]">
      {onToggle ? (
        <Tick checked={done} onChange={onToggle} label={label ?? title} />
      ) : (
        <span className="dot shrink-0" style={{ background: 'var(--border-strong)' }} />
      )}
      {onOpen ? (
        <button
          type="button"
          className="min-w-0 flex-1 truncate text-left"
          style={{ textDecoration: done ? 'line-through' : 'none', opacity: done ? 0.6 : 1 }}
          onClick={onOpen}
        >
          {title}
        </button>
      ) : (
        <span
          className="min-w-0 flex-1 truncate"
          style={{ textDecoration: done ? 'line-through' : 'none', opacity: done ? 0.6 : 1 }}
        >
          {title}
        </span>
      )}
      {meta && <span className="muted shrink-0 text-[10.5px]">{meta}</span>}
      {onToggle && <span className="sr-only">{t('board.doneToday')}</span>}
    </div>
  );
}

/** Cards, calendar entries and routines grouped exactly like the Today tab. */
export default function TodayPanel({
  t,
  cards = [],
  routines = [],
  week = [],
  onCardDone,
  onCardOpen,
  onRoutineDone,
  isRoutineDone,
}) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
        <div className="mb-2 text-[12px] font-semibold">{t('board.todayCards')}</div>
        {cards.length === 0 && <p className="muted text-[11.5px]">{t('board.nothingToday')}</p>}
        <div className="space-y-1.5">
          {cards.map((card) => (
            <TodayRow
              key={card.id}
              t={t}
              title={card.title}
              meta={card.due}
              done={card.status === 'done'}
              onToggle={() => onCardDone?.(card)}
              onOpen={onCardOpen ? () => onCardOpen(card) : undefined}
              label={t('board.cardDone')}
            />
          ))}
        </div>
      </div>

      <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
        <div className="mb-2 text-[12px] font-semibold">{t('board.todayRoutines')}</div>
        {routines.length === 0 && <p className="muted text-[11.5px]">{t('board.nothingToday')}</p>}
        <div className="space-y-1.5">
          {routines.map((routine) => (
            <TodayRow
              key={routine.id}
              t={t}
              title={routine.title}
              meta={routine.schedule?.time}
              done={isRoutineDone ? isRoutineDone(routine) : false}
              onToggle={() => onRoutineDone?.(routine)}
              label={t('board.routineDone')}
            />
          ))}
        </div>
      </div>

      {week.length > 0 && (
        <div
          className="rounded-lg border p-3 md:col-span-2"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="mb-2 text-[12px] font-semibold">{t('dashboard.slot.calendar')}</div>
          <div className="space-y-1.5">
            {week.map((item) => (
              <TodayRow key={item.id} t={t} title={item.title} meta={item.date} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
