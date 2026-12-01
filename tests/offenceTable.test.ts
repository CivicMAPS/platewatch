import { afterEach, describe, expect, it } from 'vitest';
import { OFFENCE_LABEL, offenceLabel, setCouncilOffenceLabels } from '../src/lib/offence';
import { loadOffenceTable } from '../src/lib/offenceTable';

// Node test environment: a minimal window and localStorage.
const store = new Map<string, string>();
const g = globalThis as unknown as { window: { EnforcementMAPS?: unknown }; localStorage: Pick<Storage, 'getItem' | 'setItem'> };
g.window = {};
g.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) };
const window = g.window;
type W = { EnforcementMAPS?: unknown };
afterEach(() => {
  delete (window as W).EnforcementMAPS;
  store.clear();
  setCouncilOffenceLabels([]);
});

describe('offence table loader (OQ30-8)', () => {
  it('uses the host table and keeps it for offline starts', async () => {
    (window as W).EnforcementMAPS = { offenceTable: async () => [{ code: '701', label: 'Council 701' }] };
    await loadOffenceTable();
    expect(offenceLabel('701')).toBe('Council 701');
    setCouncilOffenceLabels([]);
    (window as W).EnforcementMAPS = { offenceTable: async () => { throw new Error('offline'); } };
    await loadOffenceTable();
    expect(offenceLabel('701')).toBe('Council 701');
  });

  it('no host and no cache: built-in labels', async () => {
    await loadOffenceTable();
    expect(offenceLabel('701')).toBe(OFFENCE_LABEL['701']);
  });
});
