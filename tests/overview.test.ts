/** PR 158 review: an officer's one-day list leaves an overview that is still open after midnight. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeDb, putList } from '../src/lib/db';
import { setBackendListMode } from '../src/lib/listPolicy';
import { getScanPick, setScanPick } from '../src/lib/scanTarget';
import { localDateString } from '../src/lib/time';
import type { App } from '../src/ui/app';
import { overviewView } from '../src/ui/views/overview';
import { timed } from './fixtures';

const TODAY = new Date(2026, 11, 24, 23, 50).getTime();
const HOUR = 3_600_000;
const flushed = () => new Promise((r) => setTimeout(r, 60));

/** The markup of a template with its values, and the click handler of the element with `testid`. */
function read(t: unknown): string {
  if (Array.isArray(t)) return t.map(read).join('');
  if (t && typeof t === 'object' && 'strings' in t) {
    const { strings, values } = t as { strings: readonly string[]; values: unknown[] };
    return strings.map((s, i) => s + (i < values.length ? read(values[i]) : '')).join('');
  }
  return typeof t === 'string' || typeof t === 'number' ? String(t) : '';
}
function clicker(t: unknown, testid: string): (() => void) | undefined {
  if (Array.isArray(t)) return t.map((x) => clicker(x, testid)).find(Boolean);
  if (!t || typeof t !== 'object' || !('strings' in t)) return undefined;
  const { strings, values } = t as { strings: readonly string[]; values: unknown[] };
  const at = strings.findIndex((s) => s.includes(`data-testid="${testid}"`));
  if (at >= 0) for (let i = at; i < values.length; i++) if (typeof values[i] === 'function') return values[i] as () => void;
  return clicker(values, testid);
}

let onVisible: (() => void) | undefined;
let clock = TODAY;
const app = { update: vi.fn(), navigate: vi.fn(), toast: vi.fn(), settings: { accuracyWarnMetres: 25, officerNumber: '' } };
let view: ReturnType<typeof overviewView>;

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res) => { indexedDB.deleteDatabase('platewatch').onsuccess = () => res(); });
  clock = TODAY;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: (_: string, f: () => void) => { onVisible = f; }, removeEventListener: () => { onVisible = undefined; } });
  setBackendListMode('enforcementmaps');
  await putList({ ...timed(), id: 'day', source: { origin: 'officer', serviceDay: localDateString(TODAY) } });
  setScanPick({ kind: 'list', id: 'day' });
  vi.clearAllMocks();
  view = overviewView({}, app as unknown as App);
  await view.mount!();
});
afterEach(() => {
  view.unmount?.();
  setBackendListMode(undefined);
  setScanPick(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('scans the list on its day', () => {
  expect(read(view.render())).toContain('Chosen list');
  clicker(view.render(), 'overview-scan')!();
  expect(app.navigate).toHaveBeenCalledWith('/scan/day?from=home');
});

it('drops the list and its pick on resume after midnight', async () => {
  clock = TODAY + HOUR;
  onVisible!();
  await flushed();
  expect(read(view.render())).toContain('No lists yet');
  expect(getScanPick()).toBeNull();
});

it('refuses a tap on Scan made before the refresh', async () => {
  const tap = clicker(view.render(), 'overview-scan')!;
  clock = TODAY + HOUR;
  tap();
  await flushed();
  expect(app.navigate).not.toHaveBeenCalled();
  expect(read(view.render())).not.toContain('Chosen list');
  expect(getScanPick()).toBeNull();
});
