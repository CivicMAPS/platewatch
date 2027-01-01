/**
 * WS2 part A (owner 18/12/2026 and 20/12/2026): Enforcement › Sightings, paged and filtered on the
 * server. `GET /api/console/scans` takes a page, a page size and four filters, joined with AND:
 *
 * - date: `from` and `to` council days (YYYY-MM-DD, the council's time zone), or `today=1`;
 * - area: `pe:<patrol zone>` or `rp:<residential parking area>`, read from this branch's lists;
 * - type: an offence code (an infringement issued from the sighting, or an official warning) or a
 *   scan outcome (Overstay, Valid permit, Within allowance, Recorded);
 * - officer: the officer number the scan is credited to;
 * - plate: one vehicle's sightings (Tagged vehicles, for a tag with no sighting behind it).
 *
 * `GET /api/console/sightings/filters` lists the choices, built from this branch's own data at
 * request time. Every query runs in the console's context, so nothing from another branch or
 * council is offered or returned. Searching every branch (governance and audit) is part A2.
 *
 * `limit` without `page` or `size` keeps the old shape (the latest N scans) for older callers.
 */
import type { Db } from './db';
import { HttpError, send, type Ctx, type Router } from './http';
import type { PhotoStorage } from './photoStorage';
import { councilDay } from './safety';
import { offenceLabel, type OffenceCode } from '../src/lib/offence';
import { normalisePlate, plateKey } from '../src/lib/plate';

export const OFFENCE_TYPES = ['701', '702', '728', '621'] as const satisfies readonly OffenceCode[];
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
  /** The plate's key (`plateKey`). */
  plate?: string;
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
  const plate = one('plate');
  if (plate !== undefined) {
    const key = plate.length <= 16 ? plateKey(normalisePlate(plate)) : '';
    if (!key) throw bad('plate must be a registration.');
    q.plate = key;
  }
  return q;
}

/** The WHERE clause for a query, every value a parameter. `s` is the scans table. */
/** A branch schema's table, quoted; unqualified for the console's own context. */
const tableIn = (schema: string | undefined) => (t: string) => (schema ? `"${schema.replace(/"/g, '""')}".${t}` : t);

/**
 * The WHERE clause for a query, every value a parameter. `s` is the scans table. With `schema`, the
 * tables it reads are those of that branch schema; with `params`, values join that list (so one
 * statement can hold a clause per branch).
 */
export function sightingsWhere(q: SightingsQuery, timeZone: string, schema?: string, params: unknown[] = []): { sql: string; params: unknown[] } {
  const t = tableIn(schema);
  const $ = (v: unknown) => `$${params.push(v)}`;
  const and: string[] = [];
  if (q.from || q.to) {
    const tz = $(timeZone);
    if (q.from) and.push(`s.captured_at >= (${$(q.from)}::date::timestamp at time zone ${tz})`);
    if (q.to) and.push(`s.captured_at < ((${$(q.to)}::date + 1)::timestamp at time zone ${tz})`);
  }
  if (q.area) and.push(`exists (select 1 from ${t('lists')} l where l.id = s.list_id and l.body is not null and l.body->>'${q.area.kind === 'pe' ? 'patrolZone' : 'rpa'}' = ${$(q.area.value)})`);
  if (q.type && (OFFENCE_TYPES as readonly string[]).includes(q.type)) {
    const code = $(q.type);
    and.push(`(exists (select 1 from ${t('infringements')} i where i.scan_id = s.id and i.offence_code = ${code} and i.status not in ('allocated', 'cancelled')) or s.data->'warning'->>'offenceCode' = ${code})`);
  } else if (q.type) and.push(`s.outcome = ${$(q.type)}`);
  if (q.officer) and.push(`s.officer_number = ${$(q.officer)}`);
  if (q.plate) and.push(`s.plate_key = ${$(q.plate)}`);
  return { sql: and.length ? `where ${and.join(' and ')}` : '', params };
}

