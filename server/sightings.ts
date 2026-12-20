/**
 * WS2 part A (owner 18/12/2026 and 20/12/2026): Enforcement › Sightings, paged and filtered on the
 * server. `GET /api/console/scans` takes a page, a page size and four filters, joined with AND:
 *
 * - date: `from` and `to` council days (YYYY-MM-DD, the council's time zone), or `today=1`;
 * - area: `pe:<patrol zone>` or `rp:<residential parking area>`, read from this branch's lists;
 * - type: an offence code (an infringement issued from the sighting, or an official warning) or a
 *   scan outcome (Overstay, Valid permit, Within allowance, Recorded);
 * - officer: the officer number the scan is credited to.
 *
 * `GET /api/console/sightings/filters` lists the choices, built from this branch's own data at
 * request time. Every query runs in the console's context, so nothing from another branch or
 * council is offered or returned. Searching every branch (governance and audit) is part A2.
 *
 * `limit` without `page` or `size` keeps the old shape (the latest N scans) for older callers.
 */
import type { Db } from './db';
import { HttpError, type Ctx, type Router } from './http';
import { councilDay } from './safety';
import { offenceLabel, type OffenceCode } from '../src/lib/offence';

export const OFFENCE_TYPES = ['701', '702', '728'] as const satisfies readonly OffenceCode[];
export const OUTCOME_TYPES = { overstay: 'Overstay', permit_valid: 'Valid permit', within_allowance: 'Within allowance', recorded: 'Recorded' } as const;
export type SightingType = (typeof OFFENCE_TYPES)[number] | keyof typeof OUTCOME_TYPES;
export const PAGE_SIZES = [50, 100, 150, 200] as const;
export const MAX_PAGE = 100_000;

export interface SightingsQuery {
  page: number;
  size: number;
  from?: string;
  to?: string;
  area?: { kind: 'pe' | 'rp'; value: string };
  type?: SightingType;
  officer?: string;
}

const bad = (message: string) => new HttpError(400, 'invalid', message);

/** A real calendar day written YYYY-MM-DD. */
export function validDay(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return d.getUTCFullYear() === +m[1]! && d.getUTCMonth() === +m[2]! - 1 && d.getUTCDate() === +m[3]!;
}

/** Reads and checks the query. Anything it does not recognise is refused with 400, never ignored. */
export function parseSightingsQuery(p: URLSearchParams, today: string): SightingsQuery {
  const one = (k: string): string | undefined => {
    const all = p.getAll(k);
    if (all.length > 1) throw bad(`${k} is given more than once.`);
    const v = all[0]?.trim();
    return v === '' ? undefined : v;
  };
  const page = one('page') ?? '1';
  if (!/^\d{1,6}$/.test(page) || +page < 1 || +page > MAX_PAGE) throw bad(`page must be a whole number from 1 to ${MAX_PAGE}.`);
  const size = one('size') ?? '50';
  if (!(PAGE_SIZES as readonly number[]).includes(Number(size)) || !/^\d+$/.test(size)) throw bad(`size must be one of ${PAGE_SIZES.join(', ')}.`);
  const q: SightingsQuery = { page: +page, size: +size };

  const todayOnly = one('today');
  if (todayOnly !== undefined && todayOnly !== '1') throw bad('today must be 1.');
  let from = one('from');
  let to = one('to');
  if (todayOnly) {
    if (from || to) throw bad('today cannot be given with from or to.');
    from = to = today;
  }
  for (const [k, v] of [['from', from], ['to', to]] as const) if (v !== undefined && !validDay(v)) throw bad(`${k} must be a date written YYYY-MM-DD.`);
  if (from && to && from > to) throw bad('from must not be after to.');
  if (from) q.from = from;
  if (to) q.to = to;

  const area = one('area');
  if (area !== undefined) {
    const m = /^(pe|rp):(.{1,64})$/.exec(area);
    if (!m || !m[2]!.trim()) throw bad('area must be pe:<patrol zone> or rp:<residential parking area>.');
    q.area = { kind: m[1] as 'pe' | 'rp', value: m[2]!.trim() };
  }
  const type = one('type');
  if (type !== undefined) {
    if (!(OFFENCE_TYPES as readonly string[]).includes(type) && !(type in OUTCOME_TYPES)) throw bad(`type must be one of ${[...OFFENCE_TYPES, ...Object.keys(OUTCOME_TYPES)].join(', ')}.`);
    q.type = type as SightingType;
  }
  const officer = one('officer');
  if (officer !== undefined) {
    if (!/^[A-Za-z0-9-]{1,16}$/.test(officer)) throw bad('officer must be an officer number.');
    q.officer = officer;
  }
  return q;
}

