import { type DateValue } from './filterParts';

export { dateLabel, type DateValue } from './filterParts';

/**
 * WS1 shared part: date range with a "Today only" box (ws2/designs). Dates are council days: the
 * server turns them into times in the council's zone, never the browser.
 */
export function DateRange({ value, onChange, today, testId }: { value: DateValue; onChange: (v: DateValue) => void; today: string; testId?: string }) {
  const field = 'mt-1 w-full rounded-lg border border-civic-neutral-200 bg-civic-surface px-2.5 py-2 text-civic-neutral-900 disabled:opacity-60';
  return (
    <div data-testid={testId} className="min-w-[300px]">
      <label className="flex items-center gap-2 px-0.5 py-1 font-semibold">
        <input type="checkbox" checked={value.today} data-testid="date-today" className="h-4 w-4 accent-civic-primary"
          onChange={(e) => onChange(e.target.checked ? { today: true } : { today: false })} />
        Today only
      </label>
      <div className="mt-2 flex gap-2">
        <label className="flex-1 text-xs text-civic-neutral-600">From
          <input type="date" className={field} disabled={value.today} value={value.today ? today : value.from ?? ''} max={value.to || undefined} data-testid="date-from"
            onChange={(e) => onChange({ today: false, from: e.target.value || undefined, to: value.to })} />
        </label>
        <label className="flex-1 text-xs text-civic-neutral-600">To
          <input type="date" className={field} disabled={value.today} value={value.today ? today : value.to ?? ''} min={value.from || undefined} data-testid="date-to"
            onChange={(e) => onChange({ today: false, from: value.from, to: e.target.value || undefined })} />
        </label>
      </div>
      <p className="mx-0.5 mt-2 text-xs text-civic-neutral-600">Council time. Untick Today only to choose dates.</p>
    </div>
  );
}