const ms = (d: Date | null | undefined) => (d ? d.getTime() : null);
type ScanRow = {
  id: string; plate: string; outcome: string; captured_at: Date; officer_number: string | null; officer_source: string | null; claimed_officer: string | null;
  list_id: string | null; lat: number | null; lng: number | null; accuracy_m: number | null; has_thumb: boolean; has_evidence: boolean; payment: unknown; warning: unknown; red_sign?: string | null;
  infringement: { offenceCode: string | null; status: string } | null; place: { street: string | null; suburb: string | null } | null;
  branch?: string;
};
/**
 * A row's columns. WS2 part B: the infringement in force issued from the scan (for the one outcome
 * tag, e.g. "701 · Infringement") and the street of its kerb list (the Location column).
 */
const columns = (schema?: string) => `s.id, s.plate, s.outcome, s.captured_at, s.officer_number, s.officer_source, s.claimed_officer, s.list_id, s.lat, s.lng, s.accuracy_m,
  (s.thumb_key is not null or s.thumb_jpeg is not null) as has_thumb, exists (select 1 from ${tableIn(schema)('evidence')} e where e.scan_id = s.id) as has_evidence,
  s.data->'payment' as payment, s.data->'warning' as warning, s.data->'meta'->'restriction'->>'redSign' as red_sign,
  (select json_build_object('offenceCode', i.offence_code, 'status', i.status) from ${tableIn(schema)('infringements')} i
    where i.scan_id = s.id and i.status in ('issued', 'void_requested', 'paid') order by i.issued_at desc nulls last limit 1) as infringement,
  (select json_build_object('street', l.body->'segment'->>'street', 'suburb', l.body->'segment'->>'suburb') from ${tableIn(schema)('lists')} l
    where l.id = s.list_id and l.body is not null and coalesce(l.body->'segment'->>'street', '') <> '') as place`;
const scanOut = (s: ScanRow) => ({
  id: s.id, plate: s.plate, outcome: s.outcome, capturedAt: ms(s.captured_at), officerNumber: s.officer_number, officerSource: s.officer_source ?? null,
  ...(s.claimed_officer ? { claimedOfficer: s.claimed_officer } : {}), listId: s.list_id,
  location: s.lat === null ? null : { lat: s.lat, lng: s.lng, accuracyM: s.accuracy_m }, hasThumb: s.has_thumb, hasEvidence: s.has_evidence, payment: s.payment, warning: s.warning,
  ...(s.red_sign ? { redSign: s.red_sign } : {}),
  ...(s.infringement ? { infringement: s.infringement } : {}), ...(s.place ? { place: s.place } : {}),
  ...(s.branch ? { branch: s.branch } : {}),
});

/** A branch a governance search reads: its schema, and the key and name it is shown by. */
export type SearchBranch = { schema: string; key: string; name: string; contextId?: string };

/**
 * One page across several branch schemas of one council, in one statement: each branch's rows are
 * filtered in its own schema (its own lists, infringements and evidence), then merged newest first.
 */
export async function searchBranches(q: Pick<Db, 'query'>, branches: readonly SearchBranch[], s: SightingsQuery, timeZone: string) {
  const params: unknown[] = [];
  const parts = branches.map((b) => {
    const w = sightingsWhere(s, timeZone, b.schema, params);
    return `select ${columns(b.schema)}, $${params.push(b.key)}::text as branch from ${tableIn(b.schema)('scans')} s ${w.sql}`;
  });
  const n = params.length;
  const rows = await q.query<ScanRow>(
    `select * from (${parts.join(' union all ')}) u order by captured_at desc, branch, id desc limit $${n + 1} offset $${n + 2}`,
    [...params, s.size, (s.page - 1) * s.size],
  );
  // The count has its own parameters: a value the statement does not use cannot be typed.
  const counted: unknown[] = [];
  const total = (await q.query<{ n: number }>(
    `select coalesce(sum(n), 0)::int n from (${branches.map((b) => `select count(*) n from ${tableIn(b.schema)('scans')} s ${sightingsWhere(s, timeZone, b.schema, counted).sql}`).join(' union all ')}) c`,
    counted,
  )).rows[0]!.n;
  return { scans: rows.rows.map(scanOut), total };
}

