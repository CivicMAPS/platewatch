import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, X, type IconNode } from 'lucide';
import { Icon } from './Icon';

/**
 * WS1 shared parts: the filter bar (ws2/designs). One row of controls; a set control shows its value
 * with × to remove it, and "Clear N" removes them all.
 */
export function FilterBar({ children, count, onClear, testId }: { children: ReactNode; count: number; onClear: () => void; testId?: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2" data-testid={testId} role="group" aria-label="Filters">
      {children}
      {count ? <button type="button" className="whitespace-nowrap px-1 font-semibold text-patrol-600 hover:underline" data-testid="filters-clear" onClick={onClear}>Clear {count}</button> : null}
    </div>
  );
}

/**
 * One control of the filter bar: a button showing the label, or the value once set, that opens a
 * panel below it. The panel closes on Escape (focus back on the button) or a click outside it.
 * `block`: full width, as in the phone's filter sheet.
 */
export function FilterControl({ icon, label, value, onRemove, children, testId, block = false, panelClass = '' }: {
  icon: IconNode; label: string; value?: ReactNode; onRemove?: () => void; children: (close: () => void) => ReactNode; testId?: string; block?: boolean; panelClass?: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const set = value !== undefined && value !== null;
  const close = () => { setOpen(false); button.current?.focus(); };
  return (
    <div ref={box} className={`relative ${block ? 'flex w-full' : 'inline-flex'}`} data-testid={testId} data-set={set || undefined}>
      <span className={`inline-flex items-center rounded-lg border bg-civic-surface ${block ? 'w-full' : ''} ${set ? 'border-civic-primary ring-1 ring-inset ring-civic-primary' : 'border-civic-neutral-200'}`}>
        <button ref={button} type="button" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}
          className={`inline-flex items-center gap-1.5 whitespace-nowrap py-1.5 pl-2.5 font-medium ${block ? 'flex-1 py-2.5' : ''} ${set ? 'pr-1 text-civic-neutral-900' : 'pr-2.5 text-civic-neutral-600'}`}>
          <Icon node={icon} size={16} />
          {set ? <b className="font-semibold">{value}</b> : <>{label}<Icon node={ChevronDown} size={16} /></>}
        </button>
        {set && onRemove ? (
          <button type="button" aria-label={`Remove ${label}`} data-testid={testId ? `${testId}-remove` : undefined} onClick={onRemove}
            className="mr-1 rounded p-1 text-civic-neutral-500 hover:bg-civic-neutral-100 hover:text-civic-neutral-900"><Icon node={X} size={14} /></button>
        ) : null}
      </span>
      {open ? (
        <div role="dialog" aria-label={label}
          className={`absolute left-0 top-[calc(100%+6px)] z-20 min-w-[290px] rounded-xl border border-civic-neutral-200 bg-civic-surface p-2.5 text-civic-neutral-900 shadow-xl ${panelClass}`}>
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}
