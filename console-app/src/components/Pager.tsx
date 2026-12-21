import { ChevronLeft, ChevronRight } from 'lucide';
import { Icon } from './Icon';
import { pageList } from './filterParts';

export { pageList } from './filterParts';

const n = (x: number) => x.toLocaleString('en-AU');

/**
 * WS1 shared part: the pager (ws2/designs). "1–50 of 1,240" at the left, page numbers beside it,
 * and the page size. `compact` (a phone): ‹ › only, no page size.
 */
export function Pager({ page, size, total, onPage, onSize, sizes = [50, 100, 150, 200], compact = false, testId }: {
  page: number; size: number; total: number; onPage: (p: number) => void; onSize?: (s: number) => void; sizes?: number[]; compact?: boolean; testId?: string;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  const first = total ? (page - 1) * size + 1 : 0;
  const last = Math.min(total, page * size);
  const box = 'inline-flex h-8 min-w-8 items-center justify-center rounded-md border px-2 font-semibold';
  const step = (to: number, label: string, icon: typeof ChevronLeft) => (
    <button type="button" aria-label={label} disabled={to < 1 || to > pages} onClick={() => onPage(to)} data-testid={`page-${label === 'Previous page' ? 'prev' : 'next'}`}
      className={`${box} border-civic-neutral-200 bg-civic-surface disabled:opacity-40`}><Icon node={icon} size={16} /></button>
  );
  return (
    <nav aria-label="Pages" className="mt-3 flex flex-wrap items-center justify-between gap-3" data-testid={testId}>
      <div className={`flex flex-wrap items-center gap-4 ${compact ? 'w-full justify-between' : ''}`}>
        <span className="text-civic-neutral-600" data-testid="page-range">{first ? `${n(first)}–${n(last)}` : '0'} of {n(total)}</span>
        <div className="flex items-center gap-1">
          {step(page - 1, 'Previous page', ChevronLeft)}
          {compact ? null : pageList(page, pages).map((p, i) => p === null
            ? <span key={`gap${i}`} className="px-1 text-civic-neutral-500" aria-hidden="true">…</span>
            : <button key={p} type="button" aria-current={p === page ? 'page' : undefined} onClick={() => onPage(p)} data-testid={`page-${p}`}
                className={`${box} ${p === page ? 'border-civic-primary bg-civic-primary text-white' : 'border-civic-neutral-200 bg-civic-surface'}`}>{n(p)}</button>)}
          {step(page + 1, 'Next page', ChevronRight)}
        </div>
      </div>
      {compact || !onSize ? null : (
        <label className="inline-flex items-center gap-2 text-civic-neutral-600">
          <span className="sr-only">Rows per page</span>
          <select value={size} onChange={(e) => onSize(Number(e.target.value))} data-testid="page-size"
            className="rounded-lg border border-civic-neutral-200 bg-civic-surface px-2.5 py-1.5 font-medium text-civic-neutral-900">
            {sizes.map((s) => <option key={s} value={s}>{s} per page</option>)}
          </select>
        </label>
      )}
    </nav>
  );
}
