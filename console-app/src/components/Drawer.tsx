import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide';
import { Icon } from './Icon';

/**
 * A panel from the right over the page (WS1 shared part): closes on Escape, the close button or a
 * click on the shade; focus moves to its close button and back to where it was when it closes.
 */
export function Drawer({ title, label, onClose, children, footer, testId, width = 'max-w-md' }: {
  title: ReactNode; label?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; testId?: string; width?: string;
}) {
  const close = useRef<HTMLButtonElement>(null);
  // The latest onClose, so a page that redraws (Sightings refreshes every 4 s) does not move the focus.
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') closeNow.current(); };
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('keydown', esc); before?.focus?.(); };
  }, []);
  return (
    <div className="fixed inset-0 z-30 flex justify-end">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} aria-hidden="true" />
      <aside role="dialog" aria-modal="true" aria-label={label ?? (typeof title === 'string' ? title : undefined)} data-testid={testId}
        className={`relative flex h-full w-full ${width} flex-col bg-civic-surface text-civic-neutral-900 shadow-xl`}>
        <header className="flex items-center justify-between gap-2 border-b border-civic-neutral-200 px-4 py-3">
          <h2 className="min-w-0 truncate font-display text-base font-semibold">{title}</h2>
          <button ref={close} type="button" aria-label="Close" data-testid="drawer-close" onClick={onClose}
            className="inline-flex items-center justify-center rounded p-1.5 text-civic-neutral-500 hover:bg-civic-neutral-100 hover:text-civic-neutral-900"><Icon node={X} size={18} /></button>
        </header>
        <div className="flex-1 overflow-auto p-4">{children}</div>
        {footer ? <footer className="flex items-center gap-3 border-t border-civic-neutral-200 px-4 py-3">{footer}</footer> : null}
      </aside>
    </div>
  );
}
