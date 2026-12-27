import { dateLabel, type ComboOption, type DateValue } from '../../components/filterParts';

/**
 * WS2 part B: the Sightings filters and their place in the address (ws2/designs, approved
 * 20/12/2026). Officers are shown by number only (owner, 21/12/2026).
 */
export type Filters = { branch?: string; date: DateValue; area?: string; type?: string; officer?: string; page: number; size: number };

export const SIZES = [50, 100, 150, 200];

export type Choices = {
  peAreas: { value: string; name?: string }[];
  rpAreas: { value: string }[];
  types: { value: string; label: string; group: 'offence' | 'outcome' }[];
  officers: { number: string; left: boolean; branch?: string }[];
  governance?: { branches: { key: string; name: string }[] };
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const whole = (v: string | null, min: number, max: number, dflt: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : dflt;
};

/** The filters an address holds. Values the server would refuse are left out. */
export function readFilters(p: URLSearchParams): Filters {
  const from = p.get('from') ?? '';
  const to = p.get('to') ?? '';
  const today = p.get('today') === '1';
  const area = p.get('area') ?? '';
  const officer = p.get('officer') ?? '';
  const branch = p.get('branch') ?? '';
  const size = whole(p.get('size'), 50, 200, 50);
  return {
    ...(/^(all|[a-z][a-z0-9-]{1,31})$/.test(branch) ? { branch } : {}),
    date: today ? { today: true } : { today: false, ...(DAY.test(from) ? { from } : {}), ...(DAY.test(to) ? { to } : {}) },
    ...(/^(pe|rp):.{1,64}$/.test(area) ? { area } : {}),
    ...(p.get('type') ? { type: p.get('type')! } : {}),
    ...(/^[A-Za-z0-9-]{1,16}$/.test(officer) ? { officer } : {}),
    page: whole(p.get('page'), 1, 100000, 1),
    size: SIZES.includes(size) ? size : 50,
  };
}

/**
 * The view to show: on a phone, 50 a page (it has no page size), at the page holding the first row
 * of the address's page; elsewhere, the address as it is.
 */
export const viewFor = (f: Filters, phone: boolean): Filters =>
  phone && f.size !== 50 ? { ...f, size: 50, page: Math.floor(((f.page - 1) * f.size) / 50) + 1 } : f;

/** The address for these filters: only what is set, page 1 and 50 left out. */
export function writeFilters(f: Filters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.branch) p.set('branch', f.branch);
  if (f.date.today) p.set('today', '1');
  else {
    if (f.date.from) p.set('from', f.date.from);
    if (f.date.to) p.set('to', f.date.to);
  }
  if (f.area) p.set('area', f.area);
  if (f.type) p.set('type', f.type);
  if (f.officer) p.set('officer', f.officer);
  if (f.page > 1) p.set('page', String(f.page));
  if (f.size !== 50) p.set('size', String(f.size));
  return p;
}

/**
 * The query for the server. Governance staff start on Every branch (owner, 20/12/2026): with no
 * branch in the address, `governance` sends branch=all.
 */
export function apiQuery(f: Filters, governance: boolean, page = f.page, size = f.size): string {
  const p = writeFilters({ ...f, page: 1, size: 50 });
  if (!f.branch && governance) p.set('branch', 'all');
  p.set('page', String(page));
  p.set('size', String(size));
  return p.toString();
}

/** How many of the four filters (date, area, type, officer) are set. */
export const filterCount = (f: Filters) => [dateLabel(f.date), f.area, f.type, f.officer].filter(Boolean).length;

/** The filters cleared, keeping the branch and the page size. */
export const cleared = (f: Filters): Filters => ({ branch: f.branch, date: { today: false }, page: 1, size: f.size });

