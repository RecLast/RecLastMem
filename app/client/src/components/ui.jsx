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
    <button type="button" className="btn btn-ghost h-7 px-2 text-[11px]" onClick={copy}>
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
      <path d={path} />
    </svg>
  );
}

export function EmptyState({ children }) {
  return <div className="muted flex h-full items-center justify-center p-8 text-center text-sm">{children}</div>;
}
