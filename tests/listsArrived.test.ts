/** Owner 31/12/2026: lists changed from the console give one message per sync, on every handset. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeDb, getList, putList } from '../src/lib/db';
import { holdSync, installBackend, onListsArrived, syncNow, type ListsArrived } from '../src/lib/backend';
import { DEFAULT_SETTINGS, type PlateList } from '../src/lib/types';
import { timed } from './fixtures';

const URL_ = 'https://lists.example';
let pages: { lists: unknown[]; cursor: number; more: boolean }[];
let heard: ListsArrived[];
const wire = (list: PlateList) => ({ id: list.id, deleted: false, updatedAt: list.updatedAt, list });
const gone = (id: string, updatedAt: number) => ({ id, deleted: true, updatedAt });

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
  installBackend(() => ({ ...DEFAULT_SETTINGS, backendUrl: URL_, backendToken: 'dev-token', officerNumber: '4471' }));
  holdSync(false);
  heard = [];
  pages = [];
  onListsArrived((a) => heard.push(a));
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const path = input.slice(URL_.length);
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
    if (path === '/api/health') return json({ ok: true, council: 'test', version: '1' });
    if (path === '/api/devices/register') return json({ keyId: 'k1', status: 'approved', council: 'test' });
    if (path.startsWith('/api/updates')) return json({ cursor: 0, infringements: [] });
    if (path.startsWith('/api/tags/removals')) return json({ removals: [], receiptCursor: 0 });
    if (path.startsWith('/api/tags?')) return json({ tags: [], cursor: 0, more: false });
    if (path.startsWith('/api/lists?')) {
      const page = pages.shift() ?? { lists: [], cursor: 0, more: false };
      return page.cursor < 0 ? json({ error: 'down', message: 'down' }, 503) : json(page);
    }
    return json({});
  }));
});
afterEach(() => vi.unstubAllGlobals());

const a = (patch: Partial<PlateList> = {}) => timed({ id: 'a', name: 'Acland Street', updatedAt: 100, ...patch } as never);
const b = (patch: Partial<PlateList> = {}) => timed({ id: 'b', name: 'Barkly Street', updatedAt: 100, ...patch } as never);

it('one message per sync, over every page, and none when nothing changed', async () => {
  pages = [{ lists: [wire(a())], cursor: 1, more: true }, { lists: [wire(b())], cursor: 2, more: false }];
  await syncNow();
  expect(heard).toEqual([{ first: true, lists: [{ id: 'a', name: 'Acland Street' }, { id: 'b', name: 'Barkly Street' }] }]);
  await syncNow();
  expect(heard).toHaveLength(1);
  pages = [{ lists: [wire(a({ name: 'Acland Street east', updatedAt: 200 }))], cursor: 3, more: false }];
  await syncNow();
  expect(heard[1]).toEqual({ first: false, lists: [{ id: 'a', name: 'Acland Street east' }] });
});

it('this handset\'s own edit coming back is not news, and a deleted list is not named', async () => {
  await putList(a());
  const mine = (await getList('a'))!;
  pages = [{ lists: [wire(mine), wire(b()), gone('b', 300)], cursor: 5, more: false }];
  await syncNow();
  expect(heard).toEqual([]);
});

it('lists already taken are announced when a later page fails', async () => {
  pages = [{ lists: [wire(a())], cursor: 1, more: true }, { lists: [], cursor: -1, more: false }];
  await syncNow();
  expect(heard.map((h) => h.lists.map((l) => l.id))).toEqual([['a']]);
});