/** The area choices, PE areas then RP areas. */
export const areaOptions = (c: Choices | undefined): ComboOption[] => [
  ...(c?.peAreas ?? []).map((a) => ({ value: `pe:${a.value}`, label: `PE ${a.value}${a.name ? ` · ${a.name}` : ''}`, group: 'PE areas' })),
  ...(c?.rpAreas ?? []).map((a) => ({ value: `rp:${a.value}`, label: `RPA-${a.value}`, group: 'RP areas' })),
];
export const typeOptions = (c: Choices | undefined): ComboOption[] =>
  (c?.types ?? []).map((t) => ({ value: t.value, label: t.group === 'offence' ? `${t.value} · ${t.label}` : t.label, group: t.group === 'offence' ? 'Offences (infringement or warning)' : 'Scan outcomes' }));
/** Officers by number only; one who has left, or another branch's, says so beside the number. */
export const officerOptions = (c: Choices | undefined, branchName: (key: string) => string, every: boolean): ComboOption[] => {
  const seen = new Map<string, { left: boolean; branches: string[] }>();
  for (const o of c?.officers ?? []) {
    const x = seen.get(o.number) ?? { left: true, branches: [] };
    x.left &&= o.left;
    if (o.branch) x.branches.push(branchName(o.branch));
    seen.set(o.number, x);
  }
  return [...seen].map(([number, x]) => ({
    value: number, label: number,
    note: [every ? x.branches.join(', ') : '', x.left ? 'left' : ''].filter(Boolean).join(' · ') || undefined,
    group: every ? 'Officers · every branch' : 'Officers · this branch',
  }));
};

/** A set filter as its control shows it. */
export function valueLabel(kind: 'area' | 'type', value: string, c: Choices | undefined): string {
  const o = (kind === 'area' ? areaOptions(c) : typeOptions(c)).find((x) => x.value === value);
  if (o) return o.label;
  return kind === 'area' ? (value.startsWith('rp:') ? `RPA-${value.slice(3)}` : `PE ${value.slice(3)}`) : value;
}

export const OUTCOME_LABEL: Record<string, string> = {
  recorded: 'Recorded', within_allowance: 'Within allowance', overstay: 'Overstay', hot_sighting: 'Hot sighting', permit_unconfirmed: 'Permit unconfirmed',
  permit_valid: 'Valid permit', flag_confirmed: 'Flag confirmed', reviewed: 'Reviewed',
};
const OFFENCES = ['701', '702', '728', '621'];

export type Tag = { text: string; tone: 'alert' | 'pending' | 'active' | 'inactive' | 'issued' };
/**
 * The one outcome tag of a row (ws2/designs): an infringement in force, else an official warning,
 * shows its code ("702 · Warning") in place of the current page's second line.
 */
/** The red sign a scan was taken under (owner 27/12/2026). */
const RED_SIGN_LABEL: Record<string, string> = { clearway: 'Clearway', no_stopping: 'No Stopping', no_parking: 'No Parking' };

export function outcomeTag(s: { outcome: string; redSign?: string | null; infringement?: { offenceCode: string | null } | null; warning?: { offenceCode?: string } | null }): Tag {
  if (s.infringement) return { text: `${s.infringement.offenceCode ?? ''} · Infringement`.replace(/^ · /, ''), tone: 'issued' };
  if (s.warning?.offenceCode && OFFENCES.includes(s.warning.offenceCode)) return { text: `${s.warning.offenceCode} · Warning`, tone: 'alert' };
  const sign = RED_SIGN_LABEL[s.redSign ?? ''];
  if (sign && s.outcome === 'reviewed') return { text: sign, tone: 'alert' };
  if (sign && s.outcome === 'overstay') return { text: `${sign} · time ended`, tone: 'alert' };
  const tone: Tag['tone'] = ['overstay', 'hot_sighting', 'flag_confirmed'].includes(s.outcome) ? 'alert' : s.outcome === 'permit_valid' ? 'active' : s.outcome === 'permit_unconfirmed' ? 'pending' : 'inactive';
  return { text: OUTCOME_LABEL[s.outcome] ?? s.outcome, tone };
}

/** The council day (YYYY-MM-DD) in a time zone. */
export const councilToday = (timeZone = 'Australia/Melbourne', now = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
