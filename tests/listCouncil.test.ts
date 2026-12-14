/** Which council a list belongs to (src/lib/listCouncil.ts): the rule behind the console's council guard. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { foreignLists, listCouncils, normaliseCouncil } from '../src/lib/listCouncil';

const timed = (displayId?: string, externalId?: string) => ({ id: 't', name: 'Kerb', type: 'timed', displayId, externalId });

describe('listCouncils', () => {
  it('timed kerbs: the display ID prefix, else a known extent ID prefix', () => {
    expect(listCouncils(timed('copp-230493'))).toEqual(['copp']);
    expect(listCouncils(timed('com-20567'))).toEqual(['com']);
    expect(listCouncils(timed(undefined, 'mbcc-shepherd-st:east:all'))).toEqual(['mbcc']);
    // Extent IDs with an unknown prefix name no council: officers' own lists use free text there.
    expect(listCouncils(timed(undefined, 'ashworth-st:north'))).toEqual([]);
    expect(listCouncils(timed())).toEqual([]);
  });

  it('permit zones: the council code, else the extent ID', () => {
    expect(listCouncils({ type: 'permit_zone', councilCode: 'COPP' })).toEqual(['copp']);
    expect(listCouncils({ type: 'permit_zone', externalId: 'copp-rpa-25' })).toEqual(['copp']);
    expect(listCouncils({ type: 'permit_zone' })).toEqual([]);
  });

  it('allow lists: every permit\'s council, with old spellings normalised', () => {
    const allow = { type: 'allow', entries: [{ council: { code: 'copp' } }, { council: { code: 'Stonnington' } }, { council: {} }, null] };
    expect(listCouncils(allow).sort()).toEqual(['copp', 'cos']);
    expect(normaliseCouncil(' Melbourne ')).toBe('com');
  });

  it('hot lists name no council', () => {
    expect(listCouncils({ type: 'hot', displayId: 'copp-1', entries: [{ council: { code: 'copp' } }] })).toEqual([]);
  });
});

describe('foreignLists', () => {
  it('names only lists for another council; unmarked lists pass', () => {
    const lists = [
      { ...timed('copp-1'), id: 'a', name: 'CoPP kerb' },
      { ...timed('com-2'), id: 'b' },
      { ...timed(), id: 'c' },
      { type: 'allow', id: 'd', name: 'Mixed permits', entries: [{ council: { code: 'copp' } }, { council: { code: 'com' } }] },
    ];
    expect(foreignLists(lists, 'com')).toEqual([
      { id: 'a', name: 'CoPP kerb', councils: ['copp'] },
      { id: 'd', name: 'Mixed permits', councils: ['copp', 'com'] },
    ]);
    expect(foreignLists(lists, 'copp').map((l) => l.id)).toEqual(['b', 'd']);
  });

  it('a council not in the known list still counts as its own', () => {
    expect(foreignLists([{ type: 'timed', id: 'x', externalId: 'gle-12:north:all' }], 'gle')).toEqual([]);
  });

  it('the CoPP dev seed: its kerbs pass in a CoPP context and are refused in a CoM one', () => {
    const seed = JSON.parse(readFileSync(new URL('../datasets/dev-seed/platewatch-dev-seed.backup.json', import.meta.url), 'utf8')) as { lists: unknown[] };
    const kerbs = seed.lists.filter((l) => (l as { type: string }).type === 'timed');
    expect(kerbs.length).toBeGreaterThan(400);
    expect(foreignLists(kerbs, 'copp')).toEqual([]);
    expect(foreignLists(kerbs, 'com')).toHaveLength(kerbs.length);
  });
});
