/**
 * Review F8 (22/12/2026): the console shows times in the council's time zone (GET /api/console/me
 * `timeZone`), not the browser's, so a timestamp reads the same on every computer and matches the
 * handsets, notices and audit. Set at sign-in; until then the council default.
 */
const DEFAULT_ZONE = 'Australia/Melbourne';
let zone = DEFAULT_ZONE;

export const setDisplayTimeZone = (tz: string | null | undefined) => { zone = tz || DEFAULT_ZONE; };
export const displayTimeZone = () => zone;

const fmts = new Map<string, Intl.DateTimeFormat>();
/** Year, month, day, hour, minute and second of a moment in a time zone. */
export function partsIn(v: number | string | Date, tz = zone) {
  let f = fmts.get(tz);
  if (!f) fmts.set(tz, (f = new Intl.DateTimeFormat('en-AU', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })));
  const p = Object.fromEntries(f.formatToParts(new Date(v)).map((x) => [x.type, Number(x.value)]));
  return { y: p.year!, mo: p.month!, d: p.day!, h: p.hour!, mi: p.minute!, s: p.second! };
}

const pad = (n: number) => String(n).padStart(2, '0');
/** dd/mm/yyyy hh:mm:ss in the council's zone. */
export const zonedStamp = (v: number | string) => { const d = partsIn(v); return `${pad(d.d)}/${pad(d.mo)}/${d.y} ${pad(d.h)}:${pad(d.mi)}:${pad(d.s)}`; };
/** hh:mm:ss in the council's zone. */
export const zonedClock = (v: number | string) => { const d = partsIn(v); return `${pad(d.h)}:${pad(d.mi)}:${pad(d.s)}`; };
/** yyyy-mm-ddThh:mm for a datetime-local input, in the council's zone. */
export const toZonedInput = (v: number, tz = zone) => { const p = partsIn(v, tz); return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`; };
/** The moment a datetime-local value (yyyy-mm-ddThh:mm, the council's wall clock) names. NaN if not a time. */
export function fromZonedInput(s: string, tz = zone): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (!m) return NaN;
  const wall = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0));
  // The zone's offset at that wall time: guess, then correct once (enough across a DST change).
  let t = wall;
  for (let i = 0; i < 2; i++) { const p = partsIn(t, tz); t = wall - (Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - t); }
  return t;
}
