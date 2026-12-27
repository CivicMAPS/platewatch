// Signs that cover part of a kerb (design approved by the owner 27/12/2026). All positions are made up.
import { describe, expect, it } from 'vitest';
import { evaluate, newObservation, type Decision } from '../src/lib/engine';
import { codeForMinutes, kerbView, placeInSection, sectionLength } from '../src/lib/kerbSection';
import { paymentInForce } from '../src/lib/payment';
import type { GeoFix, KerbSection, Observation, SectionPoint, UntimedControl } from '../src/lib/types';
import { cleanSign, keepSignExtent, signEffect, signProblems } from '../src/lib/untimedSigns';
import { allow, at, hot, timed } from './fixtures';

const MON = (h: number, m = 0) => at(2026, 12, 14, h, m);
const LAT = -37.87, LNG = 144.98;
/** A point `m` metres east along the made-up kerb, `off` metres north of it. */
const p = (m: number, off = 0) => ({ lat: LAT + off / 111_320, lng: LNG + m / (111_320 * Math.cos((LAT * Math.PI) / 180)) });
const end = (m: number, accuracy?: number, source: SectionPoint['source'] = 'avenza'): SectionPoint => ({ ...p(m), source, ...(accuracy === undefined ? {} : { accuracy }) });
const fix = (m: number, accuracy: number, when = MON(10), off = 0): GeoFix => ({
  latitude: p(m, off).lat, longitude: p(m, off).lng, accuracy, altitude: null, altitudeAccuracy: null, heading: null, speed: null, timestamp: when,
});
const part = (control: UntimedControl['control'], section: KerbSection, patch: Partial<UntimedControl> = {}): UntimedControl =>
  ({ control, label: { bus_zone: 'Bus zone', loading_zone: 'Loading zone', no_parking: 'No Parking', no_stopping: 'No Stopping' }[control as string] ?? control,
    days: [1, 2, 3, 4, 5], allDay: false, startTime: '08:00', endTime: '18:00', description: '', extent: 'part', section, ...patch });
const kerb = (...signs: UntimedControl[]) => timed({ untimedControls: signs });
const run = (l: ReturnType<typeof kerb>, f: GeoFix | null, over: Partial<Parameters<typeof evaluate>[0]> = {}, answers?: Record<string, boolean>) =>
  evaluate({ at: f?.timestamp ?? MON(10), plate: 'ABC123', list: l, hotLists: [], allowLists: [], observations: [], flags: [], position: { fix: f, ...(answers ? { answers } : {}) }, ...over });
const site = { a: end(0, 3, 'site'), b: end(40, 3, 'site') };

describe('inside, outside or too close to tell', () => {
  const imported = { a: end(0), b: end(24) };
  it.each([[35, 'near'], [38, 'near'], [40, 'outside'], [-13, 'near'], [-15, 'outside'], [12, 'near']])('B at 24 m ±10 m, a scan at %i m ±4 m: %s', (m, where) => {
    expect(placeInSection(imported, fix(m, 4)).where).toBe(where);
  });
  it('a 28 m section from pins still asks in its middle; recorded on site at ±3 m, 24 m does not', () => {
    expect(placeInSection({ a: end(0), b: end(28) }, fix(14, 4)).where).toBe('near');
    expect(placeInSection({ a: end(0, 3), b: end(24, 3) }, fix(12, 4)).where).toBe('inside');
  });
  it('a pin on the map is ±5 m, and no position always asks', () => {
    expect(placeInSection({ a: end(0, undefined, 'map'), b: end(24, undefined, 'map') }, fix(12, 4)).where).toBe('inside');
    expect(placeInSection(site, null)).toEqual({ where: 'near', toEnd: null, endAccuracy: null });
  });
  it('is measured along the kerb: standing across the road, or ends out of line, changes nothing', () => {
    expect(placeInSection(site, fix(20, 4, MON(10), -12)).where).toBe('inside');
    const crooked = { a: { ...p(0, 6), source: 'avenza' as const, accuracy: 3 }, b: { ...p(8, -4), source: 'avenza' as const, accuracy: 3 } };
    const line = [p(-60), p(120)];
    expect(sectionLength(crooked, line)).toBeCloseTo(8, 1);
    expect(placeInSection(crooked, fix(18, 4), line).where).toBe('outside');
  });
  it('A and B in either order are the same section', () => {
    expect(placeInSection({ a: site.b, b: site.a }, fix(20, 4))).toMatchObject({ where: 'inside' });
  });
});

