import { isNoList, refuseReservedList } from './noList';
import type { PatrolReviewEntry } from './patrolReview';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { capturedTimingLocation } from './engine';
import { localDateString, timingWindowEnd } from './time';
import { sharedFrom, withDisagreement, withMakeOrigin, withOrigins, withOfficerMake, withOfficerState, withReadMake, withSettledMake, type MakeSource } from './vehicleRead';
import { registrationTypeCode, vehicleTypeCode } from './vehicle';
import type { RestrictionReport } from './restrictionReport';
import {
  DEFAULT_SETTINGS,
  type AllowList,
  type PlateWarning,
  type DismissedCapture,
  type HotList,
  type HotListEvent,
  type Observation,
  type PlateFlag,
  type PlateList,
  type ScanRecord,
  type Settings,
  type TimedList,
} from './types';

const DB_NAME = 'platewatch';
const DB_VERSION = 8;
export const RESTRICTION_REPORT_PREFIX = 'restrictionReport:';
/** WS5: the backend's list pull cursor, one per server and officer (`backendListCursor:<server>:<officer>`). */
export const LIST_CURSOR_PREFIX = 'backendListCursor:';
/** WS3 4.3 / WS5: the backend's tag cursors, one each per server (`<name>:<server>`): removals by time and by receipt, and tag changes. */
/**
 * Tag cursors by server. The tag feed leaves PX2 tags out for handsets that do not ask for them, so
 * this build reads it afresh under backendTagChangeCursorPx2 (not the older backendTagChangeCursor):
 * PX2 tags skipped before the update arrive.
 */
export const TAG_CURSOR_NAMES = ['backendTagCursor', 'backendTagReceiptCursor', 'backendTagChangeCursor', 'backendTagChangeCursorPx2', 'backendTagChangeCursorVisitor'] as const;

/** What the backend sync sends (DB v7). The payload is read at send time, so one row per record. */
export type OutboxKind = 'scan' | 'observation' | 'hotEvent' | 'infringement' | 'voidRequest' | 'evidence' | 'infringementPhoto' | 'service' | 'restrictionReport' | 'flag' | 'list' | 'amendment';
export interface OutboxItem {
  /** `${kind}:${id}` — a newer change to the same record replaces the row. */
  key: string;
  kind: OutboxKind;
  id: string;
  queuedAt: number;
  attempts: number;
  lastError?: string;
  rejected?: boolean;
  /** Refused because the server's state makes it moot (a service for a voided notice): listed, not an error (review R10). */
  superseded?: boolean;
  /**
   * The server this change was queued for (review R03): the backend connected when the record was
   * first queued, '' when none was. Only that server is sent it; a row queued with none goes to the
   * next server the handset syncs with. A newer change to the same record keeps the first binding.
   * Absent on rows queued before 1.6.7 (bound when the backend starts: see bindLegacyOutbox).
   */
  dest?: string;
  /** A notice job's own server (dest OUTBOX_OWN), where known: it waits for that server only. */
  owner?: string;
}

/** A row to queue; a notice job may name its own server (`owner`). */
export type QueueItem = { kind: OutboxKind; id: string; owner?: string };

interface PlateWatchDB extends DBSchema {
  lists: { key: string; value: PlateList; indexes: { 'by-type': string } };
  scans: {
    key: string;
    value: ScanRecord;
    indexes: { 'by-list': string; 'by-observation': string; 'by-created': number };
  };
  observations: {
    key: string;
    value: Observation;
    indexes: { 'by-list': string; 'by-list-status': [string, string] };
  };
  kv: { key: string; value: unknown };
  /** Version 2: patrol captures dismissed at review (one global list). */
  dismissed: { key: string; value: DismissedCapture; indexes: { 'by-created': number } };
  /** Version 3: plate record tags (known disability / emergency vehicles), keyed by plate key. */
  flags: { key: string; value: PlateFlag };
  /** Version 4: hot-list entry log events (acknowledgements, look-alike decisions), WF-S29. */
  hotEvents: { key: string; value: HotListEvent; indexes: { 'by-entry': string; 'by-at': number } };
  /** Version 7: records waiting for the PlateWatch backend (docs/BACKEND.md). */
  outbox: { key: string; value: OutboxItem; indexes: { 'by-queued': number } };
  /** Version 8 (review R03): the server each record was last delivered to, by outbox key. */
  delivered: { key: string; value: { key: string; dest: string } };
}

/** Vehicle details in the infringement structure (DB v5, backups): no model, no free-text vehicle. */
export function migrateVehicleDetails(l: PlateList): PlateList {
  /** Registration type / type as codes where the value is on the list (kept as entered otherwise). */
  const codes = <T extends { registrationType?: string; bodyType?: string }>(e: T): T => {
    const rt = e.registrationType ? registrationTypeCode(e.registrationType) : e.registrationType;
    const bt = e.bodyType ? vehicleTypeCode(e.bodyType) : e.bodyType;
    return { ...e, ...(rt ? { registrationType: rt } : {}), ...(bt ? { bodyType: bt } : {}) };
  };
  if (l.type === 'hot') {
    return {
      ...l,
      entries: l.entries.map((e) => {
        const { model, ...rest } = e;
        const notes = model?.trim() && !rest.notes.includes(`Model: ${model.trim()}`) ? [rest.notes, `Model: ${model.trim()}`].filter(Boolean).join(' · ') : rest.notes;
        return codes({ ...rest, registrationType: rest.registrationType ?? '', notes });
      }),
    };
  }
  if (l.type === 'allow') {
    return {
      ...l,
      entries: l.entries.map((e) => {
        const { vehicle, ...rest } = e as typeof e & { vehicle?: unknown };
        return codes(typeof vehicle === 'string' && vehicle.trim() && !rest.make ? { ...rest, make: vehicle.trim() } : rest);
      }),
    };
  }
  return l;
}

let dbPromise: Promise<IDBPDatabase<PlateWatchDB>> | null = null;

export function db(): Promise<IDBPDatabase<PlateWatchDB>> {
  dbPromise ??= openDB<PlateWatchDB>(DB_NAME, DB_VERSION, {
    upgrade(database, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        const lists = database.createObjectStore('lists', { keyPath: 'id' });
        lists.createIndex('by-type', 'type');
        const scans = database.createObjectStore('scans', { keyPath: 'id' });
        scans.createIndex('by-list', 'listId');
        scans.createIndex('by-observation', 'observationId');
        scans.createIndex('by-created', 'createdAt');
        const obs = database.createObjectStore('observations', { keyPath: 'id' });
        obs.createIndex('by-list', 'listId');
        obs.createIndex('by-list-status', ['listId', 'status']);
        database.createObjectStore('kv');
      }
      if (oldVersion < 2) {
        database.createObjectStore('dismissed', { keyPath: 'id' }).createIndex('by-created', 'createdAt');
      }
      if (oldVersion < 3) {
        database.createObjectStore('flags', { keyPath: 'key' });
      }
      if (oldVersion < 4) {
        const ev = database.createObjectStore('hotEvents', { keyPath: 'id' });
        ev.createIndex('by-entry', 'hotListEntryId');
        ev.createIndex('by-at', 'at');
      }
      if (oldVersion < 7) {
        database.createObjectStore('outbox', { keyPath: 'key' }).createIndex('by-queued', 'queuedAt');
      }
      if (oldVersion < 8) {
        database.createObjectStore('delivered', { keyPath: 'key' });
      }
      if (oldVersion >= 1 && oldVersion < 6) {
        // Versions 5–6: vehicle details in the infringement structure (registration type, make,
        // type, colour). Hot-list model → notes; a permit's free-text vehicle → make; registration
        // type and type values → the fixed lists' codes.
        void tx.objectStore('lists').getAll().then(async (lists) => {
          for (const l of lists) {
            if (l.type !== 'timed') await tx.objectStore('lists').put(migrateVehicleDetails(l));
          }
        });
      }
    },
    blocked() {
      console.warn('[db] upgrade blocked by another open tab');
    },
  }).then(async (d) => {
    // Read once: queue() binds an edit to where its record went, inside the caller's transaction.
    deliveredTo = new Map((await d.getAll('delivered')).map((r) => [r.key, r.dest]));
    return d;
  });
  return dbPromise;
}

/** Test hook: drop the cached connection. */
export async function closeDb(): Promise<void> {
  if (dbPromise) (await dbPromise).close();
  dbPromise = null;
}

