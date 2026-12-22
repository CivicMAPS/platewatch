import { describe, expect, it } from 'vitest';
import {
  agoText, byZone, clusterDots, hitsToday, mapItems, openAlerts, readPrefs, tilesOf, worldPx, writePrefs, type DashOfficer, type Hit,
} from '../console-app/src/features/dashboard/dashboardLogic';
import type { Alert } from '../console-app/src/features/live/alertModel';

const NOW = Date.parse('2026-12-20T10:00:00+11:00');
const min = (n: number) => NOW - n * 60_000;
const officer = (officerNumber: string, o: Partial<DashOfficer> = {}): DashOfficer =>
  ({ officerNumber, code: 'code2', patrolArea: null, position: { lat: -37.8, lng: 144.9, at: min(2) }, ...o });
const alert = (id: string, o: Partial<Alert> = {}): Alert =>
  ({ id, kind: 'code1', status: 'active', raisedAt: min(3), officerNumber: '5123', forMe: true, location: { lat: -37.9, lng: 145, at: min(1) }, ...o });
const hit = (id: string, o: Partial<Hit> = {}): Hit => ({ id, at: min(30), plate: 'ZQT418', officerNumber: '6020', location: { lat: -37.7, lng: 144.8 }, ...o });

describe('dashboard map items', () => {
  it('shows officers by number, Code 26 apart, and leaves out those with no position', () => {
    const items = mapItems([officer('4471'), officer('6644', { code: 'code26' }), officer('7318', { position: null })], [], [], NOW);
    expect(items.map((i) => [i.id, i.kind, i.label])).toEqual([['o:4471', 'officer', '4471'], ['o:6644', 'code26', '6644']]);
  });

  it('fades a position over 15 minutes old', () => {
    const items = mapItems([officer('1', { position: { lat: 0, lng: 0, at: min(14) } }), officer('2', { position: { lat: 0, lng: 0, at: min(16) } })], [], [], NOW);
    expect(items.map((i) => i.old)).toEqual([false, true]);
  });

  it('shows an officer with an open alert once, as the alert, at the latest position known', () => {
    const later = { lat: -37.85, lng: 144.95, at: NOW };
    expect(mapItems([officer('5123', { position: later })], [alert('a')], [], NOW)).toMatchObject([{ id: 'o:5123', kind: 'code1', label: 'CODE 1 · 5123', lat: -37.85 }]);
    expect(mapItems([officer('5123')], [alert('a')], [], NOW)).toMatchObject([{ kind: 'code1', lat: -37.9 }]);
  });

  it('puts a Code 1 before the same officer\'s soft Code 1', () => {
    const open = openAlerts([alert('s', { kind: 'soft_code1', raisedAt: NOW }), alert('c'), alert('x', { status: 'cleared' })]);
    expect(open.map((a) => a.id)).toEqual(['c', 's']);
    expect(mapItems([], open, [], NOW).map((i) => i.kind)).toEqual(['code1']);
  });

  it('keeps the officer\'s own marker when their alert has no position at all', () => {
    expect(mapItems([officer('5123', { position: null })], [alert('a', { location: null })], [], NOW)).toEqual([]);
    expect(mapItems([officer('5123')], [alert('a', { location: null })], [], NOW)).toMatchObject([{ kind: 'code1', lat: -37.8 }]);
  });

  it('marks located hits', () => {
    expect(mapItems([], [], [hit('h1'), hit('h2', { location: null })], NOW)).toMatchObject([{ id: 'h:h1', kind: 'hit' }]);
  });
});

describe('dashboard panel', () => {
  it('keeps only the council day\'s hits', () => {
    const hits = [hit('today', { at: Date.parse('2026-12-20T00:01:00+11:00') }), hit('before', { at: Date.parse('2026-12-19T23:59:00+11:00') })];
    expect(hitsToday(hits, NOW, 'Australia/Melbourne').map((h) => h.id)).toEqual(['today']);
  });

  it('groups officers by patrol area, in order, unassigned last', () => {
    const zone = (value: string) => ({ type: 'patrol_zone' as const, value });
    const groups = byZone([officer('1'), officer('2', { patrolArea: zone('10') }), officer('3', { patrolArea: zone('9') }), officer('4', { patrolArea: zone('9') })]);
    expect(groups.map((g) => [g.label, g.officers.map((o) => o.officerNumber)])).toEqual([['Zone 9', ['3', '4']], ['Zone 10', ['2']], ['Unassigned', ['1']]]);
  });

  it('has five tiles, amber only for work waiting, warnings counted with the notices', () => {
    const tiles = tilesOf({ onDuty: 6, sightings: 412, infringements: 21, warnings: 2, toPost: 4, openReviews: 0 });
    expect(tiles.map((t) => [t.label, t.n, t.amber, t.to])).toEqual([
      ['On duty', 6, false, '/duty'], ['Sightings today', 412, false, '/sightings?today=1'], ['Infringements today', 23, false, '/infringements?today=1'],
      ['To post', 4, true, '/posting'], ['Open reviews', 0, false, '/reviews'],
    ]);
  });

  it('says how long ago', () => {
    expect([agoText(NOW - 6000, NOW), agoText(min(3), NOW), agoText(min(135), NOW), agoText(NOW + 5000, NOW)]).toEqual(['6 s ago', '3 min ago', '2 h ago', '0 s ago']);
  });
});

describe('sighting clusters', () => {
  const dot = (id: string, lat: number, lng: number, at = 0) => ({ id, plate: id, at, lat, lng });
  it('groups near dots, keeps far ones, and never loses one', () => {
    const out = clusterDots([dot('a', -37.81, 144.91, 1), dot('b', -37.81001, 144.91001, 2), dot('c', -37.9, 145.2)], worldPx(12));
    expect(out.map((c) => c.count).sort()).toEqual([1, 2]);
    expect(out.find((c) => c.count === 2)?.newest.id).toBe('b');
  });
  it('separates them on zooming in', () => {
    expect(clusterDots([dot('a', -37.81, 144.91), dot('b', -37.811, 144.912)], worldPx(19))).toHaveLength(2);
  });
});

describe('dashboard choices kept on this computer', () => {
  const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
  it('starts with the panel open and sightings off, and remembers changes', () => {
    const s = store();
    expect(readPrefs(s)).toEqual({ panel: true, sightings: false });
    writePrefs({ panel: false, sightings: true }, s);
    expect(readPrefs(s)).toEqual({ panel: false, sightings: true });
  });
  it('survives a damaged or missing store', () => {
    expect(readPrefs({ getItem: () => '{', setItem: () => undefined })).toEqual({ panel: true, sightings: false });
    expect(readPrefs({ getItem: () => { throw new Error('blocked'); }, setItem: () => undefined })).toEqual({ panel: true, sightings: false });
  });
});
