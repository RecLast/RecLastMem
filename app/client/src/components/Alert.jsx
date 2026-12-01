export const SEVERITY = {
  info: { color: 'var(--accent)', icon: 'i' },
  success: { color: 'var(--ok)', icon: '✓' },
  warn: { color: 'var(--warn)', icon: '!' },
  error: { color: 'var(--danger)', icon: '×' },
};

export function Alert({ severity = 'info', title, children, actions, className = '' }) {
  const style = SEVERITY[severity] ?? SEVERITY.info;
  return (
    <div
      className={`flex flex-wrap items-start gap-2 rounded-lg border px-3 py-2 text-[12px] ${className}`}
      style={{
        borderColor: style.color,
        background: `color-mix(in srgb, ${style.color} 8%, transparent)`,
      }}
      role={severity === 'error' ? 'alert' : 'status'}
    >
      <span
        className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold"
        style={{ background: style.color, color: '#fff' }}
        aria-hidden="true"
      >
        {style.icon}
      </span>
      <div className="min-w-0 flex-1">
        {title && <div className="font-medium">{title}</div>}
        {children && <div className="muted leading-relaxed">{children}</div>}
      </div>
      {actions && <div className="ml-auto flex flex-wrap gap-1">{actions}</div>}
    </div>
  );
}