/** The filter choices of one branch, or (with `branches`) of several, each officer with their branch. */
async function filterChoices(q: Pick<Db, 'query'>, branches: readonly (SearchBranch | { schema?: undefined; key: string; name: string })[]) {
  const params: unknown[] = [];
  const pe = await q.query<{ value: string; name: string | null }>(
    `select value, max(name) as name from (${branches.map((b) => `select body->>'patrolZone' as value, body->>'patrolZoneName' as name from ${tableIn(b.schema)('lists')}
       where body is not null and coalesce(body->>'patrolZone', '') <> ''`).join(' union all ')}) a group by 1 order by 1`,
  );
  const rp = await q.query<{ value: string }>(
    `select distinct value from (${branches.map((b) => `select body->>'rpa' as value from ${tableIn(b.schema)('lists')} where body is not null and coalesce(body->>'rpa', '') <> ''`).join(' union all ')}) a order by 1`,
  );
  // Officers of each branch, those who have left included, and any number a scan was credited to
  // that is no longer on the roster. By number only: an operational view never shows an officer's
  // name (owner 21/12/2026).
  const officers = await q.query<{ number: string; active: boolean | null; branch: string }>(
    branches.map((b) => {
      const t = tableIn(b.schema);
      return `select o.number, st.active, $${params.push(b.key)}::text as branch from (
         select officer_number as number from ${t('staff')} where officer_number is not null
         union select distinct officer_number from ${t('scans')} where officer_number is not null
       ) o left join ${t('staff')} st on st.officer_number = o.number`;
    }).join(' union all ') + ' order by 1, 3',
    params,
  );
  const several = branches.length > 1 || !!branches[0]?.schema;
  return {
    peAreas: pe.rows.map((x) => ({ value: x.value, ...(x.name ? { name: x.name } : {}) })),
    rpAreas: rp.rows.map((x) => ({ value: x.value })),
    types: [
      ...OFFENCE_TYPES.map((code) => ({ value: code, label: offenceLabel(code), group: 'offence' as const })),
      ...Object.entries(OUTCOME_TYPES).map(([value, label]) => ({ value, label, group: 'outcome' as const })),
    ],
    officers: officers.rows.map((x) => ({ number: x.number, left: x.active !== true, ...(several ? { branch: x.branch } : {}) })),
  };
}

/**
 * WS3 sighting drawer: one scan with its segment (the kerb list), the restriction its timing runs
 * under, the timing, the infringement in force issued from it, and its segment scan set.
 * The set (owner 18/12/2026) is the same plate on the same segment in the same timing; a scan with
 * no timing is grouped with untimed scans of the same plate and segment on the same council day; a
 * scan with no segment is alone. Newest first, at most 50; setTotal says how many there are.
 * Officers by number only (owner 21/12/2026). With `schema`, it reads that branch's tables.
 * Returns null when the scan is not in that branch.
 */
