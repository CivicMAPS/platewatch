import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ComboOption } from './filterParts';

export type { ComboOption } from './filterParts';

/** The label with each match of the typed text marked. */
function marked(label: string, typed: string): ReactNode {
  const t = typed.trim().toLowerCase();
  if (!t) return label;
  const out: ReactNode[] = [];
  let from = 0;
  for (let at = label.toLowerCase().indexOf(t); at >= 0; at = label.toLowerCase().indexOf(t, from)) {
    out.push(label.slice(from, at), <mark key={at} className="bg-transparent font-extrabold text-inherit underline">{label.slice(at, at + t.length)}</mark>);
    from = at + t.length;
  }
  out.push(label.slice(from));
  return out;
}

/**
 * WS1 shared part: type-to-complete (ws2/designs). The typed text matches anywhere in a label
 * ("09" finds RPA-09); up and down move, Enter chooses, Escape closes (the panel around it).
 * Choices keep their groups, in the order first seen.
 */
export function Combo({ options, onPick, placeholder = 'Type to search', empty = 'No match.', testId }: {
  options: ComboOption[]; onPick: (o: ComboOption) => void; placeholder?: string; empty?: string; testId?: string;
}) {
  const [typed, setTyped] = useState('');
  const [hi, setHi] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const shown = useMemo(() => {
    const t = typed.trim().toLowerCase();
    return t ? options.filter((o) => o.label.toLowerCase().includes(t)) : options;
  }, [options, typed]);
  const at = Math.min(hi, Math.max(0, shown.length - 1));
  const move = (n: number) => {
    const next = Math.max(0, Math.min(shown.length - 1, at + n));
    setHi(next);
    list.current?.querySelector(`[data-i="${next}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter' && shown[at]) { e.preventDefault(); onPick(shown[at]); }
  };
  let group: string | undefined;
  return (
    <div data-testid={testId}>
      <input autoFocus role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={shown[at] ? `${id}-${at}` : undefined}
        aria-autocomplete="list" value={typed} placeholder={placeholder} onKeyDown={key} onChange={(e) => { setTyped(e.target.value); setHi(0); }}
        className="w-full rounded-lg border border-civic-neutral-200 bg-civic-surface px-2.5 py-2 text-civic-neutral-900 outline-none focus:ring-2 focus:ring-civic-accent" />
      <div ref={list} id={`${id}-list`} role="listbox" className="mt-1 max-h-72 overflow-auto">
        {shown.length ? shown.map((o, i) => {
          const head = o.group && o.group !== group ? o.group : null;
          group = o.group;
          return (
            <div key={`${o.group ?? ''}:${o.value}`}>
              {head ? <div className="mx-1.5 mb-1 mt-2.5 text-[11px] font-bold uppercase tracking-wider text-civic-neutral-500" aria-hidden="true">{head}</div> : null}
              <div id={`${id}-${i}`} data-i={i} role="option" aria-selected={i === at} data-value={o.value} onMouseEnter={() => setHi(i)}
                onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(o)}
                className={`cursor-pointer whitespace-nowrap rounded-md px-2 py-1.5 ${i === at ? 'bg-civic-accent/20' : ''}`}>
                {marked(o.label, typed)}{o.note ? <span className="ml-1.5 text-civic-neutral-500">{o.note}</span> : null}
              </div>
            </div>
          );
        }) : <p className="px-2 py-2 text-civic-neutral-600">{empty}</p>}
      </div>
    </div>
  );
}
