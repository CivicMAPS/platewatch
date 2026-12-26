/** Council in use (owner 26/12/2026): what choosing a council, or Automatic, shows and hides. */
import { describe, expect, it } from 'vitest';
import { councilArea, councilCount, councilTracker, councilWarning, inCouncil, shownCouncil } from '../src/lib/councilFilter';
import type { KerbList } from '../src/lib/segmentPosition';
import type { PlateList } from '../src/lib/types';

const kerb = (id: string, displayId?: string) => ({ id, type: 'timed', name: id, displayId, segment: {}, restrictions: [] }) as unknown as KerbList;
const com = kerb('m', 'com-1'), copp = kerb('p', 'copp-1'), own = kerb('own');
const permits = (id: string, ...codes: string[]) => ({ id, type: 'allow', name: id, entries: codes.map((code) => ({ council: { code } })) }) as unknown as PlateList;
const hot = { id: 'hot', type: 'hot', name: 'Hot', entries: [] } as unknown as PlateList;

describe('inCouncil', () => {
  it('keeps the chosen council\'s kerbs, permit zones and permits', () => {
    const zone = { id: 'z', type: 'permit_zone', councilCode: 'COPP' } as unknown as PlateList;
    expect([com, copp, zone, permits('a', 'copp'), permits('b', 'com'), permits('both', 'com', 'copp')].filter((l) => inCouncil(l, 'copp', 'com')).map((l) => l.id)).toEqual(['p', 'z', 'a', 'both']);
  });
  it('only hot lists cross between councils (owner 26/12/2026)', () => {
    expect([com, copp, own, hot, permits('a', 'com')].filter((l) => inCouncil(l, 'copp', 'com') && inCouncil(l, 'com', 'com')).map((l) => l.id)).toEqual(['hot']);
  });
  it('a list that names no council, or none PlateWatch knows, belongs to the handset\'s registered council', () => {
    const unnamed = [own, permits('none'), kerb('seg', 'seg-12')];
    expect(unnamed.every((l) => inCouncil(l, 'com', 'com'))).toBe(true);
    expect(unnamed.some((l) => inCouncil(l, 'copp', 'com'))).toBe(false);
  });
  it('keeps everything when no council applies', () => {
    expect([com, copp, hot].every((l) => inCouncil(l, '', 'com'))).toBe(true);
  });
  it('counts the council\'s own lists, without the shared hot lists', () => {
    expect(councilCount([com, copp, own, hot, permits('a', 'copp')], 'copp', 'com')).toBe(2);
    expect(councilCount([com, copp, own, hot], 'com', 'com')).toBe(2);
  });
});

describe('Automatic follows GPS', () => {
  const at: Record<string, { lat: number; lng: number }[]> = { m: [{ lat: -37.8, lng: 144.9 }], p: [{ lat: -37.81, lng: 144.9 }] };
  const points = (l: KerbList) => at[l.id] ?? null;
  const fix = (latitude: number, accuracy = 5) => ({ latitude, longitude: 144.9, accuracy });
  it('is the council of the nearest kerb, and switches once clearly across the boundary', () => {
    const track = councilTracker();
    expect(track([com, copp, own], points, fix(-37.801))).toBe('com');
    expect(track([com, copp, own], points, fix(-37.80505))).toBe('com'); // 11 m nearer the other: too close to call
    expect(track([com, copp, own], points, fix(-37.809))).toBe('copp');
  });
  it('keeps the last council while GPS is lost or poor, and says nothing before the first fix', () => {
    const track = councilTracker();
    expect(track([com, copp], points, null)).toBe('');
    expect(track([com, copp], points, fix(-37.809))).toBe('copp');
    expect(track([com, copp], points, null)).toBe('copp');
    expect(track([com, copp], points, fix(-37.8, 400))).toBe('copp');
  });
  it('is no council far from every kerb', () => {
    expect(councilTracker()([com, copp], points, fix(-38.5))).toBe('');
  });
  it('sees lists that changed without the handset moving', () => {
    const track = councilTracker();
    expect(track([com], points, fix(-37.809))).toBe('com');
    expect(track([copp], points, fix(-37.809))).toBe('copp');
  });
});

describe('shownCouncil', () => {
  it('the choice wins over GPS; "All councils" lifts both', () => {
    expect(shownCouncil('com', 'copp', false)).toBe('com');
    expect(shownCouncil('', 'copp', false)).toBe('copp');
    expect(shownCouncil('com', 'copp', true)).toBe('');
  });
});

describe('councilArea: where the map moves when a council is chosen', () => {
  const seg = (lat: number) => ({ points: [{ lat, lng: 144.9 }, { lat: lat + 0.001, lng: 144.9 }] });
  const segs = [seg(-37.86), seg(-37.861), seg(-37.99)];
  it('a kerb in the middle of the council, not an outlier', () => {
    expect(councilArea(segs, { lat: -37.8, lng: 144.9 })!.lat).toBeCloseTo(-37.86, 2);
    expect(councilArea(segs, null)).not.toBeNull();
  });
  it('stays with the handset when it is already there, or the council has no mapped kerb', () => {
    expect(councilArea(segs, { lat: -37.8605, lng: 144.9 })).toBeNull();
    expect(councilArea([], null)).toBeNull();
  });
});

describe('councilWarning: a notice goes out under the handset\'s registered council', () => {
  it('warns when the scanned kerb is another council\'s', () => {
    expect(councilWarning('com', copp, '')).toEqual({ issuing: 'com', inUse: 'copp' });
    expect(councilWarning('copp', copp, 'com')).toBeNull();
  });
  it('goes by the council chosen when the list names none', () => {
    expect(councilWarning('com', own, 'copp')).toEqual({ issuing: 'com', inUse: 'copp' });
    expect(councilWarning('com', undefined, 'copp')).toEqual({ issuing: 'com', inUse: 'copp' });
    expect(councilWarning('com', own, '')).toBeNull();
  });
});
