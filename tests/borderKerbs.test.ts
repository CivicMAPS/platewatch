import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BACKUP_SCHEMA, parseBackup } from '../src/lib/backup';
import { ARMSTRONG_STREET, borderStreetKerbs } from '../src/lib/borderKerbs';
import { findPermits } from '../src/lib/engine';
import type { AllowList, PlateList, TimedList } from '../src/lib/types';
import { allow, at, timed } from './fixtures';

// Made-up lists in the shape of the council's (no real plates or permit numbers).
const kerb = (id: string, street: string, rpa: string, side: 'east' | 'west'): TimedList =>
  timed({ id, name: `${street} ${side}`, externalId: `copp-${id}:${side}:all`, displayId: `copp-${id}`, rpa, allowListIds: [], segment: { street, fromStreet: 'A Street', toStreet: 'B Street', side, suburb: 'Middle Park' } });
const permitList = (id: string, name: string): AllowList => ({ ...allow([]), id, name });
const lists = (): PlateList[] => [
  kerb('a1', 'Armstrong Street', '23', 'east'), kerb('a2', 'Armstrong St', '24', 'west'), kerb('n1', 'Nimmo Street', '24', 'west'),
  permitList('p23', 'COPP-RPA-23'), permitList('p23b', 'COPP-RPA-23B'), permitList('p24', 'COPP-RPA-24'), permitList('p24b', 'COPP-RPA-24B'),
];

describe('WS7: the Armstrong St republish', () => {
  it('only the street\'s kerbs, IDs kept, other areas added, the four permit lists linked', () => {
    const r = borderStreetKerbs(lists(), ARMSTRONG_STREET);
    expect(r.problems).toEqual([]);
    expect(r.kerbs.map((k) => [k.id, k.externalId, k.rpa, k.acceptedAreas, k.allowListIds])).toEqual([
      ['a1', 'copp-a1:east:all', '23', ['24', '23B', '24B'], ['p23', 'p23b', 'p24', 'p24b']],
      ['a2', 'copp-a2:west:all', '24', ['23', '23B', '24B'], ['p23', 'p23b', 'p24', 'p24b']],
    ]);
  });
  it('an onboarded kerb (linking ID in its external ID) is found by its display ID (Codex P2 on #126)', () => {
    const onboarded = { ...kerb('a4', 'Armstrong Street', '23', 'east'), externalId: '482771930-a4:east:all', displayId: 'copp-a4' };
    const noDisplay = { ...kerb('a5', 'Armstrong Street', '24', 'west'), displayId: undefined };
    expect(borderStreetKerbs([...lists(), onboarded, noDisplay], ARMSTRONG_STREET).kerbs.map((k) => k.id)).toEqual(['a1', 'a2', 'a4', 'a5']);
  });
  it('stops on a missing or doubled permit list, or a kerb of another area', () => {
    const ls = lists().filter((l) => l.id !== 'p24b');
    ls.push(permitList('p23x', 'copp-rpa-23 '), kerb('a3', 'Armstrong Street', '25', 'east'));
    expect(borderStreetKerbs(ls, ARMSTRONG_STREET).problems).toEqual([
      'Permit list COPP-RPA-23: 2 lists have this name; merge them first.',
      'Permit list COPP-RPA-24B: not found.',
      'copp-a3: RPA "25" is not one of 23, 24.',
    ]);
  });
  it('the script writes a file that restores with the same kerbs, and a border permit then applies on both sides', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ws7-'));
    const input = join(dir, 'lists.json'), output = join(dir, 'out.json');
    writeFileSync(input, JSON.stringify({ schema: BACKUP_SCHEMA, version: 1, lists: lists(), observations: [], scans: [] }));
    const log = execFileSync('npm', ['run', '-s', 'border:kerbs', '--', output, input, '--expect', '2'], { encoding: 'utf8' });
    expect(log).toContain('2 kerbs on Armstrong Street');
    const back = parseBackup(readFileSync(output, 'utf8')).lists as TimedList[];
    expect(back.map((l) => l.id)).toEqual(['a1', 'a2']);
    const border = allow(['BRD001']);
    Object.assign(border.entries[0]!, { permitNo: 'PKCB/09999/2026', rpa: '23B', council: { code: 'copp' }, validFrom: '2026-01-01', validTo: '2026-12-31' });
    for (const l of back) expect(findPermits('BRD001', l, [border], at(2026, 12, 21, 10, 0))[0]?.scope).toBe('applies');
    expect(() => execFileSync('npm', ['run', '-s', 'border:kerbs', '--', output, input], { encoding: 'utf8', stdio: 'pipe' })).toThrow(/expected 17/);
  });
});
