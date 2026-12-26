/**
 * Shared hot lists (owner 26/12/2026): a handset is also given the hot lists of every other context on
 * this server. They are read from each context's own schema when asked for, so an edit or deletion
 * reaches every council at its handsets' next sync and no copy is kept.
 *
 * Only what the owner named crosses: plate, vehicle, risk level, risk tags, alert message and reporting council.
 * Fields are picked one by one, so a field added to an entry later stays private until chosen here.
 *
 * Authorship (owner 26/12/2026): only the council that wrote an entry edits or deletes it, so nothing here
 * writes to another context. Another council's edit is its own version, kept in its own list
 * (`POST /api/console/hot-lists/branch`, server/lists.ts), which it alone edits and deletes.
 */
import { createHash } from 'node:crypto';
import type { SharedHotGroup } from '../src/lib/sharedHotLists';
import { isValidPlate, normalisePlate, plateKey } from '../src/lib/plate';
import { RISK_TAGS, type HotEntry, type RiskLevel } from '../src/lib/types';
import type { Db } from './db';
import type { Ctx, Router } from './http';
import type { ListMode } from './lists';

/** Another context whose hot lists are shared. */
export interface HotListSource { contextId: string; council: string; db: Db; mode: ListMode }

/** Changed when what is shared changes, so handsets fetch it again. */
const FORMAT = 2;
const RISK_LEVELS: readonly string[] = ['caution', 'high', 'extreme'];
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function sharedEntry(contextId: string, listId: string, raw: unknown): HotEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  const plate = normalisePlate(text(e.plate, 40));
  if (!isValidPlate(plate)) return null;
  const alertMessage = text(e.alertMessage, 300);
  return {
    // Its own id: two councils may hold the same imported entry, and each must alert.
    id: `sh-${sha(JSON.stringify([contextId, listId, e.id, plate])).slice(0, 32)}`,
    plate, key: plateKey(plate), risks: Array.isArray(e.risks) ? RISK_TAGS.filter((t) => (e.risks as unknown[]).includes(t)) : [],
    riskLevel: (RISK_LEVELS.includes(e.riskLevel as string) ? e.riskLevel : 'caution') as RiskLevel,
    registrationType: text(e.registrationType, 40), make: text(e.make, 100), bodyType: text(e.bodyType, 40), colour: text(e.colour, 100),
    notes: '', ...(alertMessage ? { alertMessage } : {}), addedAt: 0,
  };
}

/** Officers' own lists stay theirs in EnforcementMAPS mode; in development every list is everyone's. */
const LIVE = "type = 'hot' and deleted_at is null and body is not null and ($1 or source = 'system')";

export async function sharedHotLists(sources: readonly HotListSource[], known: string): Promise<{ rev: string; groups?: SharedHotGroup[] }> {
  const marks = await Promise.all(sources.map(async (s) => {
    const { rows } = await s.db.query<{ mark: string | null }>(`select md5(string_agg(id || ':' || change_no, ',' order by id)) as mark from lists where ${LIVE}`, [s.mode === 'development']);
    return [s.contextId, s.council, rows[0]?.mark ?? ''];
  }));
  const rev = sha(JSON.stringify([FORMAT, marks])).slice(0, 32);
  if (rev === known) return { rev };
  const byCouncil = new Map<string, HotEntry[]>();
  for (const s of sources) {
    const { rows } = await s.db.query<{ id: string; entries: unknown }>(`select id, body->'entries' as entries from lists where ${LIVE} order by id`, [s.mode === 'development']);
    const mine = byCouncil.get(s.council) ?? [];
    for (const r of rows) for (const raw of Array.isArray(r.entries) ? r.entries : []) {
      const e = sharedEntry(s.contextId, r.id, raw);
      if (e) mine.push(e);
    }
    if (mine.length) byCouncil.set(s.council, mine);
  }
  return { rev, groups: [...byCouncil].map(([council, entries]) => ({ council, entries })) };
}

export function registerSharedHotLists(r: Router, sources: (() => readonly HotListSource[]) | undefined, needDevice: (c: Ctx) => Promise<string>): void {
  /** Other councils' hot lists; `groups` is left out when the handset already holds `rev`. */
  r.on('GET', '/api/hot-lists/shared', async (c) => {
    await needDevice(c);
    return sharedHotLists(sources?.() ?? [], c.url.searchParams.get('rev') ?? '');
  });
}
