import { useEffect, useRef } from 'react';
import { SEVERITY } from './Alert.jsx';

export function Dialog({
  open,
  title,
  severity = 'info',
  onClose,
  children,
  actions,
  role = 'dialog',
  width = 'max-w-lg',
}) {
  const panel = useRef(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const onKey = (event) => {
      if (event.key === 'Escape') {
        onClose?.();
      }
      if (event.key === 'Tab' && panel.current) {
        const focusable = panel.current.querySelectorAll(
          'button, input, select, textarea, [href], [tabindex]:not([tabindex="-1"])',
        );
        if (focusable.length === 0) {
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    panel.current?.querySelector('input, textarea, button')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) {
    return null;
  }
  const style = SEVERITY[severity] ?? SEVERITY.info;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onClick={onClose}
    >
      <div
        ref={panel}
        className={`card max-h-[85vh] w-full overflow-y-auto p-4 ${width}`}
        style={{ borderTop: `3px solid ${style.color}` }}
        role={role}
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center gap-2">
          <span
            className="flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold"
            style={{ background: style.color, color: '#fff' }}
            aria-hidden="true"
          >
            {style.icon}
          </span>
          <h3 className="section-title">{title}</h3>
          <button type="button" className="btn btn-ghost ml-auto h-7" onClick={onClose}>
            ×
          </button>
        </div>
        {children}
        {actions && <div className="mt-4 flex flex-wrap justify-end gap-2">{actions}</div>}
      </div>
    </div>
  );
}
