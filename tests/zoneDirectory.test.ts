import { it, expect } from 'vitest';
import { zoneDirectory } from '../src/lib/zoneDirectory';
import type { ZoneFeature } from '../src/lib/geometryImport';

const zones = [{ properties: { zoneId: 'copp-patrol-10' } }] as ZoneFeature[];
const item = { zoneId: 'copp-patrol-10', colour: '#1a7a6d', streets: ['Test St'], lanes: [],
  boundaries: [{ compass: 'N', street: 'Boundary St', between: 'First to Second', included: false }] };
const file = { version: 1, council: 'copp', source: 'sample', zones: [item] };

it('keeps an excluded boundary distinct from missing information', () => {
  expect(zoneDirectory(file, 'copp', 'sample', zones).get(item.zoneId)).toEqual(item);
});
it('rejects unrelated, duplicate or malformed directories as a whole', () => {
  for (const bad of [{ council: 'com' }, { source: 'old' }, { zones: [item, item] }, { zones: [{ ...item, lanes: [null] }] },
    { zones: [{ ...item, zoneId: 'unknown' }] }, { zones: [{ ...item, boundaries: [{}] }] }]) {
    expect(zoneDirectory({ ...file, ...bad }, 'copp', 'sample', zones).size).toBe(0);
  }
});