/** The WHERE clause for a query, every value a parameter. `s` is the scans table. */
export function sightingsWhere(q: SightingsQuery, timeZone: string): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  const $ = (v: unknown) => `$${params.push(v)}`;
  const and: string[] = [];
  if (q.from || q.to) {
    const tz = $(timeZone);
    if (q.from) and.push(`s.captured_at >= (${$(q.from)}::date::timestamp at time zone ${tz})`);
    if (q.to) and.push(`s.captured_at < ((${$(q.to)}::date + 1)::timestamp at time zone ${tz})`);
  }
  if (q.area) and.push(`exists (select 1 from lists l where l.id = s.list_id and l.body is not null and l.body->>'${q.area.kind === 'pe' ? 'patrolZone' : 'rpa'}' = ${$(q.area.value)})`);
  if (q.type && (OFFENCE_TYPES as readonly string[]).includes(q.type)) {
    const code = $(q.type);
    and.push(`(exists (select 1 from infringements i where i.scan_id = s.id and i.offence_code = ${code} and i.status not in ('allocated', 'cancelled')) or s.data->'warning'->>'offenceCode' = ${code})`);
  } else if (q.type) and.push(`s.outcome = ${$(q.type)}`);
  if (q.officer) and.push(`s.officer_number = ${$(q.officer)}`);
  return { sql: and.length ? `where ${and.join(' and ')}` : '', params };
}

const ms = (d: Date | null | undefined) => (d ? d.getTime() : null);
type ScanRow = {
  id: string; plate: string; outcome: string; captured_at: Date; officer_number: string | null; officer_source: string | null; claimed_officer: string | null;
  list_id: string | null; lat: number | null; lng: number | null; accuracy_m: number | null; has_thumb: boolean; has_evidence: boolean; payment: unknown; warning: unknown;
};
const COLUMNS = `s.id, s.plate, s.outcome, s.captured_at, s.officer_number, s.officer_source, s.claimed_officer, s.list_id, s.lat, s.lng, s.accuracy_m,
  (s.thumb_key is not null or s.thumb_jpeg is not null) as has_thumb, exists (select 1 from evidence e where e.scan_id = s.id) as has_evidence,
  s.data->'payment' as payment, s.data->'warning' as warning`;
const scanOut = (s: ScanRow) => ({
  id: s.id, plate: s.plate, outcome: s.outcome, capturedAt: ms(s.captured_at), officerNumber: s.officer_number, officerSource: s.officer_source ?? null,
  ...(s.claimed_officer ? { claimedOfficer: s.claimed_officer } : {}), listId: s.list_id,
  location: s.lat === null ? null : { lat: s.lat, lng: s.lng, accuracyM: s.accuracy_m }, hasThumb: s.has_thumb, hasEvidence: s.has_evidence, payment: s.payment, warning: s.warning,
});

export interface SightingsHelpers {
  staffAuth: (c: Ctx) => Promise<unknown>;
  timeZone: string;
  now: () => number;
}

export function registerSightings(r: Router, db: Db, h: SightingsHelpers): void {
  r.on('GET', '/api/console/scans', async (c) => {
    await h.staffAuth(c);
    const p = c.url.searchParams;
    if (p.has('limit') && !p.has('page') && !p.has('size')) {
      const limit = Math.min(500, Number(p.get('limit')) || 100);
      const rows = await db.query<ScanRow>(`select ${COLUMNS} from scans s order by s.captured_at desc, s.id desc limit $1`, [limit]);
      return { scans: rows.rows.map(scanOut) };
    }
    const q = parseSightingsQuery(p, councilDay(h.now(), h.timeZone));
    const w = sightingsWhere(q, h.timeZone);
    const n = w.params.length;
    const rows = await db.query<ScanRow>(
      `select ${COLUMNS} from scans s ${w.sql} order by s.captured_at desc, s.id desc limit $${n + 1} offset $${n + 2}`,
      [...w.params, q.size, (q.page - 1) * q.size],
    );
    const total = (await db.query<{ n: number }>(`select count(*)::int n from scans s ${w.sql}`, w.params)).rows[0]!.n;
    return { scans: rows.rows.map(scanOut), total, page: q.page, size: q.size };
  });

  r.on('GET', '/api/console/sightings/filters', async (c) => {
    await h.staffAuth(c);
    const pe = await db.query<{ value: string; name: string | null }>(
      `select body->>'patrolZone' as value, max(body->>'patrolZoneName') as name from lists
        where body is not null and coalesce(body->>'patrolZone', '') <> '' group by 1 order by 1`,
    );
    const rp = await db.query<{ value: string }>(
      `select distinct body->>'rpa' as value from lists where body is not null and coalesce(body->>'rpa', '') <> '' order by 1`,
    );
    // Officers of this branch, those who have left included, and any number a scan was credited to
    // that is no longer on the roster.
    const officers = await db.query<{ number: string; name: string | null; active: boolean | null }>(
      `select o.number, st.name, st.active from (
         select officer_number as number from staff where officer_number is not null
         union select distinct officer_number from scans where officer_number is not null
       ) o left join staff st on st.officer_number = o.number order by o.number`,
    );
    return {
      peAreas: pe.rows.map((x) => ({ value: x.value, ...(x.name ? { name: x.name } : {}) })),
      rpAreas: rp.rows.map((x) => ({ value: x.value })),
      types: [
        ...OFFENCE_TYPES.map((code) => ({ value: code, label: offenceLabel(code), group: 'offence' as const })),
        ...Object.entries(OUTCOME_TYPES).map(([value, label]) => ({ value, label, group: 'outcome' as const })),
      ],
      officers: officers.rows.map((x) => ({ number: x.number, ...(x.name ? { name: x.name } : {}), left: x.active !== true })),
    };
  });
}