export function uid(): string {
  const c: Crypto = globalThis.crypto;
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/* ───────────────────────────── Lists ───────────────────────────── */

export async function getLists(): Promise<PlateList[]> {
  const all = await (await db()).getAll('lists');
  return all.sort((a, b) => a.name.localeCompare(b.name, 'en-AU', { sensitivity: 'base' }));
}

export async function getList(id: string): Promise<PlateList | undefined> {
  return (await db()).get('lists', id);
}

export async function getListsByType<T extends PlateList['type']>(
  type: T,
): Promise<Extract<PlateList, { type: T }>[]> {
  const rows = await (await db()).getAllFromIndex('lists', 'by-type', type);
  return rows as Extract<PlateList, { type: T }>[];
}

/** Other councils' hot lists as last given by `scope`'s server. Kept apart from `lists`: never edited, exported or sent. */
export const SHARED_HOT_LISTS = 'sharedHotLists';
export interface SharedHotStore { scope: string; rev: string; lists: HotList[] }
/** Only the connected server's: held while it is out of reach, never used under another one (Codex, PR 184). */
export async function getSharedHotLists(): Promise<HotList[]> {
  const held = await getKv<SharedHotStore>(SHARED_HOT_LISTS);
  return held?.scope === outboxChosen() ? held.lists : [];
}

/** Every hot list a plate is checked against: this handset's own, then other councils'. */
export async function getHotLists(): Promise<HotList[]> {
  const [own, shared] = await Promise.all([getListsByType('hot'), getSharedHotLists()]);
  return [...own, ...shared];
}
export const getAllowLists = () => getListsByType('allow') as Promise<AllowList[]>;
export const getTimedLists = () => getListsByType('timed') as Promise<TimedList[]>;

/** WS5: when a list was deleted on this device, kept until the backend has the deletion. */
export const LIST_DELETED = 'listDeleted:';

/**
 * WS5: the time an edit or deletion is stamped with. Always after the version it replaces, so a
 * change made here wins over that version even when another handset's clock runs ahead.
 */
const nextStamp = (prev: number | undefined) => Math.max(Date.now(), (prev ?? 0) + 1);

/** Save a list and queue it for the backend (WS5: lists sync between handsets). */
export async function putList(list: PlateList): Promise<void> {
  refuseReservedList([list]);
  const tx = (await db()).transaction(['lists', 'kv', 'outbox'], 'readwrite');
  const prev = await tx.objectStore('lists').get(list.id);
  await tx.objectStore('lists').put({ ...list, updatedAt: nextStamp(Math.max(prev?.updatedAt ?? 0, list.updatedAt ?? 0)) });
  await tx.objectStore('kv').delete(LIST_DELETED + list.id);
  await queue(tx.objectStore('outbox'), 'list', list.id);
  await tx.done;
  queued();
}

/** Save many lists in one transaction (bulk import); keeps each list's own updatedAt. */
export async function putLists(lists: readonly PlateList[]): Promise<void> {
  refuseReservedList(lists);
  const tx = (await db()).transaction(['lists', 'kv', 'outbox'], 'readwrite');
  for (const l of lists) {
    await tx.objectStore('lists').put(l);
    await tx.objectStore('kv').delete(LIST_DELETED + l.id);
    await queue(tx.objectStore('outbox'), 'list', l.id);
  }
  await tx.done;
  if (lists.length) queued();
}

/**
 * WS5: a list from the backend (another handset or the console). Not queued back. A list this
 * device changed more recently and has not sent yet is kept (it goes up at the next send).
 */
export async function applyRemoteList(list: PlateList): Promise<boolean> {
  // Skipped rather than thrown: one bad list must not stop the sync.
  if (isNoList(list.id)) return false;
  const tx = (await db()).transaction(['lists', 'kv', 'outbox'], 'readwrite');
  const mine = await tx.objectStore('lists').get(list.id);
  const pending = await tx.objectStore('outbox').get(`list:${list.id}`);
  const deletedAt = await tx.objectStore('kv').get(LIST_DELETED + list.id) as number | undefined;
  const keepMine = !!pending && !pending.rejected && ((mine?.updatedAt ?? deletedAt ?? 0) > list.updatedAt);
  if (!keepMine) {
    await tx.objectStore('lists').put(list);
    await tx.objectStore('kv').delete(LIST_DELETED + list.id);
    if (pending) await tx.objectStore('outbox').delete(pending.key);
  }
  await tx.done;
  return !keepMine;
}

/** Standalone handsets queue every edit too. Only a configured destination makes
 * those generic jobs a delivery obligation. Photo jobs always carry a destination. */
type EvidenceRow = Pick<ScanRecord, 'id' | 'observationId' | 'infringement' | 'infringementHistory'>;

// Bound peak memory when checking a large capture history on a handset.
async function evidenceRows(store: { getAll(range: IDBKeyRange | undefined, count: number): Promise<ScanRecord[]> }): Promise<EvidenceRow[]> {
  const rows: EvidenceRow[] = [];
  let range: IDBKeyRange | undefined;
  for (;;) {
    const page = await store.getAll(range, 100);
    for (const { id, observationId, infringement, infringementHistory } of page) {
      rows.push({ id, observationId, infringement, infringementHistory });
    }
    if (page.length < 100) return rows;
    range = IDBKeyRange.lowerBound(page[page.length - 1]!.id, true);
  }
}

async function protection(rows: EvidenceRow[], timings: Observation[], jobs: OutboxItem[],
  kv: { get(key: string): Promise<unknown>; getAll(range: IDBKeyRange): Promise<unknown[]> }) {
  const settings = await kv.get('deliveryRequired') || await kv.get('settings');
  const connected = settings === true || !!(settings as Settings | undefined)?.backendUrl?.trim();
  const scans = new Set<string>();
  // Provisional permits have no outbox job until the patrol review finishes.
  const pendingReviews = await kv.getAll(IDBKeyRange.bound('patrolReview:', 'patrolReview:\uffff')) as PatrolReviewEntry[];
  const pendingPermits = new Set(pendingReviews.filter(e => e.observationId === null).map(e => e.scanId));
  for (const id of pendingPermits) scans.add(id);
  // The signed bundle can commit before the scan is marked issued, including
  // typed sightings with no evidence upload job.
  const bundles = await kv.getAll(IDBKeyRange.bound('inBundle:', 'inBundle:\uffff')) as import('./signer').StoredBundle[];
  for (const bundle of bundles) {
    if (!bundle.record) continue;
    scans.add(bundle.scanId);
    const evidence = bundle.record.handoff?.evidence;
    if (Array.isArray(evidence)) for (const item of evidence) if (item?.scanId) scans.add(item.scanId);
  }
  const observations = new Set(timings.filter(o => o.status === 'issued').map(o => o.id));
  for (const job of jobs) {
    if (job.kind === 'evidence') scans.add(job.id.slice(job.id.lastIndexOf('|') + 1));
    if (connected && job.kind === 'scan') scans.add(job.id);
    if (connected && job.kind === 'observation') observations.add(job.id);
  }
  for (const row of rows) {
    if ((row.infringement && row.infringement.status !== 'cancelled') || row.infringementHistory?.length) scans.add(row.id);
    if (row.observationId && scans.has(row.id)) observations.add(row.observationId);
  }
  for (const o of timings) if (observations.has(o.id)) {
    scans.add(o.firstScanId);
    scans.add(o.lastScanId);
  }
  for (const row of rows) if (row.observationId && observations.has(row.observationId)) scans.add(row.id);
  return { scans, observations, connected, pendingPermits };
}

const protectedMessage = 'Issued evidence or pending uploads must be preserved. Sync pending records and keep issued records on this device.';

/** Delete a list and unshared records. Shared timings retain their original scan evidence. */
export async function deleteList(id: string): Promise<void> {
  await removeList(id, 'local');
}

/**
 * WS5: a list deleted on another handset or in the console. Applied as if deleted here (not sent
 * back), unless this device edited it later, or its sightings and timings are still to be sent
 * (then 'waiting': try again after the next send, so no unsent evidence is lost).
 */
export async function applyRemoteListDeletion(id: string, deletedAt: number): Promise<'applied' | 'kept' | 'waiting'> {
  return removeList(id, { remoteAt: deletedAt });
}

async function removeList(id: string, how: 'local' | { remoteAt: number }): Promise<'applied' | 'kept' | 'waiting'> {
  const d = await db();
  const tx = d.transaction(['lists', 'scans', 'observations', 'outbox', 'kv'], 'readwrite');
  const lists = tx.objectStore('lists');
  const target = await lists.get(id);
  const scans = tx.objectStore('scans');
  const observations = tx.objectStore('observations');
  const outbox = tx.objectStore('outbox');
  const ownScans = await scans.index('by-list').getAll(id);
  const ownTimings = await observations.index('by-list').getAll(id);
  const related = new Set([...ownTimings.map(o => o.id), ...ownScans.map(s => s.observationId).filter((x): x is string => !!x)]);
  const rows = [...ownScans];
  const timings: Observation[] = [];
  for (const oid of related) {
    rows.push(...await scans.index('by-observation').getAll(oid));
    const o = await observations.get(oid);
    if (o) timings.push(o);
  }
  const guard = await protection(rows, timings, await outbox.getAll(), tx.objectStore('kv'));
  const protectedList = rows.some(s => guard.scans.has(s.id)) || timings.some(o => guard.observations.has(o.id));
  if (how === 'local' && protectedList) throw new Error(protectedMessage);
  if (how !== 'local') {
    const pending = await outbox.get(`list:${id}`);
    const unsent = async () => {
      // Every scan this deletion can remove: the list's own and the evidence of its timings.
      const ids = new Set((await scans.index('by-list').getAll(id)).map((s) => s.id));
      for (const o of await observations.index('by-list').getAll(id)) {
        if (await outbox.getKey(`observation:${o.id}`)) return true;
        for (const s of await scans.index('by-observation').getAll(o.id)) ids.add(s.id);
      }
      for (const s of ids) if (guard.pendingPermits.has(s) || await outbox.getKey(`scan:${s}`)) return true;
      // A scan already sent may still have its photo to upload (evidence job "<scope>|<scanId>").
      for (const item of await outbox.getAll()) {
        if (item.kind === 'evidence' && ids.has(item.id.slice(item.id.lastIndexOf('|') + 1))) return true;
      }
      return false;
    };
    const outcome = !target || (pending && !pending.rejected && target.updatedAt > how.remoteAt) ? 'kept' : await unsent() ? 'waiting' : null;
    if (outcome) {
      await tx.done;
      return outcome;
    }
    if (pending) await outbox.delete(pending.key);
  }
  if (target?.type === 'allow') {
    for (const l of await lists.getAll()) {
      if (l.type === 'timed' && l.allowListIds.includes(id)) {
        await lists.put({ ...l, allowListIds: l.allowListIds.filter((x) => x !== id), updatedAt: Date.now() });
        if (how === 'local') await queue(outbox, 'list', l.id);
      }
    }
  }
  for (const timing of ownTimings) {
    if (guard.observations.has(timing.id)) continue;
    const evidence = await scans.index('by-observation').getAll(timing.id);
    let replacement: string | undefined;
    for (const scan of evidence) {
      if (scan.listId !== id && (await lists.get(scan.listId))?.type === 'timed') {
        replacement = scan.listId;
        break;
      }
    }
    if (replacement) {
      await observations.put({ ...timing, listId: replacement });
      await queue(outbox, 'observation', timing.id);
    } else {
      await observations.delete(timing.id);
      await outbox.delete(`observation:${timing.id}`);
      for (const scan of evidence) {
        await scans.delete(scan.id);
        await outbox.delete(`scan:${scan.id}`);
      }
    }
  }
  for (const scan of ownScans) {
    if (guard.scans.has(scan.id)) continue;
    if (scan.observationId && await observations.getKey(scan.observationId)) continue;
    await scans.delete(scan.id);
    await outbox.delete(`scan:${scan.id}`);
  }
  await lists.delete(id);
  if (how === 'local' && target) {
    await tx.objectStore('kv').put(nextStamp(target.updatedAt), LIST_DELETED + id);
    await queue(outbox, 'list', id);
  }
  await tx.done;
  queued();
  return 'applied';
}

/** WS5: a queued list change as it stands now: the list, or when it was deleted here. */
export async function getQueuedList(item: OutboxItem): Promise<{ list?: PlateList; deletedAt?: number } | undefined> {
  const tx = (await db()).transaction(['lists', 'kv', 'outbox']);
  const current = await tx.objectStore('outbox').get(item.key);
  if (current?.queuedAt !== item.queuedAt) return undefined;
  const [list, deletedAt] = await Promise.all([
    tx.objectStore('lists').get(item.id),
    tx.objectStore('kv').get(LIST_DELETED + item.id) as Promise<number | undefined>,
  ]);
  await tx.done;
  return { list, deletedAt };
}

/** WS5: queue every list on the device (first sync with a backend, or Send everything). */
export async function enqueueLists(filter: (l: PlateList) => boolean = () => true): Promise<number> {
  const d = await db();
  const tx = d.transaction(['lists', 'outbox'], 'readwrite');
  let n = 0;
  for (const l of await tx.objectStore('lists').getAll()) {
    if (!filter(l)) continue;
    // Already on its way to this server (or to the next one connected, or not bound yet): as it is. A
    // change still waiting for another server is sent here instead: seeding is for the server
    // connected now, wherever the list went before (review R03).
    const prev = await tx.objectStore('outbox').get(`list:${l.id}`);
    if (prev && (prev.dest === undefined || prev.dest === '' || prev.dest === outboxDestination())) continue;
    await queue(tx.objectStore('outbox'), 'list', l.id, Date.now(), true);
    n++;
  }
  await tx.done;
  if (n) queued();
  return n;
}

/** WS5: a tag from the backend (another handset). Not queued back; a newer tag or removal here wins. */
export async function applyRemoteFlag(f: PlateFlag): Promise<boolean> {
  const tx = (await db()).transaction(['flags', 'kv'], 'readwrite');
  const mine = await tx.objectStore('flags').get(f.key);
  const removal = await tx.objectStore('kv').get(FLAG_REMOVAL + f.key) as FlagRemoval | undefined;
  const apply = (!mine || mine.createdAt < f.createdAt || (mine.createdAt === f.createdAt && (f.confirmedDay ?? '') > (mine.confirmedDay ?? ''))) && !(removal && (removal.tagCreatedAt ?? removal.at) >= f.createdAt)
    // One tag per plate: a visitor tag never takes the place of another kind (visitorTag, and the server).
    && !(f.kind === 'visitor' && mine && mine.kind !== 'visitor' && !(mine.permit?.expires && mine.permit.expires < localDateString(f.createdAt)));
  // A newer tag replaces the record whole: details it leaves out (a permit's expiry, where) go.
  // The same tag re-confirmed keeps its details and takes the later confirmation.
  if (apply) await tx.objectStore('flags').put(mine && mine.createdAt === f.createdAt ? { ...mine, ...f } : f);
  await tx.done;
  return apply;
}

/* ─────────────────────────── Observations ─────────────────────────── */

/**
 * Timings stored before the owner decision of 11/12/2026 may run past midnight of the day they
 * started; read back, they end there (the sweep then closes them at that time).
 */
export const toMidnight = (o: Observation): Observation => {
  const end = timingWindowEnd(o.startedAt, o.windowEndsAt);
  return end === o.windowEndsAt ? o : { ...o, windowEndsAt: end };
};

export async function getObservations(listId: string): Promise<Observation[]> {
  return (await (await db()).getAllFromIndex('observations', 'by-list', listId)).map(toMidnight);
}

export async function getActiveObservations(listId: string): Promise<Observation[]> {
  return (await (await db()).getAllFromIndex('observations', 'by-list-status', [listId, 'active'])).map(toMidnight);
}

/** Every running timing on any list (WF-S27 27h: a plate seen elsewhere closes its earlier timing). */
export async function getAllActiveObservations(): Promise<Observation[]> {
  return (await getAllObservations()).filter((o) => o.status === 'active');
}

export async function getObservation(id: string): Promise<Observation | undefined> {
  const o = await (await db()).get('observations', id);
  return o && toMidnight(o);
}

export async function putObservation(o: Observation): Promise<void> {
  const tx = (await db()).transaction(['observations', 'outbox'], 'readwrite');
  await tx.objectStore('observations').put(o);
  await queue(tx.objectStore('outbox'), 'observation', o.id);
  await tx.done;
  queued();
}

/** Close the still-active timings among `ids`. Returns the ids this call closed (not ones already closed). */
export async function expireObservations(ids: readonly string[], at: number): Promise<string[]> {
  if (!ids.length) return [];
  const d = await db();
  const tx = d.transaction(['observations', 'outbox'], 'readwrite');
  const closed: string[] = [];
  for (const id of ids) {
    const o = await tx.objectStore('observations').get(id);
    if (o && o.status === 'active') {
      await tx.objectStore('observations').put({ ...o, status: 'expired', closedAt: at });
      await queue(tx.objectStore('outbox'), 'observation', id);
      closed.push(id);
    }
  }
  await tx.done;
  if (closed.length) queued();
  return closed;
}

/* ────────────────────────────── Scans ────────────────────────────── */

/**
 * A screen's copy of a record, about to be written, with the make saved on the record since it was
 * read: a late badge or logo read must not be lost to the officer's next tap (Codex P2 on PR #178).
 * Not over a vehicle the officer set, nor from another plate.
 */
async function withStoredMake(scans: { get(id: string): Promise<ScanRecord | undefined> }, scan: ScanRecord): Promise<ScanRecord> {
  const now = await scans.get(scan.id);
  // A make the officer has since set on the record, over whatever this copy holds.
  if (now?.key === scan.key && now.vehicleRead?.makeSource === 'officer' && scan.vehicleSource !== 'officer' && scan.vehicleRead?.makeSource !== 'officer')
    return withMakeOrigin({ ...scan, vehicleRead: withOfficerMake(scan.vehicleRead, now.vehicleRead.make ?? '') }, now);
  // Badge text and logo differed: a make this copy holds from either is not brought back.
  if (now?.key === scan.key && now.vehicleRead?.makeSource === 'unclear' && scan.vehicleSource !== 'officer' && scan.vehicleRead?.makeSource !== 'officer') {
    const { make: _make, ...rest } = scan.vehicleRead ?? {};
    return withMakeOrigin({ ...scan, vehicleRead: { ...rest, makeSource: 'unclear' } }, now);
  }
  if (scan.vehicleRead?.make) return scan;
  if (now?.key !== scan.key) return scan;
  const out = withReadMake(scan, now.vehicleRead?.make ?? '', now.vehicleRead?.makeSource);
  return out === scan ? scan : withMakeOrigin(out, now);
}

/**
 * Save a scan (and its timing), plus any extra outbox jobs that must not exist without it, atomically.
 * Field test 2026-12-07 1.2: a scan no longer closes the plate's timings elsewhere on its own; the
 * officer confirms (confirmSeenElsewhere).
 */
export async function saveScan(scan: ScanRecord, observation?: Observation, alsoQueue: readonly QueueItem[] = [], review?: PatrolReviewEntry): Promise<void> {
  const d = await db();
  const tx = d.transaction(['scans', 'observations', 'outbox', 'kv'], 'readwrite');
  try {
    const reviewKey = 'patrolReview:' + scan.id;
    if (review) await tx.objectStore('kv').put(review, reviewKey);
    else if (scan.reviewAuto || scan.supersededAtReview) await tx.objectStore('kv').delete(reviewKey);
    await tx.objectStore('scans').put(await withStoredMake(tx.objectStore('scans'), scan));
    // A provisional permit must survive a restart but cannot be published until
    // late frame votes are settled and review accepts or supersedes it.
    if (review?.observationId !== null) await queue(tx.objectStore('outbox'), 'scan', scan.id);
    if (observation) {
      await tx.objectStore('observations').put(observation);
      await queue(tx.objectStore('outbox'), 'observation', observation.id);
    }
    for (const it of alsoQueue) await queue(tx.objectStore('outbox'), it.kind, it.id, undefined, false, it.owner);
    await tx.done;
  } catch (e) {
    // Synchronous clone errors do not abort an IndexedDB transaction by themselves.
    try { tx.abort(); } catch { /* already aborted */ }
    await tx.done.catch(() => undefined);
    throw e;
  }
  queued();
}

/** Accepted without a review screen: noted on the scan as it is now, so a make saved meanwhile stays (review PW06). */
export async function markScanReviewed(scanId: string, reviewAuto: NonNullable<ScanRecord['reviewAuto']>): Promise<boolean> {
  const tx = (await db()).transaction(['scans', 'outbox', 'kv'], 'readwrite');
  const scan = await tx.objectStore('scans').get(scanId);
  if (scan) {
    await tx.objectStore('scans').put({ ...scan, reviewAuto });
    await tx.objectStore('kv').delete('patrolReview:' + scanId);
    await queue(tx.objectStore('outbox'), 'scan', scanId);
  }
  await tx.done;
  if (scan) queued();
  return !!scan;
}

/**
 * A permit added at the vehicle: the scan and the plate's permit tag, saved and queued together or not
 * at all (review PW11: a tag without its scan would exempt the vehicle). `build` gets the scan and tag
 * as they are now and gives what to save (`flag` null: the plate's tag stays); it may throw. Nothing is
 * saved when the scan was deleted or its plate corrected since it was `shown` (a second tab).
 */
export async function savePermitOnScan<T extends { scan: ScanRecord; flag: PlateFlag | null }>(shown: ScanRecord, build: (scan: ScanRecord, tag: PlateFlag | undefined) => T): Promise<T> {
  const tx = (await db()).transaction(['scans', 'flags', 'outbox', 'kv'], 'readwrite');
  try {
    const scan = await tx.objectStore('scans').get(shown.id);
    if (!scan) throw new Error('this scan has been deleted.');
    if (scan.plate !== shown.plate || scan.key !== shown.key) throw new Error(`this scan's plate is now ${scan.plate}. Open the record again to add the permit.`);
    const out = build(scan, await tx.objectStore('flags').get(shown.key));
    if (out.flag) {
      const removal = await tx.objectStore('kv').get(FLAG_REMOVAL + out.flag.key) as FlagRemoval | undefined;
      await tx.objectStore('flags').put(tagAfterRemoval(out.flag, removal));
      await queue(tx.objectStore('outbox'), 'flag', out.flag.key);
    }
    await tx.objectStore('scans').put(out.scan);
    await queue(tx.objectStore('outbox'), 'scan', out.scan.id);
    await tx.done;
    queued();
    return out;
  } catch (e) {
    try { tx.abort(); } catch { /* already finished */ }
    await tx.done.catch(() => undefined);
    throw e;
  }
}

/**
 * A make read after the sighting was saved, on it and its timing's other sightings: blanks only.
 * Nothing when the source has a make by now or the officer set its vehicle (review PW06). `unclear`
 * is of that photo only (withDisagreement).
 */
export async function fillTimingMake(scanId: string, plate: string, make: string, makeSource?: MakeSource): Promise<number> {
  if (!make) return makeSource === 'unclear' ? settleTimingMake(scanId, plate, '') : 0;
  return updateTimingSightings(scanId, plate, (row) => sharedFrom(row, withReadMake(row, make, makeSource), 'make', scanId), true);
}

/** Badge text read after the logo: `make` is what the two give together, over a make from the logo alone (withSettledMake). */
export async function settleTimingMake(scanId: string, plate: string, make: string): Promise<number> {
  return updateTimingSightings(scanId, plate, (row, source) => (make ? sharedFrom(row, withSettledMake(row, make), 'make', scanId) : withDisagreement(row, source)), true);
}

/** The officer's make, on every sighting of this car in the timing except issued evidence. '' for none. `timing`: the one the officer had open. */
export async function setTimingMake(scanId: string, plate: string, make: string, timing?: string | null): Promise<number> {
  return updateTimingSightings(scanId, plate, (row) => sharedFrom(row, { ...row, vehicleRead: withOfficerMake(row.vehicleRead, make) }, 'make', scanId), false, timing);
}

/** The officer's state of registration, as `setTimingMake`. */
export async function setTimingState(scanId: string, plate: string, state: string, timing?: string | null): Promise<number> {
  return updateTimingSightings(scanId, plate, (row) => sharedFrom(row, { ...row, vehicleRead: withOfficerState(row.vehicleRead, state) }, 'state', scanId), false, timing);
}

/**
 * One vehicle's correction across its timing (the officer's state of registration): every sighting
 * of the same plate in the timing of `scanId`, except issued evidence, is rewritten by `update` and
 * queued, in one transaction. A failure part way leaves every sighting as it was (PR 26 review).
 * Throws when the record changed since the officer opened it, or is itself issued evidence.
 * `timing`, when given, is the timing it must still be in (null: none).
 * A row `update` returns as it was is not saved; with `followSource`, neither is any when that is `scanId`'s.
 */
export async function updateTimingSightings(scanId: string, plate: string, update: (s: ScanRecord, source: ScanRecord) => ScanRecord, followSource = false, timing?: string | null): Promise<number> {
  const tx = (await db()).transaction(['scans', 'outbox'], 'readwrite');
  const scans = tx.objectStore('scans');
  const issued = (r: ScanRecord) => !!r.infringement && r.infringement.status !== 'cancelled';
  try {
    const fresh = await scans.get(scanId);
    if (!fresh || fresh.plate !== plate || (timing !== undefined && (fresh.observationId ?? null) !== timing)) throw new Error('Record changed. Reopen it to edit.');
    if (issued(fresh)) throw new Error('Issued evidence is locked.');
    const rows = fresh.observationId ? await scans.index('by-observation').getAll(fresh.observationId) : [fresh];
    let n = 0;
    const firstId = [...rows].sort((a, b) => a.meta.capturedAt - b.meta.capturedAt || a.createdAt - b.createdAt)[0]?.id;
    const source = withOrigins(fresh, firstId);
    const settled = followSource && update(source, source) === source;
    for (const row of settled ? [] : rows.some((r) => r.id === fresh.id) ? rows : [...rows, fresh]) {
      if (row.key !== fresh.key || issued(row)) continue;
      const known = withOrigins(row, firstId), next = update(known, source);
      if (next === known) continue;
      await scans.put(next);
      await queue(tx.objectStore('outbox'), 'scan', row.id);
      n++;
    }
    await tx.done;
    if (n) queued();
    return n;
  } catch (e) {
    try { tx.abort(); } catch { /* already finished */ }
    await tx.done.catch(() => undefined);
    throw e;
  }
}

/**
 * Field test 2026-12-07 1.2 (owner, supersedes the automatic close of 29/11/2026): the officer
 * confirmed that the plate seen here is the vehicle timed elsewhere. In one transaction: the earlier
 * timings close (seen_elsewhere, at this shutter time, by this scan) and, where the new timing was
 * held for the confirmation, it starts with its record. Timings no longer active are left alone.
 */
export async function confirmSeenElsewhere(args: { closeIds: readonly string[]; at: number; scanId: string; start?: { scan: ScanRecord; observation: Observation } }): Promise<Observation[]> {
  const tx = (await db()).transaction(['scans', 'observations', 'outbox'], 'readwrite');
  const timings = tx.objectStore('observations');
  const outbox = tx.objectStore('outbox');
  const closed: Observation[] = [];
  for (const id of args.closeIds) {
    const open = await timings.get(id);
    if (!open || open.status !== 'active') continue;
    const done: Observation = { ...open, status: 'reset', closedAt: args.at, closedReason: 'seen_elsewhere', closedByScanId: args.scanId };
    await timings.put(done);
    await queue(outbox, 'observation', id);
    closed.push(done);
  }
  if (args.start) {
    await tx.objectStore('scans').put(await withStoredMake(tx.objectStore('scans'), args.start.scan));
    await queue(outbox, 'scan', args.start.scan.id);
    await timings.put(args.start.observation);
    await queue(outbox, 'observation', args.start.observation.id);
  }
  await tx.done;
  queued();
  return closed;
}

export async function getScan(id: string): Promise<ScanRecord | undefined> {
  return (await db()).get('scans', id);
}

export async function getScansForList(listId: string, limit = 100): Promise<ScanRecord[]> {
  const rows = await (await db()).getAllFromIndex('scans', 'by-list', listId);
  return rows.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}

export async function getScansForObservation(observationId: string): Promise<ScanRecord[]> {
  const rows = await (await db()).getAllFromIndex('scans', 'by-observation', observationId);
  return rows.sort((a, b) => a.createdAt - b.createdAt);
}

export async function getAllScans(): Promise<ScanRecord[]> {
  return (await db()).getAll('scans');
}

/** Scans saved since `ms` (by save time; a scan is saved at or after its shutter time). */
export async function getScansSince(ms: number): Promise<ScanRecord[]> {
  return (await db()).getAllFromIndex('scans', 'by-created', IDBKeyRange.lowerBound(ms));
}

/**
 * Sightings of a plate captured after `scan`, whatever order they were saved in: a queued capture can
 * be saved long after its photo. A scan is never saved before its photo, so the save-time index still bounds it.
 */
export async function getLaterSightings(scan: Pick<ScanRecord, 'id' | 'key' | 'meta'>): Promise<ScanRecord[]> {
  return (await getScansSince(scan.meta.capturedAt)).filter((s) => s.id !== scan.id && s.key === scan.key && s.meta.capturedAt > scan.meta.capturedAt);
}

export async function getAllObservations(): Promise<Observation[]> {
  const tx = (await db()).transaction(['observations', 'scans'], 'readonly');
  const observations = (await tx.objectStore('observations').getAll()).map(toMidnight);
  const scans = tx.objectStore('scans');
  return Promise.all(observations.map(async (o) => {
    if (o.status !== 'active' || (o.timingLocation?.extentId !== undefined && o.timingLocation.segmentKey !== undefined)) return o;
    const location = capturedTimingLocation(await scans.get(o.firstScanId), o.timingLocation);
    return location ? { ...o, timingLocation: location } : o;
  }));
}

export async function deleteScan(id: string): Promise<void> {
  const tx = (await db()).transaction(['scans','observations','outbox','kv'], 'readwrite');
  const scans = tx.objectStore('scans');
  const jobs = tx.objectStore('outbox');
  const row = await scans.get(id);
  if (!row) return;
  const obs = row.observationId ? await tx.objectStore('observations').get(row.observationId) : undefined;
  const rows = row.observationId ? await scans.index('by-observation').getAll(row.observationId) : [row];
  const guard = await protection(rows, obs ? [obs] : [], await jobs.getAll(), tx.objectStore('kv'));
  if (guard.scans.has(id)) throw new Error(protectedMessage);
  if (obs) {
    const remaining = rows.filter(s => s.id !== id).sort((a,b) => a.meta.capturedAt - b.meta.capturedAt);
    const next = obs.firstScanId === id || !remaining.length
      ? { ...obs, status: 'reset' as const, closedAt: Date.now() }
      : { ...obs, lastScanId: obs.lastScanId === id ? remaining[remaining.length - 1]!.id : obs.lastScanId, scanCount: remaining.length };
    await tx.objectStore('observations').put(next);
    await queue(jobs, 'observation', obs.id);
  }
  await jobs.delete('scan:' + id);
  await scans.delete(id);
  await tx.done;
  queued();
}

/**
 * Delete scans (and their closed observations) and dismissed captures created before
 * now − days. Returns the number of scans and dismissed captures deleted.
 */
export async function purgeScansOlderThan(days: number, now = Date.now()): Promise<number> {
  if (days <= 0) return 0;
  const cutoff = now - days * 86_400_000;
  const d = await db();
  const tx = d.transaction(['scans', 'observations', 'dismissed', 'outbox', 'kv', 'delivered'], 'readwrite');
  const jobs = tx.objectStore('outbox');
  const sentTo = tx.objectStore('delivered');
  const forget: string[] = [];
  const timings = await tx.objectStore('observations').getAll();
  const guard = await protection(await evidenceRows(tx.objectStore('scans')), timings, await jobs.getAll(), tx.objectStore('kv'));
  let n = 0;
  for (const store of ['scans', 'dismissed'] as const) {
    let cursor = await tx.objectStore(store).index('by-created').openCursor(IDBKeyRange.upperBound(cutoff, true));
    while (cursor) {
      // An infringement's evidence is kept until the PIN's own retention allows (WF-S31 IR-23).
      const v = cursor.value as ScanRecord | DismissedCapture;
      if (store === 'dismissed' || !guard.scans.has(v.id)) {
        if (store === 'scans') {
          await jobs.delete('scan:' + v.id);
          await sentTo.delete('scan:' + v.id);
          forget.push('scan:' + v.id);
        }
        await cursor.delete();
        n++;
      }
      cursor = await cursor.continue();
    }
  }
  const obsStore = tx.objectStore('observations');
  for (const o of timings) {
    if (o.status !== 'active' && !guard.observations.has(o.id) && (o.closedAt ?? o.startedAt) < cutoff) {
      await obsStore.delete(o.id);
      await jobs.delete('observation:' + o.id);
      await sentTo.delete('observation:' + o.id);
      forget.push('observation:' + o.id);
    }
  }
  await tx.done;
  for (const k of forget) deliveredTo.delete(k);
  return n;
}

/* ─────────────────────── Dismissed captures ─────────────────────── */

export async function saveDismissed(d: DismissedCapture): Promise<void> {
  await (await db()).put('dismissed', d);
}

/** Newest first. */
export async function getDismissed(): Promise<DismissedCapture[]> {
  return (await (await db()).getAll('dismissed')).sort((a, b) => b.createdAt - a.createdAt);
}

export async function countDismissed(): Promise<number> {
  return (await db()).count('dismissed');
}

export async function deleteDismissed(id: string): Promise<void> {
  await (await db()).delete('dismissed', id);
}

export async function clearDismissed(): Promise<void> {
  await (await db()).clear('dismissed');
}

/* ──────────────────────────── Settings ──────────────────────────── */

export async function getSettings(): Promise<Settings> {
  const stored = (await (await db()).get('kv', 'settings')) as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
}

export async function saveSettings(s: Settings): Promise<void> {
  const tx = (await db()).transaction('kv', 'readwrite');
  const previous = await tx.store.get('settings') as Settings | undefined;
  if (previous?.backendUrl || s.backendUrl) await tx.store.put(true, 'deliveryRequired');
  await tx.store.put(s, 'settings');
  await tx.done;
}

/* ───────────────────────────── Plate flags ───────────────────────────── */

export async function getFlags(): Promise<PlateFlag[]> {
  return (await db()).getAll('flags');
}

export async function getFlag(key: string): Promise<PlateFlag | undefined> {
  return (await db()).get('flags', key);
}

/** A tag removal made on this device, kept until the backend has it (WS3 4.3). */
export interface FlagRemoval {
  key: string;
  plate: string;
  reason: 'not_confirmed' | 'removed_on_device';
  at: number;
  /** `createdAt` of the tag removed: one made later, here or on another handset, stays. */
  tagCreatedAt?: number;
}
const FLAG_REMOVAL = 'flagRemoval:';
/** Tags an officer's permit never replaces in EnforcementMAPS (only CommandMAPS removes them). */
export const PROTECTED_TAG_KINDS: readonly PlateFlag['kind'][] = ['emergency', 'permit'];

function tagAfterRemoval(flag: PlateFlag, removal: FlagRemoval | undefined): PlateFlag {
  return removal && flag.createdAt <= removal.at ? { ...flag, createdAt: removal.at + 1 } : flag;
}

/** Save a tag and queue it for the backend (WS3 4.3). */
export async function putFlag(f: PlateFlag): Promise<void> {
  const tx = (await db()).transaction(['flags', 'kv', 'outbox'], 'readwrite');
  const removal = await tx.objectStore('kv').get(FLAG_REMOVAL + f.key) as FlagRemoval | undefined;
  await tx.objectStore('flags').put(tagAfterRemoval(f, removal));
  await queue(tx.objectStore('outbox'), 'flag', f.key);
  await tx.done;
  queued();
}

/**
 * Disability & PX2 permits added on the device (the permit list, a permits CSV), saved in one
 * transaction and queued for the backend. With `keepProtected` (EnforcementMAPS: tags are removed
 * in CommandMAPS only), a plate already tagged as an emergency or resident-permit vehicle keeps
 * that tag: replacing it would be a removal. Returns the permits not saved for that reason.
 * A permit in `observed` (keys whose createdAt is when the vehicle was seen, a CSV's observed_at)
 * that the device removed at or after that time is not added again: `onRemoved` gets each one.
 */
export async function putPermitFlags(
  fs: readonly PlateFlag[],
  opts: { keepProtected: boolean; lists?: readonly PlateList[]; observed?: ReadonlySet<string>; onRemoved?: (f: PlateFlag) => void },
): Promise<PlateFlag[]> {
  const lists = opts.lists ?? [];
  if (!fs.length && !lists.length) return [];
  const tx = (await db()).transaction(['flags', 'lists', 'kv', 'outbox'], 'readwrite');
  const kept: PlateFlag[] = [];
  const removed: PlateFlag[] = [];
  let saved = 0;
  try {
    // Lists from the same import go in the same transaction: all of it is saved, or none.
    for (const l of lists) {
      await tx.objectStore('lists').put(l);
      await tx.objectStore('kv').delete(LIST_DELETED + l.id);
      await queue(tx.objectStore('outbox'), 'list', l.id);
    }
    for (const f of fs) {
      const mine = await tx.objectStore('flags').get(f.key);
      if (opts.keepProtected && mine && PROTECTED_TAG_KINDS.includes(mine.kind)) {
        kept.push(f);
        continue;
      }
      const removal = await tx.objectStore('kv').get(FLAG_REMOVAL + f.key) as FlagRemoval | undefined;
      if (removal && opts.observed?.has(f.key) && removal.at >= f.createdAt) {
        removed.push(f);
        continue;
      }
      await tx.objectStore('flags').put(tagAfterRemoval(f, removal));
      await queue(tx.objectStore('outbox'), 'flag', f.key);
      saved++;
    }
  } catch (e) {
    // A write refused outright (a bad record) does not abort the transaction by itself.
    try { tx.abort(); } catch { /* already finished */ }
    await tx.done.catch(() => undefined);
    throw e;
  }
  await tx.done;
  if (lists.length || saved) queued();
  for (const f of removed) opts.onRemoved?.(f);
  return kept;
}

/**
 * Remove a tag on this device, with the reason, and queue the removal for the backend. `shown` is the
 * tag the officer answered: when another has taken its place since (a sync), nothing is removed and
 * the answer is false.
 */
export async function deleteFlag(key: string, reason: FlagRemoval['reason'] = 'removed_on_device', shown?: PlateFlag): Promise<boolean> {
  const tx = (await db()).transaction(['flags', 'kv', 'outbox'], 'readwrite');
  const f = await tx.objectStore('flags').get(key);
  if (f && shown && (f.kind !== shown.kind || f.createdAt !== shown.createdAt || (f.confirmedDay ?? '') !== (shown.confirmedDay ?? ''))) {
    await tx.done;
    return false;
  }
  await tx.objectStore('flags').delete(key);
  if (f) {
    const at = Math.max(Date.now(), f.createdAt);
    await tx.objectStore('kv').put({ key, plate: f.plate, reason, at, tagCreatedAt: f.createdAt } satisfies FlagRemoval, FLAG_REMOVAL + key);
    await queue(tx.objectStore('outbox'), 'flag', key);
  }
  await tx.done;
  queued();
  return true;
}

/**
 * A tag confirmed at the vehicle. Only the tag that was shown is updated: one removed or replaced since
 * then (a sync) is left as it is, and the answer counts for that sighting alone.
 */
export async function putConfirmedFlag(f: PlateFlag): Promise<void> {
  const tx = (await db()).transaction(['flags', 'outbox'], 'readwrite');
  const held = await tx.objectStore('flags').get(f.key);
  if (held?.kind !== f.kind || held.createdAt !== f.createdAt || (held.confirmedDay ?? '') >= (f.confirmedDay ?? '')) return tx.done;
  await tx.objectStore('flags').put(f);
  await queue(tx.objectStore('outbox'), 'flag', f.key);
  await tx.done;
  queued();
}

export async function getFlagRemoval(key: string): Promise<FlagRemoval | undefined> {
  return (await (await db()).get('kv', FLAG_REMOVAL + key)) as FlagRemoval | undefined;
}

/** Read the matching tag and removal together before sending the queued change. */
export async function getQueuedFlag(item: OutboxItem): Promise<{ flag?: PlateFlag; removal?: FlagRemoval } | undefined> {
  const tx = (await db()).transaction(['flags', 'kv', 'outbox']);
  const current = await tx.objectStore('outbox').get(item.key);
  if (current?.queuedAt !== item.queuedAt) return undefined;
  const [flag, removal] = await Promise.all([
    tx.objectStore('flags').get(item.id),
    tx.objectStore('kv').get(FLAG_REMOVAL + item.id) as Promise<FlagRemoval | undefined>,
  ]);
  await tx.done;
  return { flag, removal };
}

/** Acknowledge a sent removal, keeping the queue entry if a replacement tag must still be sent. */
export async function acknowledgeFlagRemoval(item: OutboxItem): Promise<boolean> {
  const tx = (await db()).transaction(['flags', 'kv', 'outbox'], 'readwrite');
  const outbox = tx.objectStore('outbox');
  const current = await outbox.get(item.key);
  const matches = current?.queuedAt === item.queuedAt;
  if (matches) {
    await tx.objectStore('kv').delete(FLAG_REMOVAL + item.id);
    if (!(await tx.objectStore('flags').get(item.id))) await outbox.delete(item.key);
  }
  await tx.done;
  return matches;
}

/** A removal made in CommandMAPS: the tag goes from this device without being sent back. */
export async function dropFlagIf(key: string, applies: (f: PlateFlag | undefined) => boolean): Promise<boolean> {
  const tx = (await db()).transaction('flags', 'readwrite');
  const f = await tx.store.get(key);
  const drop = applies(f);
  if (drop) await tx.store.delete(key);
  await tx.done;
  return drop;
}

/**
 * Overstay alert dismissed after a vehicle check: the scan keeps the reason, the timing closes as
 * dismissed, and a disability / emergency dismissal tags the plate — all in one transaction.
 */
export async function dismissOverstay(args: { scan: ScanRecord; observation: Observation; flag?: PlateFlag }): Promise<void> {
  const tx = (await db()).transaction(['scans', 'observations', 'flags', 'kv', 'outbox'], 'readwrite');
  await tx.objectStore('scans').put(await withStoredMake(tx.objectStore('scans'), args.scan));
  await tx.objectStore('observations').put(args.observation);
  await queue(tx.objectStore('outbox'), 'scan', args.scan.id);
  await queue(tx.objectStore('outbox'), 'observation', args.observation.id);
  if (args.flag) {
    const removal = await tx.objectStore('kv').get(FLAG_REMOVAL + args.flag.key) as FlagRemoval | undefined;
    await tx.objectStore('flags').put(tagAfterRemoval(args.flag, removal));
    await queue(tx.objectStore('outbox'), 'flag', args.flag.key);
  }
  await tx.done;
  queued();
}

/* ───────────────────────────── Hot-list entry log ───────────────────────────── */

export async function putHotEvent(e: HotListEvent): Promise<void> {
  const tx = (await db()).transaction(['hotEvents', 'outbox'], 'readwrite');
  await tx.objectStore('hotEvents').put(e);
  await queue(tx.objectStore('outbox'), 'hotEvent', e.id);
  await tx.done;
  queued();
}

export async function getHotEvent(id: string): Promise<HotListEvent | undefined> {
  return (await db()).get('hotEvents', id);
}

/* ───────────────────────────── Backend outbox (v7) ───────────────────────────── */

let outboxHook: (() => void) | null = null;
/** Called after a change is queued (the backend client requests a sync). */
export function setOutboxHook(fn: (() => void) | null): void {
  outboxHook = fn;
}
export const queued = () => outboxHook?.();

type OutboxStore = { put(value: OutboxItem): Promise<unknown>; get(key: string): Promise<OutboxItem | undefined> };

/**
 * Where each record was last delivered (review R03): a later change to it goes to the same server,
 * not to whichever is connected when it is changed. Loaded with the database; kept by removeOutbox.
 */
let deliveredTo = new Map<string, string>();

/** A sentinel server for rows from before 1.6.7 found with no server connected: sent only when the officer sends everything. */
export const OUTBOX_HELD = 'held:unbound';

/**
 * Notice jobs are tied to their server already (the signing key's scope, or the scope in the job
 * id): their rows carry OUTBOX_OWN and the send functions decide, never the binding below.
 */
export const OUTBOX_OWN = 'own:scope';
const SELF_SCOPED = new Set<OutboxKind>(['infringement', 'voidRequest', 'evidence', 'infringementPhoto', 'service', 'amendment']);
/** The server a notice job names in its id (evidence, service, notice photo), if it names one. */
function ownScope(kind: OutboxKind, id: string): string | undefined {
  if (kind !== 'evidence' && kind !== 'service' && kind !== 'infringementPhoto') return undefined;
  const i = id.indexOf('|');
  return i >= 0 ? id.slice(0, i) : undefined;
}
/** Records made on this device and later changed here: a change follows the record to its server. */
const FOLLOWS_DELIVERY = new Set<OutboxKind>(['scan', 'observation', 'hotEvent']);

let outboxDestination: () => string = () => '';
/** The backend client says which server queued changes are for (its server while connected, else ''). */
/**
 * The server the officer chose for an explicit rebind (Send everything, restoring a backup, held rows
 * sent here): the one Settings shows, verified yet or not (review round 18).
 */
let outboxChosen: () => string = () => outboxDestination();
export function setOutboxDestination(fn: () => string, chosen?: () => string): void {
  outboxDestination = fn;
  outboxChosen = chosen ?? fn;
}

/**
 * Queue a record for the backend. `rebind`: an explicit choice to send it to the server connected now
 * (Send everything, restoring a backup), whichever server it was queued for before.
 */
export async function queue(store: OutboxStore, kind: OutboxKind, id: string, now = Date.now(), rebind = false, owner?: string): Promise<void> {
  const key = `${kind}:${id}`;
  const prev = await store.get(key);
  // Strictly increasing, so a change made while a send is in flight is never dropped by removeOutbox.
  const queuedAt = Math.max(now, (prev?.queuedAt ?? 0) + 1);
  if (SELF_SCOPED.has(kind)) {
    // '' is a real owner: signed with no backend, sent only while none is set.
    const own = ownScope(kind, id) ?? owner ?? prev?.owner;
    await store.put({ key, kind, id, queuedAt, attempts: 0, dest: OUTBOX_OWN, ...(own !== undefined ? { owner: own } : {}) });
    return;
  }
  const dest = rebind ? outboxChosen()
    : prev?.dest ?? (FOLLOWS_DELIVERY.has(kind) ? deliveredTo.get(key) : undefined) ?? outboxDestination();
  await store.put({ key, kind, id, queuedAt, attempts: 0, dest });
}

/**
 * Rows queued before 1.6.7 carry no server: bind them to the one connected when the app starts with
 * its settings loaded. With none connected it is not known which server they were for: held until
 * the officer sends everything (Settings), never to the next server connected.
 */
export async function bindLegacyOutbox(dest: string): Promise<void> {
  const tx = (await db()).transaction('outbox', 'readwrite');
  for (const row of await tx.store.getAll()) {
    if (row.dest !== undefined) continue;
    // Before 1.6.7 only a service for a voided or cancelled notice was refused for good: moot (R10).
    const moot = row.kind === 'service' && row.rejected ? { superseded: true } : {};
    if (!SELF_SCOPED.has(row.kind)) await tx.store.put({ ...row, ...moot, dest: dest || OUTBOX_HELD });
    else {
      const own = ownScope(row.kind, row.id);
      await tx.store.put({ ...row, ...moot, dest: OUTBOX_OWN, ...(own !== undefined ? { owner: own } : {}) });
    }
  }
  await tx.done;
}

/** A row queued with no server connected goes to the first server it is sent to. */
export async function claimOutbox(key: string, queuedAt: number, dest: string): Promise<boolean> {
  const tx = (await db()).transaction('outbox', 'readwrite');
  const cur = await tx.store.get(key);
  const ok = !!cur && cur.queuedAt === queuedAt && (cur.dest === dest || cur.dest === '');
  if (ok && cur.dest !== dest) await tx.store.put({ ...cur, dest });
  await tx.done;
  return ok;
}

export async function enqueue(kind: OutboxKind, id: string): Promise<void> {
  const tx = (await db()).transaction('outbox', 'readwrite');
  await queue(tx.store, kind, id);
  await tx.done;
  queued();
}

export async function getOutbox(): Promise<OutboxItem[]> {
  return (await db()).getAllFromIndex('outbox', 'by-queued');
}

export interface RestrictionReportBackup {
  report: RestrictionReport;
  pending: boolean;
}

const reportKeys = () => IDBKeyRange.bound(RESTRICTION_REPORT_PREFIX, `${RESTRICTION_REPORT_PREFIX}\uffff`);

/** Read reports and their delivery state from the same snapshot. */
export async function getRestrictionReportBackup(): Promise<RestrictionReportBackup[]> {
  const tx = (await db()).transaction(['kv', 'outbox']);
  const [reports, pending] = await Promise.all([
    tx.objectStore('kv').getAll(reportKeys()) as Promise<RestrictionReport[]>,
    tx.objectStore('outbox').getAllKeys(reportKeys()),
  ]);
  await tx.done;
  const pendingKeys = new Set(pending);
  return reports.map((report) => ({ report, pending: pendingKeys.has(RESTRICTION_REPORT_PREFIX + report.id) }));
}

export async function countOutbox(): Promise<number> {
  return (await db()).count('outbox');
}

/** A row the server refused for good: never sent again by itself (review R10). */
export interface RefusedOutboxItem { key: string; kind: OutboxKind; id: string; error: string; attempts: number; queuedAt: number; superseded?: boolean }

/**
 * The queue as Settings shows it (review R10): rows still to send to `dest`, rows it refused (not
 * retried: they need reconciling), rows held for another server (review R03), refused or not, and
 * notice jobs waiting for the server they were issued on (`notices`: never moved or dropped here).
 */
export async function outboxSummary(dest: string): Promise<{ waiting: number; refused: RefusedOutboxItem[]; elsewhere: number; notices: number }> {
  let waiting = 0;
  let elsewhere = 0;
  let notices = 0;
  const refused: RefusedOutboxItem[] = [];
  for (const it of await (await db()).getAll('outbox')) {
    if (it.dest === OUTBOX_OWN && (it.owner ?? ownScope(it.kind, it.id) ?? dest) !== dest) notices++;
    else if (it.dest && it.dest !== OUTBOX_OWN && it.dest !== dest) elsewhere++;
    else if (it.rejected) refused.push({ key: it.key, kind: it.kind, id: it.id, error: it.lastError ?? 'Refused by the server.', attempts: it.attempts, queuedAt: it.queuedAt, ...(it.superseded ? { superseded: true } : {}) });
    else waiting++;
  }
  refused.sort((a, b) => a.queuedAt - b.queuedAt);
  return { waiting, refused, elsewhere, notices };
}

/** Remove a sent row, unless the record changed again after `queuedAt` was read; remember its server. */
export async function removeOutbox(key: string, queuedAt: number): Promise<void> {
  const tx = (await db()).transaction(['outbox', 'delivered'], 'readwrite');
  const cur = await tx.objectStore('outbox').get(key);
  if (cur && cur.queuedAt === queuedAt) {
    await tx.objectStore('outbox').delete(key);
    if (cur.dest && FOLLOWS_DELIVERY.has(cur.kind)) await tx.objectStore('delivered').put({ key, dest: cur.dest });
  }
  await tx.done;
  if (cur && cur.queuedAt === queuedAt && cur.dest && FOLLOWS_DELIVERY.has(cur.kind)) deliveredTo.set(key, cur.dest);
}

/**
 * Settings → held records (review R03): rows queued for another server, or held with none known.
 * `here`: the officer's choice to send them to the server connected now; `discard`: off the queue
 * (the records stay on this device). Returns how many rows changed.
 */
export async function releaseHeld(action: 'here' | 'discard', here: string = outboxChosen()): Promise<number> {
  if (action === 'here' && !here) return 0;
  const tx = (await db()).transaction('outbox', 'readwrite');
  let n = 0;
  for (const row of await tx.store.getAll()) {
    if (!row.dest || row.dest === here || row.dest === OUTBOX_OWN) continue;
    if (action === 'discard') await tx.store.delete(row.key);
    else await tx.store.put({ ...row, dest: here, rejected: false, attempts: 0, lastError: undefined, queuedAt: row.queuedAt + 1 });
    n++;
  }
  await tx.done;
  if (n && action === 'here') queued();
  return n;
}

/**
 * Settings → refused records (review R10): send the selected row again (`retry`), or take it off the
 * queue for good (`dismiss`: the record stays on the device). Only the row named changes.
 */
export async function resolveRefused(key: string, action: 'retry' | 'dismiss'): Promise<boolean> {
  const tx = (await db()).transaction('outbox', 'readwrite');
  const cur = await tx.store.get(key);
  const ok = !!cur?.rejected;
  if (cur && ok) {
    if (action === 'dismiss') await tx.store.delete(key);
    else await tx.store.put({ ...cur, rejected: false, superseded: undefined, attempts: 0, lastError: undefined, queuedAt: cur.queuedAt + 1 });
  }
  await tx.done;
  if (ok && action === 'retry') queued();
  return ok;
}

export async function markOutboxFailed(key: string, queuedAt: number, error: string, rejected = false, superseded = false): Promise<void> {
  const tx = (await db()).transaction('outbox', 'readwrite');
  const cur = await tx.store.get(key);
  if (cur && cur.queuedAt === queuedAt) await tx.store.put({ ...cur, attempts: cur.attempts + 1, lastError: error, rejected, ...(superseded ? { superseded } : { superseded: undefined }) });
  await tx.done;
}

/** Queue every scan, timing and hot-list event on the device (Settings → Send everything). */
export async function enqueueAll(): Promise<number> {
  const d = await db();
  const [scans, obs, events, flags, lists] = await Promise.all([d.getAllKeys('scans'), d.getAllKeys('observations'), d.getAllKeys('hotEvents'), d.getAllKeys('flags'), d.getAllKeys('lists')]);
  const tx = d.transaction('outbox', 'readwrite');
  // The officer's explicit choice: everything goes to the server connected now.
  const now = Date.now();
  for (const id of lists) await queue(tx.store, 'list', id, now, true);
  for (const id of scans) await queue(tx.store, 'scan', id, now, true);
  for (const id of obs) await queue(tx.store, 'observation', id, now, true);
  for (const id of events) await queue(tx.store, 'hotEvent', id, now, true);
  for (const id of flags) await queue(tx.store, 'flag', id, now, true);
  // Rows of any other kind held with no known server (from before 1.6.7) go too (review R03).
  for (const row of await tx.store.getAll()) if (row.dest === OUTBOX_HELD) await tx.store.put({ ...row, dest: SELF_SCOPED.has(row.kind) ? OUTBOX_OWN : outboxChosen() });
  await tx.done;
  return scans.length + obs.length + events.length + flags.length + lists.length;
}

/**
 * Several kv entries and one outbox row in a single transaction: all or nothing. The I-N signer
 * uses it so the chain head never advances past a statement that is not saved and queued.
 */
export async function putKvsAndQueue(entries: readonly [string, unknown][], queueItems?: QueueItem | readonly QueueItem[]): Promise<void> {
  const items = queueItems ? (Array.isArray(queueItems) ? queueItems : [queueItems]) : [];
  const tx = (await db()).transaction(['kv', 'outbox'], 'readwrite');
  for (const [key, value] of entries) await tx.objectStore('kv').put(value, key);
  for (const it of items) await queue(tx.objectStore('outbox'), it.kind, it.id, undefined, false, it.owner);
  await tx.done;
  if (items.length) queued();
}

export async function getKv<T>(key: string): Promise<T | undefined> {
  return (await (await db()).get('kv', key)) as T | undefined;
}

/** Every kv value whose key starts with `prefix`. */
export async function getKvsByPrefix<T>(prefix: string): Promise<T[]> {
  return (await (await db()).getAll('kv', IDBKeyRange.bound(prefix, `${prefix}\uffff`))) as T[];
}

/** Every kv entry whose key starts with `prefix`, with its key. */
export async function getKvEntriesByPrefix<T>(prefix: string): Promise<[string, T][]> {
  const d = await db();
  const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
  const [keys, values] = await Promise.all([d.getAllKeys('kv', range), d.getAll('kv', range)]);
  return keys.map((k, i) => [String(k), values[i] as T]);
}

/**
 * A notice job from before 1.6.7 whose server is now known (review R03): it waits for that server.
 * Unchanged when the row changed meanwhile.
 */
export async function setOutboxOwner(key: string, queuedAt: number, owner: string): Promise<void> {
  const tx = (await db()).transaction('outbox', 'readwrite');
  const cur = await tx.store.get(key);
  if (cur && cur.queuedAt === queuedAt && cur.dest === OUTBOX_OWN && !cur.owner) await tx.store.put({ ...cur, owner });
  await tx.done;
}

/** Owner 15/12/2026: official warnings listed per plate, `warning:<plate key>:<scan id>` (see PlateWarning). */
export const WARNING_KV = 'warning:';

/** The official warnings recorded for a plate (any list), oldest first. */
export async function getPlateWarnings(key: string): Promise<PlateWarning[]> {
  return (await getKvsByPrefix<PlateWarning>(`${WARNING_KV}${key}:`)).sort((a, b) => a.at - b.at);
}

export async function putKv(key: string, value: unknown): Promise<void> {
  await (await db()).put('kv', value, key);
}

export async function deleteKv(key: string): Promise<void> {
  await (await db()).delete('kv', key);
}

export async function getHotEventsForEntry(entryId: string): Promise<HotListEvent[]> {
  return (await (await db()).getAllFromIndex('hotEvents', 'by-entry', entryId)).sort((a, b) => b.at - a.at);
}

export async function getAllHotEvents(): Promise<HotListEvent[]> {
  return (await db()).getAll('hotEvents');
}

/* ───────────────────────────── Backup ───────────────────────────── */

export async function replaceAll(data: {
  lists: PlateList[];
  observations: Observation[];
  scans: ScanRecord[];
  /** Only when the backup includes the Dismissed list; otherwise dismissed captures are untouched. */
  dismissed?: DismissedCapture[];
  /** Only when the backup includes plate tags; otherwise tags on the device are untouched. */
  flags?: PlateFlag[];
  /** Only when the backup includes hot-list events; otherwise the device's log is untouched. */
  hotEvents?: HotListEvent[];
  restrictionReports?: RestrictionReportBackup[];
  merge: boolean;
}): Promise<void> {
  refuseReservedList(data.lists);
  const d = await db();
  const tx = d.transaction(['lists', 'scans', 'observations', 'dismissed', 'flags', 'hotEvents', 'kv', 'outbox', 'delivered'], 'readwrite');
  // Records the restore replaces lose where they went: a later change goes to the server connected then.
  const forgotten: string[] = [];
  const jobs = await tx.objectStore('outbox').getAll();
  const guard = await protection(await evidenceRows(tx.objectStore('scans')), await tx.objectStore('observations').getAll(), jobs, tx.objectStore('kv'));
  if (guard.connected && data.merge) {
    const pending = new Set(jobs.map(j => j.key));
    if (data.flags?.some(f => pending.has('flag:' + f.key)) ||
        data.hotEvents?.some(e => pending.has('hotEvent:' + e.id)) ||
        data.lists.some(l => pending.has('list:' + l.id))) throw new Error(protectedMessage);
  }
  if (!data.merge && (guard.scans.size || guard.observations.size || (guard.connected && jobs.length))) throw new Error(protectedMessage);
  if (data.merge && (data.scans.some(s => guard.scans.has(s.id) || (s.observationId && guard.observations.has(s.observationId))) ||
    data.observations.some(o => guard.observations.has(o.id)))) throw new Error(protectedMessage);
  try {
    if (!data.merge) {
      for (const job of jobs) if (['scan', 'observation', 'list'].includes(job.kind) ||
        (data.flags && job.kind === 'flag') || (data.hotEvents && job.kind === 'hotEvent')) await tx.objectStore('outbox').delete(job.key);
    }
    if (data.merge && !guard.connected) {
      // An archive must not inherit the queue entry of an overwritten local row.
      const archiveJobs = [
        ...data.scans.map(s => 'scan:' + s.id), ...data.observations.map(o => 'observation:' + o.id),
        ...(data.hotEvents ?? []).map(e => 'hotEvent:' + e.id), ...(data.flags ?? []).map(f => 'flag:' + f.key),
      ];
      for (const key of archiveJobs) await tx.objectStore('outbox').delete(key);
    }
    if (data.restrictionReports) {
      const reports = tx.objectStore('kv');
      const outbox = tx.objectStore('outbox');
      if (!data.merge) {
        const stillPending = new Set(data.restrictionReports.filter((row) => row.pending).map(({ report }) => RESTRICTION_REPORT_PREFIX + report.id));
        for (const key of await outbox.getAllKeys(reportKeys())) {
          if (!stillPending.has(key)) await outbox.delete(key);
        }
        for (const key of await reports.getAllKeys(reportKeys())) await reports.delete(key);
      }
      for (const { report, pending } of data.restrictionReports) {
        const key = RESTRICTION_REPORT_PREFIX + report.id;
        if (data.merge && await reports.getKey(key)) continue;
        await reports.put(report, key);
        if (pending) await queue(outbox, 'restrictionReport', report.id, Date.now(), true);
      }
    }
    if (data.hotEvents) {
      if (!data.merge) await tx.objectStore('hotEvents').clear();
      for (const e of data.hotEvents) await tx.objectStore('hotEvents').put(e);
    }
    if (data.flags) {
      if (!data.merge) await tx.objectStore('flags').clear();
      for (const f of data.flags) await tx.objectStore('flags').put(f);
    }
    if (!data.merge) {
      const sentTo = tx.objectStore('delivered');
      for (const prefix of ['scan:', 'observation:', ...(data.hotEvents ? ['hotEvent:'] : [])]) {
        for (const key of await sentTo.getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`))) {
          await sentTo.delete(key);
          forgotten.push(String(key));
        }
      }
      await tx.objectStore('lists').clear();
      await tx.objectStore('scans').clear();
      await tx.objectStore('observations').clear();
      if (data.dismissed) await tx.objectStore('dismissed').clear();
    }
    for (const x of data.dismissed ?? []) await tx.objectStore('dismissed').put(x);
    // WS5: the restore may drop or roll back lists and tags the backend holds, and lists that do not go
    // up (system lists in EnforcementMAPS mode) would stay that way: the next sync fetches every list,
    // and every tag and tag removal, again.
    const prefixes = [
      ...(!data.merge || data.lists.length ? [LIST_CURSOR_PREFIX] : []),
      ...(data.flags ? TAG_CURSOR_NAMES.map((name) => `${name}:`) : []),
    ];
    for (const prefix of prefixes) {
      const kv = tx.objectStore('kv');
      for (const key of await kv.getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`))) await kv.delete(key);
    }
    for (const l of data.lists) {
      await tx.objectStore('lists').put(l);
      // WS5: restored lists go to the backend too (last edit wins there, by each list's updatedAt).
      await queue(tx.objectStore('outbox'), 'list', l.id, Date.now(), true);
    }
    for (const o of data.observations) await tx.objectStore('observations').put(o);
    for (const s of data.scans) await tx.objectStore('scans').put(s);
    await tx.done;
    for (const key of forgotten) deliveredTo.delete(key);
  } catch (error) {
    try { tx.abort(); } catch { /* already aborted */ }
    await tx.done.catch(() => undefined);
    throw error;
  }
  if (data.lists.length || data.restrictionReports?.some((row) => row.pending)) queued();
}
