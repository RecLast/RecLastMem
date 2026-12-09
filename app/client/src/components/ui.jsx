import { useEffect, useRef, useState } from 'react';

export function Section({ title, description, actions, count, children }) {
  return (
    <section className="section">
      {(title || actions) && (
        <div className="section-head">
          <div className="min-w-0">
            {title && (
              <h3 className="section-title">
                {title}
                {typeof count === 'number' && (
                  <span className="chip ml-2 align-middle" aria-hidden="true">
                    {count}
                  </span>
                )}
              </h3>
            )}
            {description && <p className="section-desc">{description}</p>}
          </div>
          {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label className="field">
      {label && <span className="field-label">{label}</span>}
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function CopyButton({ value, label, copiedLabel }) {
  const [done, setDone] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const area = document.createElement('textarea');
      area.value = value;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    }
    setDone(true);
    setTimeout(() => setDone(false), 1600);
  }

  return (
    <button type="button" className="btn btn-ghost h-7 text-[11px]" onClick={copy}>
      {done ? copiedLabel : label}
    </button>
  );
}

export function CodeBlock({ code, label, copiedLabel, title }) {
  return (
    <div
      className="overflow-hidden rounded-lg border"
      style={{ borderColor: 'var(--border)', background: 'var(--panel-2)' }}
    >
      <div
        className="flex items-center gap-2 border-b px-3 py-1"
        style={{ borderColor: 'var(--border)' }}
      >
        <span className="field-label truncate">{title ?? ''}</span>
        <div className="ml-auto">
          <CopyButton value={code} label={label} copiedLabel={copiedLabel} />
        </div>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[11.5px] leading-relaxed">{code}</pre>
    </div>
  );
}

const ICONS = {
  menu: 'M4 7h16M4 12h16M4 17h16',
  panelleft: 'M4 4h16v16H4V4Zm5 0v16',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4',
  sun: 'M12 4v2M12 18v2M4 12h2M18 12h2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M17.7 6.3l-1.4 1.4M7.7 16.3l-1.4 1.4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM16 16l4 4',
  // Sliders: simple and recognisable at 16-18px, unlike a detailed gear.
  gear: 'M4 7h7M15 7h5M4 17h5M13 17h7',
  circles: '',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z',
  plug: 'M9 3v6M15 3v6M7 9h10v3a5 5 0 0 1-10 0V9ZM12 17v4',
  dashboard: 'M4 13h6V4H4v9Zm0 7h6v-4H4v4Zm10 0h6v-9h-6v9Zm0-16v4h6V4h-6Z',
  chevron: 'M9 18l6-6-6-6',
};

export function Icon({ name, size = 16, strokeWidth = 1.8 }) {
  const path = ICONS[name];
  if (!path) {
    return null;
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === 'sun' && <circle cx="12" cy="12" r="4.2" />}
      {name === 'gear' && (
        <>
          <circle cx="14" cy="7" r="2.4" />
          <circle cx="10" cy="17" r="2.4" />
        </>
      )}
      <path d={path} />
    </svg>
  );
}

/**
 * Accessible icon button: the tooltip is visible text, aria-label is the
 * accessible name. Native `title` alone is not enough.
 */
export function IconButton({ icon, label, onClick, disabled = false, size = 17, className = '' }) {
  return (
    <span className="tip-wrap">
      <button
        type="button"
        className={`icon-btn ${className}`}
        aria-label={label}
        onClick={onClick}
        disabled={disabled}
      >
        <Icon name={icon} size={size} />
      </button>
      <span className="tip" role="tooltip">
        {label}
      </span>
    </span>
  );
}

/** Uses the single app-level confirm dialog when available. */
export function confirmAction(message, options = {}) {
  if (typeof window !== 'undefined' && typeof window.reclastmemConfirm === 'function') {
    return window.reclastmemConfirm(message, options);
  }
  return Promise.resolve(false);
}

export function EmptyState({ children }) {
  return <div className="muted flex h-full items-center justify-center p-8 text-center text-sm">{children}</div>;
}

/**
 * Dashboard quick actions in the top bar. Text labels on wide screens, one
 * compact menu below lg. Labels stay short; the tooltip carries the full text.
 */
export function QuickMenu({ t, onOpenFolder, onMcp, onAgents, onDistill, onSettings }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const onPointer = (event) => {
      if (!wrap.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKey = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const items = [
    { key: 'folder', label: t('quick.folder'), title: t('quick.folderTitle'), run: onOpenFolder },
    { key: 'mcp', label: t('quick.mcp'), title: t('quick.mcpTitle'), run: onMcp },
    { key: 'agent', label: t('quick.agent'), title: t('quick.agentTitle'), run: onAgents },
    { key: 'distill', label: t('quick.distill'), title: t('quick.distillTitle'), run: onDistill },
    { key: 'settings', label: t('quick.settings'), title: t('quick.settingsTitle'), run: onSettings },
  ];

  return (
    <>
      <span className="hidden items-center gap-1.5 lg:inline-flex">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            className="btn h-8 px-2 text-[11px]"
            title={item.title}
            aria-label={item.title}
            onClick={item.run}
          >
            {item.label}
          </button>
        ))}
      </span>

      <span className="relative lg:hidden" ref={wrap}>
        <button
          type="button"
          className="btn h-8 px-2 text-[11px]"
          title={t('quick.menuTitle')}
          aria-label={t('quick.menuTitle')}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {t('quick.menu')}
        </button>
        {open && (
          <div
            className="absolute right-0 top-[34px] z-40 w-[190px] overflow-hidden rounded-lg border shadow-xl"
            style={{ background: 'var(--panel)', borderColor: 'var(--border)' }}
            role="menu"
          >
            {items.map((item) => (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                className="block w-full px-3 py-2 text-left text-[12px] hover:bg-[var(--panel-2)]"
                title={item.title}
                onClick={() => {
                  setOpen(false);
                  item.run();
                }}
              >
                {item.title}
              </button>
            ))}
          </div>
        )}
      </span>
    </>
  );
}

export const PALETTE = ['blue', 'green', 'orange', 'red', 'violet', 'teal', 'pink', 'slate'];

export const COLOR_HEX = {
  blue: '#3b82f6',
  green: '#22c55e',
  orange: '#f59e0b',
  red: '#ef4444',
  violet: '#8b5cf6',
  teal: '#14b8a6',
  pink: '#ec4899',
  slate: '#64748b',
};

export function paletteStyle(color) {
  const hex = COLOR_HEX[color] ?? COLOR_HEX.slate;
  return { borderColor: hex, color: hex, background: `${hex}1a` };
}

export function ColorDot({ color, size = 8 }) {
  return (
    <span
      className="inline-block shrink-0 rounded-full"
      style={{ width: size, height: size, background: COLOR_HEX[color] ?? COLOR_HEX.slate }}
    />
  );
}

export function ColorPicker({ value, onChange, label }) {
  return (
    <div className="field">
      {label && <span className="field-label">{label}</span>}
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={label}>
        {PALETTE.map((color) => (
          <button
            key={color}
            type="button"
            role="radio"
            aria-checked={value === color}
            aria-label={color}
            title={color}
            onClick={() => onChange(color)}
            className="h-6 w-6 rounded-full border-2"
            style={{
              background: COLOR_HEX[color],
              borderColor: value === color ? 'var(--text)' : 'transparent',
            }}
          />
        ))}
      </div>
    </div>
  );
}

/** Rounded, filled checkbox shared by routines, cards and quick notes. */
export function Tick({ checked, onChange, label, disabled = false }) {
  return (
    <input
      type="checkbox"
      className="tick"
      checked={checked}
      disabled={disabled}
      aria-label={label}
      title={label}
      onChange={onChange}
    />
  );
}

export function Switch({ checked, onChange, label, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`switch ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-knob" />
    </button>
  );
}
