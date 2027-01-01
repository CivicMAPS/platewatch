/**
 * WS5 (owner, 2026-12-07): lists kept in PostgreSQL, so they are more than a file on one handset.
 *
 * - development (default): every list syncs both ways between all handsets; the last edit wins per
 *   list (its own updatedAt). Hot lists, allow lists and kerbs edited on one handset reach every other.
 * - enforcementmaps (PLATEWATCH_LIST_MODE=enforcementmaps): system lists are published from the
 *   console (CommandMAPS stand-in) and every handset pulls them read-only; an officer's own lists are
 *   kept for that officer only, so they survive a handset swap and can be reused.
 *
 * Every write takes one advisory lock, so change numbers commit in order and a handset's cursor never
 * passes a change still being written (as `txChanges` does for infringements).
 */
import { randomUUID } from 'node:crypto';
import { foreignLists } from '../src/lib/listCouncil';
import {
  dedupeEntries, isEntryListType, listNameKey, mergeNotes, nameDuplicateGroups, repeatedPlates, type Entry,
} from '../src/lib/listDuplicates';
import { councilName } from '../src/lib/listIndex';
import { parsePermitNumber, validPermitDate } from '../src/lib/permit';
import { isValidPlate, normalisePlate, plateKey } from '../src/lib/plate';
import type { SharedHotGroup } from '../src/lib/sharedHotLists';
import { RISK_TAGS, type TimedList } from '../src/lib/types';
import { buildKerbList, directionProblem, kerbKey, otherSuburb, kerbProblems, paymentProblem, readKerbDraft } from '../src/lib/kerbForm';
import { tx, type Db, type Tx } from './db';
import { councilDay } from './safety';
import { HttpError, MANAGER_ROLES, num, str, type Ctx, type Router, type StaffRole } from './http';

export type ListMode = 'development' | 'enforcementmaps';
export const listMode = (v: string | undefined): ListMode => (v?.trim() === 'enforcementmaps' ? 'enforcementmaps' : 'development');

const LIST_LOCK = 7_101_512;
const LIST_TYPES = ['allow', 'timed', 'hot', 'permit_zone'];
const PAGE = 200;
/**
 * Review F5: GET /api/console/lists returns at most this many lists a page, by id; `next` names the
 * page after (`?after=`), so the console fetches every list in stable pages.
 */
const CONSOLE_LIST_PAGE = 5000;

interface Row {
  id: string;
  type: string;
  source: 'system' | 'officer';
  owner_officer: string | null;
  body: Record<string, unknown> | null;
  updated_at: Date;
  deleted_at: Date | null;
  updated_by: string | null;
  change_no: string;
}

/** The fields every list must carry; the rest of the list is kept as sent. */
function validList(v: unknown, id: string): Record<string, unknown> & { id: string; type: string; updatedAt: number } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, 'list', 'A list is required.');
  const l = v as Record<string, unknown>;
  if (l.id !== id) throw new HttpError(400, 'list', 'The list id does not match the address.');
  if (typeof l.type !== 'string' || !LIST_TYPES.includes(l.type)) throw new HttpError(400, 'list', 'Unknown list type.');
  if (typeof l.name !== 'string') throw new HttpError(400, 'list', 'A list name is required.');
  if (num(l.updatedAt) === null) throw new HttpError(400, 'list', 'updatedAt is required.');
  return l as ReturnType<typeof validList>;
}

const originOf = (l: Record<string, unknown>): 'system' | 'officer' =>
  (l.source as { origin?: unknown } | undefined)?.origin === 'system' ? 'system' : 'officer';

const MAX_ENTRIES = 20_000;
const RISK_LEVELS = ['caution', 'high', 'extreme'];
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * Owner 18/12/2026: entries edited in the console. Each must have a plate; the plate and its matching
 * key are normalised here (as on the handset), dates are checked, and fields the console does not edit
 * (address, streets, council) are kept as sent.
 */
function cleanEntries(type: 'allow' | 'hot', raw: unknown, now: number): Entry[] {
  if (!Array.isArray(raw)) throw new HttpError(400, 'entries', 'entries: the list\'s entries are required.');
  if (raw.length > MAX_ENTRIES) throw new HttpError(413, 'entries', `A list holds at most ${MAX_ENTRIES} entries.`);
  const ids = new Set<string>();
  return raw.map((v, i) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, 'entry', `Entry ${i + 1} is not an entry.`);
    const e = v as Record<string, unknown>;
    const plate = normalisePlate(text(e.plate, 40));
    if (!isValidPlate(plate)) throw new HttpError(400, 'entry', `Entry ${i + 1}: a plate of 1 to 10 letters and numbers is required.`, { index: i });
    let id = text(e.id, 128);
    if (!id || ids.has(id)) id = `e-${randomUUID()}`;
    ids.add(id);
    const addedAt = num(e.addedAt) ?? now;
    const opt = (k: string, max = 100) => { const s = text(e[k], max); return s ? { [k]: s } : {}; };
    if (type === 'allow') {
      const validFrom = text(e.validFrom, 10);
      const validTo = text(e.validTo, 10);
      for (const [label, d] of [['valid from', validFrom], ['valid to', validTo]] as const) {
        if (d && !validPermitDate(d)) throw new HttpError(400, 'entry', `Entry ${i + 1} (${plate}): ${label} must be a date (YYYY-MM-DD).`, { index: i });
      }
      if (validFrom && validTo && validFrom > validTo) throw new HttpError(400, 'entry', `Entry ${i + 1} (${plate}): valid from is after valid to.`, { index: i });
      const permitNo = text(e.permitNo, 100);
      const types = parsePermitNumber(permitNo)?.types;
      const { rpa: _r, registrationState: _s, make: _m, colour: _c, bodyType: _b, registrationType: _t, permitTypes: _p, ...rest } = e;
      return {
        ...rest, id, plate, key: plateKey(plate), label: text(e.label, 200), permitNo, validFrom, validTo, addedAt,
        ...opt('rpa', 20), ...opt('registrationState', 3), ...opt('make'), ...opt('colour'), ...opt('bodyType'), ...opt('registrationType'),
        ...(types?.length ? { permitTypes: types } : Array.isArray(e.permitTypes) && e.permitTypes.length ? { permitTypes: e.permitTypes } : {}),
      };
    }
    const riskLevel = RISK_LEVELS.includes(e.riskLevel as string) ? e.riskLevel as string : 'caution';
    const risks = Array.isArray(e.risks) ? [...new Set(e.risks.filter((r): r is string => (RISK_TAGS as readonly string[]).includes(r as string)))] : [];
    const { alertMessage: _a, ownerDescription: _o, model: _md, ...rest } = e;
    return {
      ...rest, id, plate, key: plateKey(plate), risks, riskLevel, addedAt,
      registrationType: text(e.registrationType, 40), make: text(e.make, 100), bodyType: text(e.bodyType, 40), colour: text(e.colour, 100),
      notes: text(e.notes, 2000), ...opt('alertMessage', 300), ...opt('ownerDescription', 500), ...opt('model'),
    };
  });
}

