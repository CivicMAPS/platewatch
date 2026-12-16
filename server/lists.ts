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
import { foreignLists } from '../src/lib/listCouncil';
import { councilName } from '../src/lib/listIndex';
import { tx, type Db, type Tx } from './db';
import { councilDay } from './safety';
import { HttpError, MANAGER_ROLES, num, str, type Ctx, type Router, type StaffRole } from './http';

export type ListMode = 'development' | 'enforcementmaps';
export const listMode = (v: string | undefined): ListMode => (v?.trim() === 'enforcementmaps' ? 'enforcementmaps' : 'development');

const LIST_LOCK = 7_101_512;
const LIST_TYPES = ['allow', 'timed', 'hot', 'permit_zone'];
const PAGE = 200;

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
      [a.id, a.type, a.source, a.owner, a.deleted ? null : JSON.stringify(a.body), a.at, a.deleted, a.by, a.deleted ? null : externalIdOf(a.body)],
    );

  r.on('GET', '/api/lists/mode', async (c) => {
    await deps.needDevice(c);
    return { mode };
  });

  /** A list made, edited or deleted on a handset. An older edit than the server's answers `stale` with the current list. */
  r.on('PUT', '/api/lists/:id', async (c) => {
    await deps.needDevice(c);
    const officer = await deps.deviceOfficer(c);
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
    return { mode, lists: rows.map(wire), cursor: rows.length ? Number(rows.at(-1)!.change_no) : after, more: rows.length === PAGE };
  });

  /* ─────────── Console (CommandMAPS stand-in) ─────────── */

  r.on('GET', '/api/console/lists', async (c) => {
    await deps.staffAuth(c);
    // A summary of each list for the console's search, filters and duplicate check (the app's fields:
    // street, cross streets, suburb, side and part, PEA, RPA, payment numbers, sign codes, permits).
    const { rows } = await db.query<Row & {
      entries: number | null; name: string | null; segment: Record<string, unknown> | null; external_id: string | null; display_id: string | null;
      patrol_zone: string | null; patrol_zone_name: string | null; rpa: string | null; council_code: string | null;
      pay_stay: unknown[]; meters: unknown[]; codes: unknown[]; controls: unknown[]; plates: unknown[]; permit_nos: unknown[];
    }>(
      `select id, type, source, owner_officer, updated_at, deleted_at, updated_by, change_no,
              body->>'name' as name, jsonb_array_length(coalesce(body->'entries', '[]'::jsonb)) as entries,
              body->'segment' as segment, body->>'externalId' as external_id, body->>'displayId' as display_id,
              body->>'patrolZone' as patrol_zone, body->>'patrolZoneName' as patrol_zone_name, body->>'rpa' as rpa, body->>'councilCode' as council_code,
              jsonb_path_query_array(body, '$.payment.payStay[*].zone') as pay_stay, jsonb_path_query_array(body, '$.payment.meters[*].id') as meters,
              jsonb_path_query_array(body, '$.restrictions[*].code') as codes, jsonb_path_query_array(body, '$.untimedControls[*].control') as controls,
              jsonb_path_query_array(body, '$.entries[*].plate') as plates, jsonb_path_query_array(body, '$.entries[*].permitNo') as permit_nos
       from lists where deleted_at is null order by source, type, body->>'name' limit 5000`,
    );
    const strs = (xs: unknown[] | null) => [...new Set((xs ?? []).filter((x): x is string => typeof x === 'string' && x.trim() !== ''))];
    const seg = (s: Record<string, unknown> | null) => {
      if (!s || typeof s !== 'object') return undefined;
      const f = (k: string) => (typeof s[k] === 'string' ? (s[k] as string) : '');
      return { street: f('street'), fromStreet: f('fromStreet'), toStreet: f('toStreet'), side: f('side'), suburb: f('suburb'), subFrom: f('subFrom'), subTo: f('subTo') };
    };
    return {
      mode,
      council: deps.council ?? null,
      lists: rows.map((l) => ({
        id: l.id, type: l.type, source: l.source, ownerOfficer: l.owner_officer, name: l.name, entries: l.entries, updatedAt: l.updated_at.getTime(), updatedBy: l.updated_by,
        ...(l.segment ? { segment: seg(l.segment) } : {}),
        ...(l.external_id ? { externalId: l.external_id } : {}), ...(l.display_id ? { displayId: l.display_id } : {}),
        ...(l.patrol_zone ? { patrolZone: l.patrol_zone } : {}), ...(l.patrol_zone_name ? { patrolZoneName: l.patrol_zone_name } : {}),
        ...(l.rpa ? { rpa: l.rpa } : {}), ...(l.council_code ? { councilCode: l.council_code } : {}),
        payStay: strs(l.pay_stay), meters: strs(l.meters), codes: strs([...(l.codes ?? []), ...(l.controls ?? [])]),
        ...(l.type === 'allow' || l.type === 'hot' ? { plates: strs(l.plates), permitNos: strs(l.permit_nos) } : {}),
      })),
    };
  });

  /** Publish system lists (e.g. from a PlateWatch backup file) to every handset. The console's version wins. */
  r.on('POST', '/api/console/lists/publish', async (c) => {
    const s = await deps.staffAuth(c, MANAGER_ROLES);
    const b = await c.body<{ lists?: unknown[]; from?: string; addOnly?: boolean; checkOnly?: boolean }>();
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
    // The console checks every batch of a file before it publishes the first, so a refusal publishes nothing.
    if (b.checkOnly === true) return { checked: lists.length, council, ...(warning ? { warning } : {}) };
    const published = await change(async (q) => {
      let count = 0;
      for (const l of lists) {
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
    await deps.audit(c, 'lists_published', 'list', lists.map((l) => l.id).join(',').slice(0, 200), { count: published, from, ...(warning ? { otherCouncil: warning.count } : {}) });
    return warning ? { published, warning } : { published };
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