export async function sightingDetail(q: Pick<Db, 'query'>, id: string, timeZone: string, schema?: string) {
  const t = tableIn(schema);
  const s = (await q.query(
    `select s.id, s.plate, s.plate_key, s.outcome, s.captured_at, s.officer_number, s.officer_source, s.claimed_officer, s.list_id, s.observation_id, s.lat, s.lng, s.accuracy_m,
       (s.thumb_key is not null or s.thumb_jpeg is not null) as has_thumb, exists (select 1 from ${t('evidence')} e where e.scan_id = s.id) as has_evidence,
       s.data->'payment' as payment, s.data->'warning' as warning, s.data->'meta'->'restriction' as captured_restriction
     from ${t('scans')} s where s.id = $1`,
    [id],
  )).rows[0];
  if (!s) return null;
  const where = (x: { lat: number | null; lng: number | null; accuracy_m: number | null }) => (x.lat === null ? null : { lat: x.lat, lng: x.lng, accuracyM: x.accuracy_m });
  const inSet = `s.plate_key = $1 and s.list_id is not distinct from $2 and (
      ($3::text is not null and s.observation_id = $3)
      or ($3::text is null and s.observation_id is null and $2::text is not null
          and (s.captured_at at time zone $4)::date = ($5::timestamptz at time zone $4)::date)
      or ($3::text is null and $2::text is null and s.id = $6))`;
  const args = [s.plate_key, s.list_id, s.observation_id, timeZone, s.captured_at, s.id];
  // The latest infringement issued from a scan (a reissue before the one it voided). The detail keeps
  // a voided one, so the drawer can open it, and says it is voided; it is not the scan's result.
  const inForce = (scan: string) => `select number, status, offence_code from ${t('infringements')}
       where scan_id = ${scan} and status in ('issued', 'void_requested', 'voided', 'paid')
       order by (reissued_by is null) desc, issued_at desc nulls last limit 1`;
  const [set, total, list, obs, inf] = await Promise.all([
    // Each scan of the set with its warning and infringement, so the history shows "702 · Warning"
    // or "702 · Infringement" as the Sightings rows do (Codex P2 on #114). A voided notice is not in
    // force: left out here, as the rows leave it out.
    q.query(
      `select s.id, s.outcome, s.captured_at, s.officer_number, s.officer_source, s.claimed_officer, s.lat, s.lng, s.accuracy_m, s.data->'warning' as warning, s.data->'meta'->'restriction'->>'redSign' as red_sign,
         (select jsonb_build_object('offenceCode', i.offence_code, 'status', i.status) from (${inForce('s.id')}) i where i.status <> 'voided') as infringement,
         (s.thumb_key is not null or s.thumb_jpeg is not null) as has_thumb, exists (select 1 from ${t('evidence')} e where e.scan_id = s.id) as has_evidence
       from ${t('scans')} s where ${inSet} order by s.captured_at desc, s.id desc limit 50`,
      args,
    ),
    // The whole set's count and first scan: "On segment" counts from the first, not the 50th (Codex P2 on #114).
    q.query<{ n: number; first: Date }>(`select count(*)::int as n, min(s.captured_at) as first from ${t('scans')} s where ${inSet}`, args),
    s.list_id ? q.query<{ body: Record<string, any> | null }>(`select body from ${t('lists')} where id = $1`, [s.list_id]) : null,
    s.observation_id ? q.query<{ id: string; status: string; started_at: Date; data: Record<string, any> }>(`select id, status, started_at, data from ${t('observations')} where id = $1`, [s.observation_id]) : null,
    q.query<{ number: string; status: string; offence_code: string | null }>(inForce('$1'), [s.id]),
  ]);
  const body = list?.rows[0]?.body ?? null;
  const g = body?.segment as Record<string, unknown> | undefined;
  const segment = body && g
    ? {
        listId: s.list_id as string, displayId: (body.displayId as string | undefined) ?? null, street: g.street, fromStreet: g.fromStreet, toStreet: g.toStreet, side: g.side, suburb: g.suburb,
        ...(g.subFrom ? { subFrom: g.subFrom } : {}), ...(g.subTo ? { subTo: g.subTo } : {}), ...(Array.isArray(g.points) && g.points.length ? { points: g.points } : {}),
      }
    : null;
  const o = obs?.rows[0];
  // The restriction the handset saw at capture (scan.meta.restriction), as the infringement builder
  // uses it; the list as it is now only for older scans without one (Codex P2 on #114).
  const captured = s.captured_restriction && typeof s.captured_restriction === 'object' && typeof s.captured_restriction.code === 'string' ? s.captured_restriction as Record<string, any> : undefined;
  const rule = captured ?? (o ? ((body?.restrictions as Record<string, any>[] | undefined) ?? []).find((x) => x.id === o.data?.restrictionId) : undefined);
  const restriction = rule
    ? { code: rule.code, limitMinutes: rule.limitMinutes, days: rule.days, startTime: rule.startTime, endTime: rule.endTime, allDay: !!rule.allDay, description: rule.description ?? '' }
    : o?.data?.restrictionCode ? { code: o.data.restrictionCode as string, limitMinutes: (o.data.limitMinutes as number | undefined) ?? null } : null;
  const i = inf.rows[0];
  const ms = (d: Date) => d.getTime();
  return {
    // With how the officer was recorded, as the Sightings rows show it (Codex P2 on #114).
    scan: { id: s.id, plate: s.plate, outcome: s.outcome, capturedAt: ms(s.captured_at), officerNumber: s.officer_number, officerSource: s.officer_source ?? null, ...(s.claimed_officer ? { claimedOfficer: s.claimed_officer } : {}), location: where(s), hasThumb: s.has_thumb, hasEvidence: s.has_evidence, payment: s.payment, warning: s.warning, ...(captured?.redSign ? { redSign: captured.redSign as string } : {}) },
    segment,
    restriction,
    timing: o ? { observationId: o.id, startedAt: ms(o.started_at), status: o.status } : null,
    infringement: i ? { number: i.number, status: i.status, offenceCode: i.offence_code } : null,
    set: set.rows.map((x) => ({
      id: x.id, capturedAt: ms(x.captured_at), outcome: x.outcome, officerNumber: x.officer_number, officerSource: x.officer_source ?? null, ...(x.claimed_officer ? { claimedOfficer: x.claimed_officer } : {}),
      location: where(x), hasThumb: x.has_thumb, hasEvidence: x.has_evidence,
      ...(x.red_sign ? { redSign: x.red_sign as string } : {}), warning: x.warning ?? null, infringement: x.infringement ?? null,
    })),
    setTotal: total.rows[0]!.n,
    setFirstAt: ms(total.rows[0]!.first),
  };
}