const entriesOf = (body: Record<string, unknown> | null): Entry[] =>
  (Array.isArray(body?.entries) ? (body!.entries as Entry[]) : []);

/** The author recorded on every system list (owner 18/12/2026). */
export const SYSTEM_AUTHOR = 'system';

const wire = (row: Row) => ({
  id: row.id,
  deleted: !!row.deleted_at,
  updatedAt: row.updated_at.getTime(),
  changeNo: Number(row.change_no),
  ...(row.body && !row.deleted_at ? { list: row.body } : {}),
});

export function registerLists(
  r: Router,
  db: Db,
  mode: ListMode,
  deps: {
    needDevice: (c: Ctx) => Promise<string>;
    deviceOfficer: (c: Ctx) => Promise<string>;
    staffAuth: (c: Ctx, roles?: readonly StaffRole[]) => Promise<NonNullable<Ctx['staff']>>;
    audit: (c: Ctx, action: string, entity: string, id: string, data?: unknown) => Promise<unknown>;
    /** The context's council: published lists naming another council are refused. */
    council?: string;
    /** The context's clock and time zone: a delete check names lists scanned since local midnight. */
    now?: () => number;
    timeZone?: string;
    /**
     * Owner 19/12/2026 (console decision 3c): once handsets are in authorised use (handset sign-in
     * on), lists are published from the console only. A list an officer makes stays on that
     * handset, so handset list writes are refused.
     */
    listsLocal?: boolean;
    /** Other councils' hot-list entries, without their private fields (server/sharedHotLists.ts). */
    sharedHot?: () => Promise<SharedHotGroup[]>;
  },
): void {
  const change = <T>(fn: (q: Tx) => Promise<T>) => tx(db, async (q) => {
    await q.query('select pg_advisory_xact_lock($1)', [LIST_LOCK]);
    return fn(q);
  });
  const current = async (q: Tx, id: string) => (await q.query<Row>('select * from lists where id = $1 for update', [id])).rows[0];
  const externalIdOf = (body: unknown): string | null => {
    const v = (body as { externalId?: unknown } | null)?.externalId;
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  };
  /**
   * Owner 18/12/2026: a system list's author is always "system", never the staff member or officer who
   * published, merged, edited or deleted it. Who did it stays in the audit log (console actions). An
   * officer's own list keeps its author.
   */
  const write = (q: Tx, a: { id: string; type: string; source: 'system' | 'officer'; owner: string | null; body: unknown; at: number; deleted: boolean; by: string }) =>
    q.query<Row>(
      `insert into lists (id, type, source, owner_officer, body, updated_at, deleted_at, updated_by, change_no, external_id)
       values ($1,$2,$3,$4,$5,to_timestamp($6 / 1000.0),case when $7 then to_timestamp($6 / 1000.0) end,$8,nextval('list_change_no'),$9)
       on conflict (id) do update set type = excluded.type, source = excluded.source, owner_officer = excluded.owner_officer,
         body = excluded.body, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at, updated_by = excluded.updated_by,
         change_no = excluded.change_no,
         -- A deletion (no body) keeps the extent identity, so add-only publications skip the kerb.
         external_id = coalesce(excluded.external_id, lists.external_id)
       returning *`,
      [a.id, a.type, a.source, a.owner, a.deleted ? null : JSON.stringify(a.body), a.at, a.deleted, a.source === 'system' ? SYSTEM_AUTHOR : a.by, a.deleted ? null : externalIdOf(a.body)],
    );

  /** The console may change a list: any list in development; only system lists in EnforcementMAPS (officers' own stay theirs). */
  const consoleMayEdit = (row: Pick<Row, 'source'>) => mode === 'development' || row.source === 'system';
  /** Lists scanned since local midnight among `ids`: officers may have timings running on them. */
  const scannedToday = async (ids: string[]) => {
    const tz = deps.timeZone ?? 'Australia/Melbourne';
    const day = councilDay((deps.now ?? Date.now)(), tz);
    const r = (await db.query<{ lists: number; last: Date | null }>(
      `select count(distinct list_id)::int as lists, max(captured_at) as last from scans
        where list_id = any($1::text[]) and captured_at >= ($2::date)::timestamp at time zone $3`,
      [ids, day, tz],
    )).rows[0];
    return { scannedToday: r?.lists ?? 0, ...(r?.last ? { lastScanAt: r.last.getTime() } : {}) };
  };
  /** Other live entry lists of `type` whose name matches `name` (`listNameKey`), for the duplicate checks. */
  const sameName = async (q: Db | Tx, type: string, name: string, exceptIds: string[]) => {
    const key = listNameKey(name);
    if (!key) return [];
    const { rows } = await q.query<{ id: string; name: string | null; source: 'system' | 'officer'; entries: number; updated_at: Date }>(
      `select id, body->>'name' as name, source, jsonb_array_length(coalesce(body->'entries', '[]'::jsonb)) as entries, updated_at
         from lists where deleted_at is null and type = $1 and not (id = any($2::text[]))`, [type, exceptIds]);
    return rows.filter((r) => listNameKey(r.name ?? '') === key && consoleMayEdit(r))
      .map((r) => ({ id: r.id, name: r.name ?? '', entries: r.entries, updatedAt: r.updated_at.getTime() }));
  };
  /** Lists merged into one: one entry per plate, the most recently added kept, gaps filled from the others. */
  const mergeRows = (keep: Row, others: Row[]) => {
    const order = [...others].sort((a, b) => a.updated_at.getTime() - b.updated_at.getTime());
    // The kept list's entries first, then the others' new plates; a plate in both keeps the entry added last.
    const result = dedupeEntries([...entriesOf(keep.body), ...order.flatMap((r) => entriesOf(r.body))], 'latest');
    const notes = mergeNotes([keep.body?.notes, ...order.map((r) => r.body?.notes)]);
    return { ...result, notes };
  };

  r.on('GET', '/api/lists/mode', async (c) => {
    await deps.needDevice(c);
    return { mode };
  });

  /** A list made, edited or deleted on a handset. An older edit than the server's answers `stale` with the current list. */
  r.on('PUT', '/api/lists/:id', async (c) => {
    await deps.needDevice(c);
    const officer = await deps.deviceOfficer(c);
    if (deps.listsLocal) throw new HttpError(403, 'lists_local', 'Lists are published from the console. A list made on a handset stays on that handset.');
    const id = str(c.params.id, 128);
    if (!id) throw new HttpError(400, 'list', 'List id required.');
    const b = await c.body<{ list?: unknown; deleted?: { at?: unknown } }>();
    const deleted = !!b.deleted;
    const list = deleted ? null : validList(b.list, id);
    const at = deleted ? num(b.deleted?.at) : list!.updatedAt;
    if (at === null) throw new HttpError(400, 'deleted', 'deleted.at is required.');
    return change(async (q) => {
      const row = await current(q, id);
      if (!row && deleted) return { id, status: 'applied' as const };
      const source = row?.source ?? originOf(list!);
      if (mode === 'enforcementmaps') {
        if (source === 'system' || (list && originOf(list) === 'system')) {
          throw new HttpError(403, 'system_list', 'System lists are published from CommandMAPS, not from a handset.');
        }
        if (row?.owner_officer && row.owner_officer !== officer) throw new HttpError(403, 'not_yours', 'This list belongs to another officer.');
      }
      if (row && row.updated_at.getTime() > at) return { id, status: 'stale' as const, current: wire(row) };
      const owner = row?.owner_officer ?? (source === 'officer' ? officer : null);
      const out = (await write(q, { id, type: list?.type ?? row!.type, source: list ? originOf(list) : source, owner, body: list, at, deleted, by: `officer ${officer}` })).rows[0]!;
      return { id, status: 'applied' as const, changeNo: Number(out.change_no) };
    });
  });

  /** Lists changed since the cursor: every list in development; system lists and the officer's own otherwise. */
  r.on('GET', '/api/lists', async (c) => {
    await deps.needDevice(c);
    const after = Number(c.url.searchParams.get('after') ?? 0);
    if (!Number.isSafeInteger(after) || after < 0) throw new HttpError(400, 'cursor', 'Invalid list cursor.');
    const officer = await deps.deviceOfficer(c);
    const { rows } = mode === 'development'
      ? await db.query<Row>('select * from lists where change_no > $1 order by change_no limit $2', [after, PAGE])
      : await db.query<Row>("select * from lists where change_no > $1 and (source = 'system' or owner_officer = $3) order by change_no limit $2", [after, PAGE, officer]);
    return { mode, listsLocal: deps.listsLocal === true, lists: rows.map(wire), cursor: rows.length ? Number(rows.at(-1)!.change_no) : after, more: rows.length === PAGE };
  });

  /* ─────────── Console (CommandMAPS stand-in) ─────────── */

  r.on('GET', '/api/console/lists', async (c) => {
    await deps.staffAuth(c);
    const after = c.url.searchParams.get('after');
    // A summary of each list for the console's search, filters and duplicate check (the app's fields:
    // street, cross streets, suburb, side and part, PEA, RPA, payment numbers, sign codes, permits).
    const { rows } = await db.query<Row & {
      entries: number | null; name: string | null; segment: Record<string, unknown> | null; external_id: string | null; display_id: string | null;
      road_segment_id: string | null; patrol_zone: string | null; patrol_zone_name: string | null; rpa: string | null; accepted_areas: unknown[] | null; council_code: string | null;
      pay_stay: unknown[]; meters: unknown[]; codes: unknown[]; controls: unknown[]; plates: unknown[]; permit_nos: unknown[];
    }>(
      `select id, type, source, owner_officer, updated_at, deleted_at, updated_by, change_no,
              body->>'name' as name, jsonb_array_length(coalesce(body->'entries', '[]'::jsonb)) as entries,
              body->'segment' as segment, body->>'externalId' as external_id, body->>'displayId' as display_id, body->>'roadSegmentId' as road_segment_id,
              body->>'patrolZone' as patrol_zone, body->>'patrolZoneName' as patrol_zone_name, body->>'rpa' as rpa, body->'acceptedAreas' as accepted_areas, body->>'councilCode' as council_code,
              jsonb_path_query_array(body, '$.payment.payStay[*].zone') as pay_stay, jsonb_path_query_array(body, '$.payment.meters[*].id') as meters,
              jsonb_path_query_array(body, '$.restrictions[*].code') as codes, jsonb_path_query_array(body, '$.untimedControls[*].control') as controls,
              jsonb_path_query_array(body, '$.entries[*].plate') as plates, jsonb_path_query_array(body, '$.entries[*].permitNo') as permit_nos
       from lists where deleted_at is null and ($1::text is null or id > $1) order by id limit ${CONSOLE_LIST_PAGE + 1}`,
      [after],
    );
    // Review F5: keyset pages by id. `next` is there when more lists follow; `total` counts every list.
    const more = rows.length > CONSOLE_LIST_PAGE;
    if (more) rows.length = CONSOLE_LIST_PAGE;
    const total = after === null
      ? Number((await db.query<{ n: string }>('select count(*) n from lists where deleted_at is null')).rows[0]!.n)
      : null;
    // Name duplicates over every list, given with the first page only (the console asks for it first).
    const nameDuplicates = after === null
      ? nameDuplicateGroups((await db.query<{ id: string; type: string; source: 'system' | 'officer'; name: string | null }>(
        "select id, type, source, body->>'name' as name from lists where deleted_at is null")).rows.filter((l) => consoleMayEdit(l)).map((l) => ({ id: l.id, type: l.type, name: l.name })))
      : [];
    const strs = (xs: unknown[] | null) => [...new Set((xs ?? []).filter((x): x is string => typeof x === 'string' && x.trim() !== ''))];
    const seg = (s: Record<string, unknown> | null) => {
      if (!s || typeof s !== 'object') return undefined;
      const f = (k: string) => (typeof s[k] === 'string' ? (s[k] as string) : '');
      // Owner 18/12/2026: whether the kerb has a map position, so the console can find those without one.
      const placed = Array.isArray(s.points) && s.points.length > 0;
      return { street: f('street'), fromStreet: f('fromStreet'), toStreet: f('toStreet'), side: f('side'), suburb: f('suburb'), subFrom: f('subFrom'), subTo: f('subTo'), placed };
    };
    return {
      mode,
      council: deps.council ?? null,
      ...(total !== null ? { total } : {}),
      // `truncated` for a console that does not follow `next` (one cached from before paging).
      truncated: more, ...(more ? { next: rows[rows.length - 1]!.id } : {}),
      // Owner 18/12/2026: permit and hot lists that share a name ("COPP-RPA-9" / "COPP-RPA-09"), to merge.
      nameDuplicates,
      lists: rows.map((l) => ({
        id: l.id, type: l.type, source: l.source, ownerOfficer: l.owner_officer, name: l.name, entries: l.entries, updatedAt: l.updated_at.getTime(), updatedBy: l.updated_by,
        ...(l.segment ? { segment: seg(l.segment) } : {}),
        ...(l.external_id ? { externalId: l.external_id } : {}), ...(l.display_id ? { displayId: l.display_id } : {}), ...(l.road_segment_id ? { roadSegmentId: l.road_segment_id } : {}),
        ...(l.patrol_zone ? { patrolZone: l.patrol_zone } : {}), ...(l.patrol_zone_name ? { patrolZoneName: l.patrol_zone_name } : {}),
        ...(l.rpa ? { rpa: l.rpa } : {}), ...(Array.isArray(l.accepted_areas) && strs(l.accepted_areas).length ? { acceptedAreas: strs(l.accepted_areas) } : {}), ...(l.council_code ? { councilCode: l.council_code } : {}),
        payStay: strs(l.pay_stay), meters: strs(l.meters), codes: strs([...(l.codes ?? []), ...(l.controls ?? [])]),
        ...(l.type === 'allow' || l.type === 'hot' ? { plates: strs(l.plates), permitNos: strs(l.permit_nos) } : {}),
      })),
    };
  });

  /** Owner 18/12/2026: one list with all its entries, to view and edit in the console. */
  r.on('GET', '/api/console/lists/:id', async (c) => {
    const s = await deps.staffAuth(c);
    const id = str(c.params.id, 128);
    const row = (await db.query<Row>('select * from lists where id = $1', [id])).rows[0];
    if (!row || row.deleted_at || !row.body) throw new HttpError(404, 'not_found', 'No such list (it may have been deleted).');
    // Decision 3e: kerb lists are edited in the console's kerb form, as permit and hot lists are.
    const editable = MANAGER_ROLES.includes(s.role) && (isEntryListType(row.type) || row.type === 'timed') && consoleMayEdit(row);
    return {
      id: row.id, type: row.type, source: row.source, ownerOfficer: row.owner_officer, updatedAt: row.updated_at.getTime(), updatedBy: row.updated_by,
      mode, editable, list: row.body,
      ...(isEntryListType(row.type) ? { repeated: repeatedPlates(entriesOf(row.body)) } : {}),
      ...(row.type === 'timed' ? { facts: await kerbFacts(id) } : {}),
    };
  });

  /** Beside the kerb form (design kerb-form-edit): today's scans on the list and the reports it answers. */
  const kerbFacts = async (id: string) => {
    const tz = deps.timeZone ?? 'Australia/Melbourne';
    const day = councilDay((deps.now ?? Date.now)(), tz);
    const scans = (await db.query<{ scans: number; officers: number }>(
      `select count(*)::int as scans, count(distinct officer_number)::int as officers from scans
        where list_id = $1 and captured_at >= ($2::date)::timestamp at time zone $3`, [id, day, tz])).rows[0];
    const reports = (await db.query<{ n: number }>('select count(*)::int as n from restriction_reports where published_list_id = $1', [id])).rows[0];
    return { scansToday: scans?.scans ?? 0, officersToday: scans?.officers ?? 0, reports: reports?.n ?? 0 };
  };

  /** One list's own trail, newest first (decision 3b: a record keeps its own audit trail). */
  r.on('GET', '/api/console/lists/:id/audit', async (c) => {
    await deps.staffAuth(c);
    const id = str(c.params.id, 128);
    const rows = await db.query<{ at: Date; actor: string; role: string; action: string; entity: string; entity_id: string; data: unknown }>(
      "select at, actor, role, action, entity, entity_id, data from audit_log where entity = 'list' and (entity_id = $1 or entity_id like $2) order by id desc limit 200",
      [id, `%${id.replace(/[\\%_]/g, (m) => `\\${m}`)}%`]);
    // A bulk publish names its lists comma-separated (up to 200 characters).
    const mine = rows.rows.filter((a) => a.entity_id === id || a.entity_id.split(',').includes(id));
    return { audit: mine.map((a) => ({ ...a, at: a.at.toISOString() })) };
  });

  /**
   * Owner 18/12/2026: save a permit or hot list edited in the console (name, notes, entries added,
   * changed or deleted). Refused when the list changed since it was opened (`changed`), when a plate is
   * entered twice (`duplicate_entries`: send `dedupe` to keep one entry per plate) or when another list
   * has the same name (`duplicate_name`: merge them instead). Reaches every handset at its next sync.
   */
  r.on('PUT', '/api/console/lists/:id', async (c) => {
    const s = await deps.staffAuth(c, MANAGER_ROLES);
    const id = str(c.params.id, 128);
    const b = await c.body<{ list?: { name?: unknown; notes?: unknown; entries?: unknown }; baseUpdatedAt?: unknown; dedupe?: unknown }>();
    const name = text(b.list?.name, 200);
    if (!name) throw new HttpError(400, 'name', 'A list name is required.');
    const notes = text(b.list?.notes, 4000);
    const base = num(b.baseUpdatedAt);
    if (base === null) throw new HttpError(400, 'base', 'baseUpdatedAt: the version of the list that was edited is required.');
    const now = (deps.now ?? Date.now)();
    const out = await change(async (q) => {
      const row = await current(q, id);
      if (!row || row.deleted_at || !row.body) throw new HttpError(404, 'not_found', 'This list has been deleted.');
      if (!isEntryListType(row.type)) throw new HttpError(400, 'kerb_list', 'Kerb lists have no plate entries to edit here.');
      if (!consoleMayEdit(row)) throw new HttpError(403, 'officer_list', 'This is an officer\'s own list: it can only be changed on their handset.');
      if (row.updated_at.getTime() !== base) {
        throw new HttpError(409, 'changed', `This list was changed${row.updated_by ? ` by ${row.updated_by}` : ''} after you opened it. Reopen it to see the current entries, then make your changes again.`,
          { updatedAt: row.updated_at.getTime(), updatedBy: row.updated_by });
      }
      let entries = cleanEntries(row.type, b.list?.entries, now);
      let merged = 0;
      const repeated = repeatedPlates(entries);
      if (repeated.length) {
        const preview = dedupeEntries(entries, 'latest');
        if (b.dedupe !== true) {
          throw new HttpError(409, 'duplicate_entries',
            `${repeated.length === 1 ? `Plate ${repeated[0]!.plate} is` : `${repeated.length} plates are`} entered more than once. Keep one entry per plate?`,
            { repeated, removed: preview.removed, conflicts: preview.conflicts.slice(0, 50) });
        }
        entries = preview.entries; merged = preview.removed;
      }
      const twins = await sameName(q, row.type, name, [id]);
      if (twins.length) {
        throw new HttpError(409, 'duplicate_name', `"${twins[0]!.name}" already has this name. Merge the two lists instead of keeping both.`, { lists: twins });
      }
      const before = entriesOf(row.body);
      const was = new Map(before.map((e) => [e.id, JSON.stringify(e)]));
      const added = entries.filter((e) => !was.has(e.id)).length;
      const changed = entries.filter((e) => was.has(e.id) && was.get(e.id) !== JSON.stringify(e)).length;
      const kept = new Set(entries.map((e) => e.id));
      const removed = before.filter((e) => !kept.has(e.id)).length;
      const stamp = Math.max(now, row.updated_at.getTime() + 1);
      const body = { ...row.body, name, notes, entries, updatedAt: stamp };
      const w = (await write(q, { id, type: row.type, source: row.source, owner: row.owner_officer, body, at: stamp, deleted: false, by: `${s.name} (${s.id})` })).rows[0]!;
      return { id, updatedAt: stamp, changeNo: Number(w.change_no), entries: entries.length, added, changed, removed, merged, name, renamed: row.body.name !== name };
    });
    await deps.audit(c, 'list_edited', 'list', id, { name: out.name, entries: out.entries, added: out.added, changed: out.changed, removed: out.removed, ...(out.merged ? { duplicatesMerged: out.merged } : {}), ...(out.renamed ? { renamed: true } : {}) });
    const { name: _n, renamed: _r, ...res } = out;
    return res;
  });

  /** This council's hot-list entries by plate, with the list each is on. */
  const ownHot = async (q: Db | Tx) => {
    const { rows } = await q.query<Row>("select * from lists where type = 'hot' and deleted_at is null and body is not null order by id");
    const by = new Map<string, { id: string; name: string }>();
    for (const row of rows) if (consoleMayEdit(row)) for (const e of entriesOf(row.body)) {
      const key = plateKey(text(e.plate, 40));
      if (key && !by.has(key)) by.set(key, { id: row.id, name: text(row.body?.name, 200) || row.id });
    }
    return by;
  };

  /** Other councils' hot lists, to read. `ours` names this council's list that already has the plate. */
  r.on('GET', '/api/console/hot-lists/shared', async (c) => {
    await deps.staffAuth(c);
    const [groups, own] = await Promise.all([deps.sharedHot?.() ?? [], ownHot(db)]);
    return { groups: groups.map((g) => ({ council: g.council, entries: g.entries.map((e) => ({ ...e, ...(own.has(e.key) ? { ours: own.get(e.key) } : {}) })) })) };
  });

  /**
   * Authorship (owner 26/12/2026): only the council that wrote an entry edits or deletes it. An edit by
   * another council makes that council's own version, in its own hot list: it is the author of that
   * version and can edit or delete only that. The original is never touched, and still alerts.
   */
  r.on('POST', '/api/console/hot-lists/branch', async (c) => {
    const s = await deps.staffAuth(c, MANAGER_ROLES);
    const b = await c.body<{ from?: unknown; listId?: unknown; entry?: Record<string, unknown> }>();
    const from = str(b.from, 128);
    const group = (await deps.sharedHot?.() ?? []).find((g) => g.entries.some((e) => e.id === from));
    const original = group?.entries.find((e) => e.id === from);
    if (!group || !original) throw new HttpError(404, 'not_found', 'The other council has changed or deleted this entry. Reload the page.');
    const listId = str(b.listId, 128);
    const now = (deps.now ?? Date.now)();
    const edits = b.entry && typeof b.entry === 'object' && !Array.isArray(b.entry) ? b.entry : {};
    const pick = Object.fromEntries(['riskLevel', 'risks', 'alertMessage', 'make', 'bodyType', 'colour', 'registrationType', 'notes'].filter((k) => k in edits).map((k) => [k, edits[k]]));
    // The plate is the original's: another plate is another vehicle.
    const entry = { ...cleanEntries('hot', [{ ...original, ...pick, id: '', addedAt: now }], now)[0]!, branchOf: group.council };
    return change(async (q) => {
      const held = (await ownHot(q)).get(original.key);
      if (held) throw new HttpError(409, 'already_ours', `${original.plate} is already on your list "${held.name}". Edit that entry instead.`, { list: held });
      let row: Row | undefined;
      if (listId) {
        row = await current(q, listId);
        if (!row || row.deleted_at || !row.body || row.type !== 'hot') throw new HttpError(404, 'not_found', 'This list has been deleted.');
        if (!consoleMayEdit(row)) throw new HttpError(403, 'officer_list', 'This is an officer\'s own list: it can only be changed on their handset.');
      } else {
        const same = (await sameName(q, 'hot', 'Hot list', []))[0];
        if (same) row = await current(q, same.id);
      }
      const entries = [entry, ...entriesOf(row?.body ?? null)];
      if (entries.length > MAX_ENTRIES) throw new HttpError(413, 'entries', `A list holds at most ${MAX_ENTRIES} entries.`);
      const at = row ? Math.max(now, row.updated_at.getTime() + 1) : now;
      const id = row?.id ?? `hot-${randomUUID()}`;
      const body: Record<string, unknown> = { ...(row?.body ?? { id, type: 'hot', name: 'Hot list', notes: '', createdAt: now, source: { origin: 'system' } }), entries, updatedAt: at };
      await write(q, { id, type: 'hot', source: row?.source ?? 'system', owner: row?.owner_officer ?? null, body, at, deleted: false, by: `${s.name} (${s.id})` });
      await auditIn(q, s, 'hot_entry_branched', 'list', id, { plate: original.plate, from: group.council });
      return { id, name: String(body.name), entryId: entry.id };
    });
  });

  /**
   * Owner 18/12/2026: merge permit or hot lists of one type into the one kept (`keepId`): one entry per
   * plate, the most recently added kept and its blanks filled from the others; the other lists are
   * deleted from every handset. `checkOnly` returns what the merge would do. The audit log keeps the
   * merged lists in full, so a merge can be undone by publishing them again.
   */
  r.on('POST', '/api/console/lists/merge', async (c) => {
    const s = await deps.staffAuth(c, MANAGER_ROLES);
    const b = await c.body<{ keepId?: unknown; ids?: unknown[]; checkOnly?: unknown }>();
    const keepId = str(b.keepId, 128);
    if (!Array.isArray(b.ids)) throw new HttpError(400, 'ids', 'ids: the lists to merge.');
    const ids = [...new Set([keepId, ...b.ids.map((x) => str(x, 128))].filter(Boolean))];
    if (!keepId || ids.length < 2) throw new HttpError(400, 'ids', 'Choose the list to keep and at least one other list.');
    if (ids.length > 50) throw new HttpError(413, 'ids', 'Merge at most 50 lists at a time.');
    const checkOnly = b.checkOnly === true;
    const run = async (q: Tx) => {
      const rows = (await q.query<Row>('select * from lists where id = any($1::text[]) order by id for update', [ids])).rows;
      const live = rows.filter((r) => !r.deleted_at && r.body);
      const missing = ids.filter((id) => !live.some((r) => r.id === id));
      if (missing.length) throw new HttpError(404, 'not_found', `${missing.length === 1 ? 'A list' : `${missing.length} lists`} to merge no longer exist${missing.length === 1 ? 's' : ''}. Reload the page.`, { missing });
      const keep = live.find((r) => r.id === keepId)!;
      if (!isEntryListType(keep.type)) throw new HttpError(400, 'kerb_list', 'Only permit lists and hot lists can be merged.');
      if (live.some((r) => r.type !== keep.type)) throw new HttpError(400, 'type', 'Only lists of the same type can be merged.');
      if (live.some((r) => !consoleMayEdit(r))) throw new HttpError(403, 'officer_list', 'An officer\'s own list cannot be merged from the console.');
      const others = live.filter((r) => r.id !== keepId);
      const m = mergeRows(keep, others);
      const summary = (r: Row) => ({ id: r.id, name: String(r.body?.name ?? ''), entries: entriesOf(r.body).length, updatedAt: r.updated_at.getTime() });
      const preview = {
        keep: summary(keep), merging: others.map(summary), entries: m.entries.length, duplicatesRemoved: m.removed,
        repeated: m.repeated.slice(0, 200), conflicts: m.conflicts.slice(0, 100),
      };
      if (checkOnly) return { preview, others };
      const by = `${s.name} (${s.id})`;
      const now = (deps.now ?? Date.now)();
      const stamp = Math.max(now, ...live.map((r) => r.updated_at.getTime() + 1));
      await write(q, { id: keep.id, type: keep.type, source: keep.source, owner: keep.owner_officer, body: { ...keep.body, notes: m.notes, entries: m.entries, updatedAt: stamp }, at: stamp, deleted: false, by });
      for (const o of others) await write(q, { id: o.id, type: o.type, source: o.source, owner: o.owner_officer, body: null, at: stamp, deleted: true, by });
      return { preview, others };
    };
    if (checkOnly) {
      const { preview, others } = await tx(db, run);
      return { ...preview, ...(await scannedToday(others.map((o) => o.id))) };
    }
    const { preview, others } = await change(run);
    await deps.audit(c, 'lists_merged', 'list', keepId, {
      keep: preview.keep, merged: preview.merging, entries: preview.entries, duplicatesRemoved: preview.duplicatesRemoved, conflicts: preview.conflicts.length,
      // In full, so a merge can be undone: publish these lists again.
      removedLists: others.map((o) => ({ ...o.body, id: o.id })),
    });
    return { keepId, merged: others.length, entries: preview.entries, duplicatesRemoved: preview.duplicatesRemoved, conflicts: preview.conflicts.length };
  });

  /** Publish system lists (e.g. from a PlateWatch backup file) to every handset. The console's version wins. */
  r.on('POST', '/api/console/lists/publish', async (c) => {
    const s = await deps.staffAuth(c, MANAGER_ROLES);
    const b = await c.body<{ lists?: unknown[]; from?: string; addOnly?: boolean; checkOnly?: boolean; mergeDuplicates?: boolean }>();
    if (!Array.isArray(b.lists) || !b.lists.length) throw new HttpError(400, 'lists', 'No lists to publish.');
    if (b.lists.length > 2000) throw new HttpError(413, 'lists', 'Publish at most 2000 lists at a time.');
    const from = str(b.from, 200).trim() || 'CommandMAPS console';
    const at = Date.now();
    const lists = b.lists.map((l) => validList(l, (l as { id?: unknown })?.id as string));
    // Each context is one council branch: in EnforcementMAPS mode a list naming another council never
    // reaches its handsets. Development mode (one shared field-test context) publishes it with a warning.
    const foreign = deps.council ? foreignLists(lists, deps.council) : [];
    const council = deps.council ?? null;
    if (foreign.length && mode === 'enforcementmaps') {
      const first = foreign[0]!;
      throw new HttpError(422, 'council',
        `${foreign.length} of these lists belong to another council (e.g. "${first.name || first.id}": ${first.councils.join(', ')}). `
        + `This console publishes to ${councilName(council!)} (${council}). Nothing was published.`,
        { council, count: foreign.length, lists: foreign.slice(0, 20) });
    }
    const warning = foreign.length
      ? { council, count: foreign.length, lists: foreign.slice(0, 20), message: `${foreign.length} list${foreign.length === 1 ? '' : 's'} belong to another council. Development mode publishes them to every handset; EnforcementMAPS mode refuses them.` }
      : undefined;
    // Owner 18/12/2026: a permit or hot list whose name matches a list already held (or another list in
    // this file) is a duplicate ("COPP-RPA-9" / "COPP-RPA-09"). It is never published as a second list:
    // refused (`duplicate_names`) unless `mergeDuplicates`, which merges each group into one list.
    // Codex review of #108: an add-only publish skips every list it already holds (by ID, deleted or not, or
    // by external ID), so those keep their stored names. The duplicate check judges the lists it will write.
    const addOnlySkips = async (q: Db | Tx, l: (typeof lists)[number]) => {
      if (b.addOnly !== true) return false;
      if ((await q.query('select 1 from lists where id = $1', [l.id])).rowCount) return true;
      const extent = externalIdOf(l);
      return !!extent && !!(await q.query('select 1 from lists where external_id = $1 limit 1', [extent])).rowCount;
    };
    const findDuplicates = async (q: Db | Tx) => {
      const groups = new Map<string, { type: string; key: string; incoming: typeof lists; held: { id: string; name: string; entries: number; updatedAt: number }[] }>();
      const written = [];
      for (const l of lists) if (!(await addOnlySkips(q, l))) written.push(l);
      for (const l of written) {
        if (!isEntryListType(l.type)) continue;
        const key = listNameKey(l.name as string);
        if (!key) continue;
        const k = `${l.type}\u0000${key}`;
        const g = groups.get(k) ?? { type: l.type, key, incoming: [], held: [] };
        g.incoming.push(l);
        groups.set(k, g);
      }
      // A held list this file replaces is represented by the file's version, under its new name: its
      // old name must not put it in another group (a file that swaps two names is no duplicate).
      const replaced = written.map((l) => l.id);
      for (const g of groups.values()) g.held = await sameName(q, g.type, g.incoming[0]!.name as string, replaced);
      // A list that replaces itself (same ID) is no duplicate.
      return [...groups.values()].filter((g) => new Set([...g.incoming.map((l) => l.id), ...g.held.map((h) => h.id)]).size > 1);
    };
    const describe = (gs: Awaited<ReturnType<typeof findDuplicates>>) => ({
      count: gs.length,
      groups: gs.slice(0, 50).map((g) => ({
        type: g.type,
        incoming: g.incoming.map((l) => ({ id: l.id, name: l.name, entries: Array.isArray(l.entries) ? l.entries.length : 0 })),
        held: g.held,
      })),
    });
    // The console checks every batch of a file before it publishes the first, so a refusal publishes nothing.
    if (b.checkOnly === true) {
      const dups = await findDuplicates(db);
      return { checked: lists.length, council, ...(warning ? { warning } : {}), ...(dups.length ? { duplicates: describe(dups) } : {}) };
    }
    let mergedLists = 0;
    const published = await change(async (q) => {
      let count = 0;
      const dups = await findDuplicates(q);
      if (dups.length && b.mergeDuplicates !== true) {
        throw new HttpError(409, 'duplicate_names', `${dups.length} list${dups.length === 1 ? ' has' : 's have'} the same name as another list (e.g. "${dups[0]!.incoming[0]!.name}"). Merge them, or nothing is published.`, describe(dups));
      }
      const inGroup = new Set(dups.flatMap((g) => g.incoming.map((l) => l.id)));
      for (const g of dups) {
        // Keep a held list (an incoming list with the same ID first, else the one with most entries), so
        // handsets keep the ID they know; the file's entries win where the same plate disagrees.
        const heldRows = (await q.query<Row>('select * from lists where id = any($1::text[]) and deleted_at is null for update',
          [[...new Set([...g.held.map((h) => h.id), ...g.incoming.map((l) => l.id)])]])).rows;
        const incomingIds = new Set(g.incoming.map((l) => l.id));
        const target = heldRows.find((r) => incomingIds.has(r.id))
          ?? [...heldRows].sort((x, y) => entriesOf(y.body).length - entriesOf(x.body).length || y.updated_at.getTime() - x.updated_at.getTime())[0];
        const targetId = target?.id ?? g.incoming[0]!.id;
        const base = g.incoming.find((l) => l.id === targetId) ?? target?.body ?? g.incoming[0]!;
        const heldOnly = heldRows.filter((r) => !incomingIds.has(r.id)).sort((x, y) => x.updated_at.getTime() - y.updated_at.getTime());
        const m = dedupeEntries([...heldOnly.flatMap((r) => entriesOf(r.body)), ...g.incoming.flatMap((l) => (Array.isArray(l.entries) ? l.entries as Entry[] : []))], 'last');
        const stamp = Math.max(at, ...heldRows.map((r) => r.updated_at.getTime() + 1));
        const body = {
          ...base, id: targetId, type: g.type, name: (base as { name?: unknown }).name, entries: m.entries,
          notes: mergeNotes([(base as { notes?: unknown }).notes, ...heldOnly.map((r) => r.body?.notes), ...g.incoming.map((l) => l.notes)]),
          updatedAt: stamp, source: { origin: 'system', importedFrom: from, importedAt: at },
        };
        await write(q, { id: targetId, type: g.type, source: 'system', owner: null, body, at: stamp, deleted: false, by: `${s.name} (${s.id})` });
        for (const r of heldRows) {
          if (r.id === targetId) continue;
          await write(q, { id: r.id, type: r.type, source: r.source, owner: r.owner_officer, body: null, at: stamp, deleted: true, by: `${s.name} (${s.id})` });
          mergedLists++;
        }
        mergedLists += g.incoming.filter((l) => l.id !== targetId && !heldRows.some((r) => r.id === l.id)).length;
        count++;
      }
      for (const l of lists) {
        if (inGroup.has(l.id)) continue;
        // After the version it replaces, even one stamped by a handset whose clock runs ahead.
        const row = await current(q, l.id);
        // A council inventory retry must preserve verified lists and intentional deletions, also a
        // deleted kerb that had another list ID (external_id outlives the deleted body).
        const extent = externalIdOf(l);
        if (b.addOnly === true && (row || (extent && (await q.query(
          'select 1 from lists where external_id = $1 limit 1', [extent],
        )).rowCount))) continue;
        const stamp = Math.max(at, (row?.updated_at.getTime() ?? 0) + 1);
        const body = { ...l, updatedAt: stamp, source: { origin: 'system', importedFrom: from, importedAt: at } };
        await write(q, { id: l.id, type: l.type, source: 'system', owner: null, body, at: stamp, deleted: false, by: `${s.name} (${s.id})` });
        count++;
      }
      return count;
    });
    await deps.audit(c, 'lists_published', 'list', lists.map((l) => l.id).join(',').slice(0, 200), { count: published, from, ...(warning ? { otherCouncil: warning.count } : {}), ...(mergedLists ? { mergedDuplicates: mergedLists } : {}) });
    return { published, ...(mergedLists ? { mergedDuplicates: mergedLists } : {}), ...(warning ? { warning } : {}) };
  });

  /**
   * Decisions 3e and 3f (owner 19/12/2026): one kerb list from the console's kerb form, published as a
   * system list to every handset. The server builds the list from the form again (`kerbForm.ts`) and
   * applies the publish checks: the same kerb (street, cross streets in either order, side, in one suburb) is never
   * published twice, and a segment runs east to west or south to north, so From is its east or
   * south end where both end points are known. Each write and its trail entries are one transaction.
   */
  const kerbChecks = async (q: Tx, list: TimedList, exceptId: string) => {
    const dir = directionProblem(list.segment.points);
    if (dir) throw new HttpError(422, 'direction', dir);
    // The payment as saved: an edit keeps existing meters' links, which the draft alone does not show.
    const pay = paymentProblem(list.payment);
    if (pay) throw new HttpError(422, 'kerb', pay, { problems: { payment: pay } });
    const key = kerbKey(list.segment);
    const { rows } = await q.query<{ id: string; name: string | null; source: 'system' | 'officer'; segment: TimedList['segment'] | null }>(
      "select id, body->>'name' as name, source, body->'segment' as segment from lists where deleted_at is null and type = 'timed' and id <> $1", [exceptId]);
    const twins = rows.filter((r) => r.segment && consoleMayEdit(r) && kerbKey(r.segment) === key && !otherSuburb(r.segment, list.segment));
    if (twins.length) {
      throw new HttpError(409, 'duplicate_name', `"${twins[0]!.name ?? twins[0]!.id}" is already published for this kerb. Open it and edit it instead.`,
        { lists: twins.map((t) => ({ id: t.id, name: t.name ?? '' })) });
    }
    if (list.allowListIds.length) {
      const held = (await q.query<{ id: string }>("select id from lists where id = any($1::text[]) and type = 'allow' and deleted_at is null", [list.allowListIds])).rows;
      if (held.length !== list.allowListIds.length) throw new HttpError(422, 'allow_lists', 'A linked permit list no longer exists. Reload the page.');
    }
  };
  const kerbDraftOf = (v: unknown) => {
    const d = readKerbDraft(v);
    const problems = kerbProblems(d);
    const first = Object.values(problems)[0];
    if (first) throw new HttpError(422, 'kerb', first, { problems });
    return d;
  };
  const auditIn = (q: Tx, s: { name: string; id: string; role: string }, action: string, entity: string, id: string, data: unknown) =>
    q.query('insert into audit_log (actor, role, action, entity, entity_id, data) values ($1,$2,$3,$4,$5,$6)', [`${s.name} (${s.id})`, s.role, action, entity, id, JSON.stringify(data)]);

  /** The open report a published kerb list answers, locked until the change is saved. */
  const openReport = async (q: Tx, reportId: string) => {
    const row = (await q.query<{ status: string; lat: number | null; lng: number | null; accuracy_m: number | null }>(
      'select status, lat, lng, accuracy_m from restriction_reports where id = $1 for update', [reportId])).rows[0];
    if (!row) throw new HttpError(404, 'not_found', 'No such report.');
    if (row.status !== 'open') throw new HttpError(409, 'not_open', 'This report has already been settled.');
    return row;
  };
  const reportAnswered = async (q: Tx, s: { name: string; id: string; role: string }, reportId: string, listId: string) => {
    await q.query(`update restriction_reports set status = 'published', resolved_at = now(), resolved_by = $2, published_list_id = $3, close_reason = null, close_note = null where id = $1`,
      [reportId, `${s.name} (${s.id})`, listId]);
    await auditIn(q, s, 'report_published', 'restriction_report', reportId, { listId });
  };
  const reportIdOf = (v: unknown) => (v === undefined || v === null || v === '' ? null : str(v, 64));

  /** A new kerb list; with `reportId`, the open report it answers is marked published (decision 3f). */
  r.on('POST', '/api/console/lists/kerb', async (c) => {
    const s = await deps.staffAuth(c, MANAGER_ROLES);
    const b = await c.body<{ kerb?: unknown; reportId?: unknown }>();
    const d = kerbDraftOf(b.kerb);
    const reportId = reportIdOf(b.reportId);
    const now = (deps.now ?? Date.now)();
    return change(async (q) => {
      const report = reportId ? await openReport(q, reportId) : undefined;
      const id = `kerb-${randomUUID()}`;
      const location = report && report.lat !== null && report.lng !== null ? { lat: report.lat, lng: report.lng, accuracyM: report.accuracy_m } : null;
      const list = buildKerbList(d, { id, now, from: 'CommandMAPS console', ...(s.officerNumber ? { officer: s.officerNumber } : {}), ...(report ? { report: { location } } : {}) });
      await kerbChecks(q, list, id);
      await write(q, { id, type: 'timed', source: 'system', owner: null, body: list, at: now, deleted: false, by: `${s.name} (${s.id})` });
      const startsAtReport = !!location && d.startAtReport;
      await auditIn(q, s, 'list_published', 'list', id, { name: list.name, ...(reportId ? { reportId } : {}), ...(startsAtReport ? { position: 'report' } : {}) });
      if (reportId) await reportAnswered(q, s, reportId, id);
      return { id, name: list.name, updatedAt: now, ...(reportId ? { reportId } : {}), ...(startsAtReport ? { position: 'report' } : {}) };
    });
  });

  /**
   * A published kerb list edited in the form; refused when it changed since it was opened (`changed`).
   * With `reportId`, the reported sign was added to it and the report is marked published with it.
   */
  r.on('PUT', '/api/console/lists/:id/kerb', async (c) => {
    const s = await deps.staffAuth(c, MANAGER_ROLES);
    const id = str(c.params.id, 128);
    const b = await c.body<{ kerb?: unknown; baseUpdatedAt?: unknown; reportId?: unknown }>();
    const d = kerbDraftOf(b.kerb);
    const reportId = reportIdOf(b.reportId);
    const base = num(b.baseUpdatedAt);
    if (base === null) throw new HttpError(400, 'base', 'baseUpdatedAt: the version of the list that was edited is required.');
    const now = (deps.now ?? Date.now)();
    return change(async (q) => {
      if (reportId) await openReport(q, reportId);
      const row = await current(q, id);
      if (!row || row.deleted_at || !row.body) throw new HttpError(404, 'not_found', 'This list has been deleted.');
      if (row.type !== 'timed') throw new HttpError(400, 'type', 'Only kerb lists are edited in the kerb form.');
      if (!consoleMayEdit(row)) throw new HttpError(403, 'officer_list', 'This is an officer\'s own list: it can only be changed on their handset.');
      if (row.updated_at.getTime() !== base) {
        throw new HttpError(409, 'changed', `This list was changed${row.updated_by ? ` by ${row.updated_by}` : ''} after you opened it. Reopen it to see the current version, then make your changes again.`,
          { updatedAt: row.updated_at.getTime(), updatedBy: row.updated_by });
      }
      const stamp = Math.max(now, row.updated_at.getTime() + 1);
      const was = row.body as unknown as TimedList;
      const list = buildKerbList(d, { id, now: stamp, base: was, from: 'CommandMAPS console', ...(s.officerNumber ? { officer: s.officerNumber } : {}) });
      await kerbChecks(q, list, id);
      await write(q, { id, type: 'timed', source: row.source, owner: row.owner_officer, body: list, at: stamp, deleted: false, by: `${s.name} (${s.id})` });
      await auditIn(q, s, 'list_edited', 'list', id, { name: list.name, ...(was.name !== list.name ? { renamed: true } : {}), restrictions: list.restrictions.length, ...(reportId ? { reportId } : {}) });
      if (reportId) await reportAnswered(q, s, reportId, id);
      return { id, name: list.name, updatedAt: stamp, ...(reportId ? { reportId } : {}) };
    });
  });

  /**
   * Delete many lists at once (console clean-up: duplicates, stale releases). `checkOnly` reports which
   * IDs are held without deleting, so the console can show what a removal would do first.
   */
  r.on('POST', '/api/console/lists/delete', async (c) => {
    const s = await deps.staffAuth(c, MANAGER_ROLES);
    const b = await c.body<{ ids?: unknown[]; checkOnly?: boolean; reason?: string }>();
    if (!Array.isArray(b.ids) || !b.ids.length) throw new HttpError(400, 'invalid', 'ids: the lists to delete.');
    if (b.ids.length > 2000) throw new HttpError(413, 'too_large', 'At most 2000 lists at once.');
    const ids = [...new Set(b.ids.map((x) => str(x, 128)))];
    const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, 200) : '';
    const { rows } = await db.query<{ id: string; name: string | null; deleted_at: Date | null }>(`select id, body->>'name' as name, deleted_at from lists where id = any($1::text[])`, [ids]);
    const held = rows.filter((r) => !r.deleted_at);
    const missing = ids.filter((id) => !held.some((r) => r.id === id));
    if (b.checkOnly === true) {
      // Timings run until local midnight (owner 11/12/2026), so a list scanned today may have timings
      // open on a handset: deleting it ends them (16/12/2026: three lists deleted mid-patrol).
      const day = councilDay((deps.now ?? Date.now)(), deps.timeZone ?? 'Australia/Melbourne');
      const active = (await db.query<{ lists: number; scans: number; last: Date | null }>(
        `select count(distinct list_id)::int as lists, count(*)::int as scans, max(captured_at) as last from scans
          where list_id = any($1::text[]) and captured_at >= ($2::date)::timestamp at time zone $3`,
        [held.map((r) => r.id), day, deps.timeZone ?? 'Australia/Melbourne'],
      )).rows[0];
      return {
        found: held.length, missing: missing.length, lists: held.slice(0, 50).map((r) => ({ id: r.id, name: r.name })),
        scannedToday: active?.lists ?? 0, ...(active?.last ? { lastScanAt: active.last.getTime() } : {}),
      };
    }
    const by = `${s.name} (${s.id})`;
    const deleted = await change(async (q) => {
      let n = 0;
      for (const { id } of held) {
        const row = await current(q, id);
        if (!row || row.deleted_at) continue;
        await write(q, { id, type: row.type, source: row.source, owner: row.owner_officer, body: null, at: Math.max(Date.now(), row.updated_at.getTime() + 1), deleted: true, by });
        n++;
      }
      return n;
    });
    if (deleted) await deps.audit(c, 'lists_deleted', 'list', held.map((r) => r.id).join(',').slice(0, 200), { count: deleted, missing: missing.length, ...(reason ? { reason } : {}) });
    return { deleted, missing: missing.length };
  });

  r.on('POST', '/api/console/lists/:id/delete', async (c) => {
    const s = await deps.staffAuth(c, MANAGER_ROLES);
    const id = str(c.params.id, 128);
    const done = await change(async (q) => {
      const row = await current(q, id);
      if (!row || row.deleted_at) return false;
      await write(q, { id, type: row.type, source: row.source, owner: row.owner_officer, body: null, at: Math.max(Date.now(), row.updated_at.getTime() + 1), deleted: true, by: `${s.name} (${s.id})` });
      return true;
    });
    if (!done) throw new HttpError(404, 'not_found', 'No such list.');
    await deps.audit(c, 'list_deleted', 'list', id);
    return { id, deleted: true };
  });
}
