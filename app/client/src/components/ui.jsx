import { useState } from 'react';

export function Section({ title, description, actions, children }) {
  return (
    <section className="section">
      {(title || actions) && (
        <div className="section-head">
          <div className="min-w-0">
            {title && <h3 className="section-title">{title}</h3>}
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

export function EmptyState({ children }) {
  return <div className="muted flex h-full items-center justify-center p-8 text-center text-sm">{children}</div>;
}