export interface SightingsHelpers {
  staffAuth: (c: Ctx) => Promise<unknown>;
  timeZone: string;
  now: () => number;
  /**
   * Part A2: the branches of the council the signed-in account may search, or null without a
   * governance grant; and the connection that reads them (the control pool, which can name every
   * branch schema of this database). Absent on a server without accounts (legacy paths, hosted).
   */
  governance?: {
    branches: (accountId: string) => Promise<SearchBranch[] | null>; db: Pick<Db, 'query'>;
    /** WS3: a branch's photo store (each context keeps its photos under its own prefix). */
    photos?: (contextId: string) => PhotoStorage | undefined;
  };
  /** This branch's photo store; absent, photos are only in the database. */
  photos?: PhotoStorage;
  accountOf: (c: Ctx) => string | undefined;
}

const BRANCH = /^(all|[a-z][a-z0-9-]{1,31})$/;

export function registerSightings(r: Router, db: Db, h: SightingsHelpers): void {
  /** With `branch`, the branches to search; without it, null (this branch only, as before). */
  async function scope(c: Ctx): Promise<SearchBranch[] | null> {
    const all = c.url.searchParams.getAll('branch');
    if (!all.length) return null;
    if (all.length > 1 || !BRANCH.test(all[0]!)) throw bad('branch must be all or a branch key.');
    const account = h.accountOf(c);
    const mine = account && h.governance ? await h.governance.branches(account) : null;
    if (!mine) throw new HttpError(403, 'forbidden', 'Searching other branches needs a governance grant.');
    if (all[0] === 'all') return mine;
    const one = mine.filter((b) => b.key === all[0]);
    if (!one.length) throw bad('No such branch in your council.');
    return one;
  }

  r.on('GET', '/api/console/scans', async (c) => {
    await h.staffAuth(c);
    const p = c.url.searchParams;
    const branches = await scope(c);
    if (!branches && p.has('limit') && !p.has('page') && !p.has('size')) {
      const limit = Math.min(500, Number(p.get('limit')) || 100);
      const rows = await db.query<ScanRow>(`select ${columns()} from scans s order by s.captured_at desc, s.id desc limit $1`, [limit]);
      return { scans: rows.rows.map(scanOut) };
    }
    const q = parseSightingsQuery(p, councilDay(h.now(), h.timeZone));
    if (branches) {
      const out = await searchBranches(h.governance!.db, branches, q, h.timeZone);
      return { ...out, page: q.page, size: q.size, branches: branches.map((b) => ({ key: b.key, name: b.name })) };
    }
    const w = sightingsWhere(q, h.timeZone);
    const n = w.params.length;
    const rows = await db.query<ScanRow>(
      `select ${columns()} from scans s ${w.sql} order by s.captured_at desc, s.id desc limit $${n + 1} offset $${n + 2}`,
      [...w.params, q.size, (q.page - 1) * q.size],
    );
    const total = (await db.query<{ n: number }>(`select count(*)::int n from scans s ${w.sql}`, w.params)).rows[0]!.n;
    return { scans: rows.rows.map(scanOut), total, page: q.page, size: q.size };
  });

  /**
   * WS3: the sighting drawer's detail. With `branch` (one branch key, never all), a governance
   * account reads that branch of its own council, as the Sightings search does; the answer then
   * names the branch. Another council's scan, or an id not in the branch, is a 404.
   */
  r.on('GET', '/api/console/scans/:id/detail', async (c) => {
    await h.staffAuth(c);
    const b = await oneBranch(c);
    const out = await sightingDetail(b.q, c.params.id!, h.timeZone, b.schema);
    if (!out) throw new HttpError(404, 'not_found', 'No such sighting.');
    return b.branch ? { ...out, branch: { key: b.branch.key, name: b.branch.name } } : out;
  });

  /**
   * One branch to read, for the drawer and its images: with `branch` (a key, never all), that branch
   * of the account's council, read on the governance connection with that branch's photos; without
   * it, this branch.
   */
  async function oneBranch(c: Ctx): Promise<{ q: Pick<Db, 'query'>; schema?: string; photos?: PhotoStorage; branch?: SearchBranch }> {
    if (c.url.searchParams.get('branch') === 'all') throw bad('branch must be one branch key.');
    const b = (await scope(c))?.[0];
    if (!b) return { q: db, photos: h.photos };
    return { q: h.governance!.db, schema: b.schema, photos: b.contextId ? h.governance!.photos?.(b.contextId) : undefined, branch: b };
  }

  r.on('GET', '/api/console/scans/:id/thumb', async (c) => {
    await h.staffAuth(c);
    const b = await oneBranch(c);
    const row = (await b.q.query<{ thumb_jpeg: Buffer | null; thumb_key: string | null }>(`select thumb_jpeg, thumb_key from ${tableIn(b.schema)('scans')} where id = $1`, [c.params.id])).rows[0];
    const bytes = row?.thumb_key && b.photos ? await b.photos.get(row.thumb_key) : row?.thumb_jpeg;
    if (!bytes) throw new HttpError(404, 'not_found', 'No thumbnail.');
    send(c.res, 200, bytes, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' });
  });

  r.on('GET', '/api/console/evidence/:scanId', async (c) => {
    await h.staffAuth(c);
    const b = await oneBranch(c);
    const row = (await b.q.query<{ bytes: Buffer | null; storage_key: string | null; mime: string; sha256: string }>(`select bytes, storage_key, mime, sha256 from ${tableIn(b.schema)('evidence')} where scan_id = $1`, [c.params.scanId])).rows[0];
    const bytes = row?.storage_key && b.photos ? await b.photos.get(row.storage_key) : row?.bytes;
    if (!row || !bytes) throw new HttpError(404, 'not_found', 'Evidence not uploaded yet.');
    send(c.res, 200, bytes, { 'Content-Type': row.mime, 'X-Content-SHA256': row.sha256, 'Cache-Control': 'private, max-age=3600' });
  });

  r.on('GET', '/api/console/sightings/filters', async (c) => {
    await h.staffAuth(c);
    const branches = await scope(c);
    const account = h.accountOf(c);
    // The console starts a governance account on Every branch (owner 20/12/2026): say it may.
    const mine = branches ?? (account && h.governance ? await h.governance.branches(account) : null);
    const out = branches ? await filterChoices(h.governance!.db, branches) : await filterChoices(db, [{ key: '', name: '' }]);
    return { ...out, ...(mine ? { governance: { branches: mine.map((b) => ({ key: b.key, name: b.name })) } } : {}) };
  });
}