describe('what a scan does', () => {
  const bus = kerb(part('bus_zone', site));
  it('names the bus zone with no timer, and does not apply the 2P', () => {
    expect(run(bus, fix(20, 4)).decision).toMatchObject({ kind: 'section_zone', zone: { sign: { label: 'Bus zone' }, outside: '2P' } });
  });
  it('times the rest of the kerb as before', () => {
    expect(run(bus, fix(60, 4)).decision).toMatchObject({ kind: 'timed_new', instance: { restriction: { code: '2P' } } });
  });
  it('asks near an end, starts nothing, and follows the answer', () => {
    const r = run(bus, fix(38, 5));
    expect(r.decision).toMatchObject({ kind: 'section_ask', ask: { where: 'near', accuracy: 5, endAccuracy: 3, outside: '2P' } });
    const { id, toEnd } = (r.decision as Extract<Decision, { kind: 'section_ask' }>).ask;
    expect(toEnd).toBeCloseTo(2, 1);
    expect(run(bus, fix(38, 5), {}, { [id]: true }).decision.kind).toBe('section_zone');
    expect(run(bus, fix(38, 5), {}, { [id]: false }).decision.kind).toBe('timed_new');
  });
  it.each([['none', null], ['±22 m', fix(20, 22)], ['8 s old', { ...fix(20, 4), timestamp: MON(10) - 8_000 }]])('asks without a usable position (%s)', (_n, f) => {
    expect(run(bus, f, { at: MON(10) }).decision.kind).toBe('section_ask');
  });
  it('a hot-list hit is still found while the officer is asked', () => {
    expect(run(bus, fix(38, 5), { hotLists: [hot(['ABC123'])] }).hotHits).toHaveLength(1);
  });
  it('outside every hour there is nothing to ask', () => {
    expect(run(bus, fix(38, 5, MON(20))).decision.kind).toBe('timed_not_in_force');
    // The rest of the kerb is timed when the bus zone is not: the side still matters.
    expect(run(kerb(part('bus_zone', site, { startTime: '16:00' })), fix(38, 5)).decision.kind).toBe('section_ask');
    expect(run(kerb(part('bus_zone', site, { startTime: '16:00' })), fix(20, 4)).decision.kind).toBe('timed_not_in_force');
  });
  it('one end, no ends, or a caller without a position: the kerb card only', () => {
    for (const s of [{ a: site.a }, {}]) expect(run(kerb(part('bus_zone', s)), fix(20, 4)).decision.kind).toBe('timed_new');
    expect(run(bus, null, { position: undefined }).decision.kind).toBe('timed_new');
  });
  it('red signs act in their part: No Stopping pops up, No Parking runs its timer', () => {
    expect(run(kerb(part('no_stopping', site)), fix(20, 4)).decision).toMatchObject({ kind: 'red_sign', instance: { restriction: { redSign: 'no_stopping' } } });
    expect(run(kerb(part('no_stopping', site)), fix(60, 4)).decision.kind).toBe('timed_new');
    expect(run(kerb(part('no_parking', site)), fix(20, 4)).decision).toMatchObject({ kind: 'timed_new', instance: { restriction: { redSign: 'no_parking', limitMinutes: 2 } } });
  });
  it('a clearway on the whole kerb still applies inside a section', () => {
    const cw: UntimedControl = { ...part('clearway', {}), extent: 'whole' };
    expect(run(kerb(cw, part('bus_zone', site)), fix(20, 4)).decision.kind).toBe('red_sign');
  });
});

describe('a loading zone with its own time', () => {
  const l = { ...kerb(part('loading_zone', site, { signMinutes: 15 })), payment: { easyPark: ['7514'], payStay: [] } };
  const start = (f: GeoFix): Observation => {
    const d = run(l, f).decision as Extract<Decision, { kind: 'timed_new' }>;
    return newObservation({ id: 'o1', list: l, plate: 'ABC123', scanId: 's1', at: f.timestamp, instance: d.instance });
  };
  it('is timed at 15 minutes inside it, 2P outside it', () => {
    expect(start(fix(20, 4))).toMatchObject({ restrictionCode: 'LZ15', limitMinutes: 15, sectionId: expect.any(String) });
    expect(start(fix(60, 4))).toMatchObject({ restrictionCode: '2P', limitMinutes: 120 });
    expect(start(fix(60, 4)).sectionId).toBeUndefined();
  });
  it('a timing does not carry over between the zone and the rest of the kerb', () => {
    const zone = start(fix(20, 4)), rest = start(fix(60, 4));
    expect(run(l, fix(20, 4, MON(10, 20)), { observations: [zone] }).decision).toMatchObject({ kind: 'timed_resighting', overstay: true });
    expect(run(l, fix(60, 4, MON(10, 20)), { observations: [zone] }).decision.kind).toBe('timed_new');
    expect(run(l, fix(20, 4, MON(12, 20)), { observations: [rest] }).decision.kind).toBe('timed_new');
  });
  it('permits do not exempt, and the kerb\'s payment is not asked for', () => {
    expect(run(l, fix(20, 4), { allowLists: [allow(['ABC123'])] }).decision.kind).toBe('timed_new');
    const v = kerbView(l, MON(10), { fix: fix(20, 4) }).list;
    expect(paymentInForce(v, v.restrictions[0]!)).toMatchObject({ easyPark: [], payStay: [] });
  });
  it('an app from before sections sees no time limit for it on the kerb', () => {
    expect(l.restrictions.map((r) => r.code)).toEqual(['2P']);
  });
});

describe('the sign as entered', () => {
  it('says what it does, and keeps its section through cleaning and a re-import', () => {
    const lz = part('loading_zone', { ...site, label: ' Outside no. 42 ' }, { signMinutes: 15 });
    expect(signEffect(lz)).toBe('Inside: 15 min timer. Near an end: asks');
    expect(signEffect(part('bus_zone', site))).toBe('Inside: named, no timer. Near an end: asks');
    expect(signEffect(part('no_stopping', site))).toBe('Inside: pop-up, no timer. Near an end: asks');
    expect(signEffect(part('bus_zone', { a: site.a }))).toBe('Shown on the kerb card only');
    expect(cleanSign(lz)).toMatchObject({ signMinutes: 15, section: { ...site, label: 'Outside no. 42' } });
    expect(cleanSign({ ...lz, extent: 'whole' })).not.toHaveProperty('section');
    const { extent: _e, section: _s, ...file } = lz;
    expect(keepSignExtent([file], [lz])[0]).toMatchObject({ extent: 'part', section: lz.section });
  });
  it('a time limit on a section needs its time', () => {
    expect(signProblems(part('time_limit', site))).toEqual(['Enter the time on the sign.']);
    expect(signProblems(part('time_limit', site, { signMinutes: 120 }))).toEqual([]);
    expect([120, 15, 30, 10].map(codeForMinutes)).toEqual(['2P', '1/4P', '1/2P', 'P10']);
  });
});
