import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractPlateCandidates } from '../src/lib/plate';
import { makeFromText, makeNearPlate, readMakeNear, withReadMake } from '../src/lib/vehicleRead';
import { VEHICLE_MAKES } from '../src/lib/vehicle';

const plate = { x: 400, y: 1000, width: 300, height: 80 };
const line = (text: string, y: number, x = 450) => ({ text, x, y, width: 200, height: 60 });

describe('badge words name every make in the picker', () => {
  it('reads each make from its own name', () => {
    expect(VEHICLE_MAKES.filter((m) => makeFromText(m.toUpperCase()) !== m)).toEqual([]);
  });
  it('a Range Rover is not a Ford Ranger', () => {
    expect(makeFromText('RANGE ROVER')).toBe('Land Rover');
    expect(makeFromText('RANGEROVER')).toBe('Land Rover');
    expect(makeFromText('RANGE ROVER SPORT')).toBe('Land Rover');
    expect(makeFromText('RANGER')).toBe('Ford');
  });
  it('short names count only as whole words', () => {
    expect(makeFromText('MG123')).toBe('');
    expect(makeFromText('PROGRAM')).toBe('');
  });
});

describe('a line naming several makes', () => {
  // Field log 29/12/2026: a dealer's plate frame gave its car the last make it named.
  it('says nothing of the car', () => {
    expect(makeFromText('BRIGHTON CHRYSLER JEEP DODGE')).toBe('');
    expect(makeFromText('DRIGHTOW CHRYSLER EEP DODGE')).toBe('');
    expect(makeFromText('CHRYSLERDODGE')).toBe('');
  });
  it('a make and its own model still agree', () => {
    expect(makeFromText('TOYOTA HILUX')).toBe('Toyota');
    expect(makeFromText('ALFA ROMEO')).toBe('Alfa Romeo');
    expect(makeFromText('GWM HAVAL')).toBe('GWM');
  });
  it('leaves the badge on the car to decide', () => {
    const frame = line('BRIGHTON CHRYSLER JEEP DODGE', 1090);
    expect(readMakeNear([frame], plate, '1AB2CD')).toMatchObject({ make: '', why: 'conflict' });
    expect(readMakeNear([frame, line('JEEP', 800)], plate, '1AB2CD')).toMatchObject({ make: 'Jeep', why: 'read' });
  });
});

describe('a Tesla model badge', () => {
  it('names the make', () => {
    for (const text of ['MODEL 3', 'MODEL3', 'M0DEL 3', 'MODEL Y', 'MODEL S', 'MODEL X']) expect([text, makeFromText(text)]).toEqual([text, 'Tesla']);
    expect(makeFromText('ALL MODELS')).toBe('');
  });
  it('is never offered as the plate', () => {
    expect(extractPlateCandidates('MODEL 3')).toEqual([]);
    expect(extractPlateCandidates('1QR 6QX\nMODEL 3')[0]).toBe('1QR6QX');
  });
});

describe('why a photo gave no make', () => {
  const why = (lines: Parameters<typeof readMakeNear>[0]) => readMakeNear(lines, plate, '1AB2CD').why;
  it('says which step failed', () => {
    expect(readMakeNear([line('TOYOTA', 800)], plate, '1AB2CD')).toMatchObject({ make: 'Toyota', why: 'read' });
    expect(why([])).toBe('no_text');
    expect(why([line('1AB 2CD', 1000, 400)])).toBe('no_badge');
    expect(why([line('TOYOTA', 800), line('NISSAN', 1200)])).toBe('conflict');
  });
  it('gives the distance of a badge that was read but is too far from the plate', () => {
    const r = readMakeNear([line('TOYOTA', 530)], plate, '1AB2CD');
    expect(r).toMatchObject({ make: '', why: 'too_far', up: 6 });
  });
  it('makeNearPlate gives the same make', () => {
    expect(makeNearPlate([line('TOYOTA', 800)], plate, '1AB2CD')).toBe('Toyota');
  });
});

describe('a make read after the record was saved', () => {
  it('fills a blank make and keeps the rest', () => {
    expect(withReadMake({ vehicleRead: { colour: 'White' } }, 'Toyota').vehicleRead).toEqual({ colour: 'White', make: 'Toyota' });
    expect(withReadMake({} as Parameters<typeof withReadMake>[0], 'Toyota').vehicleRead).toEqual({ make: 'Toyota' });
  });
  it('never replaces a make, nor what the officer set', () => {
    expect(withReadMake({ vehicleRead: { make: 'Ford' } }, 'Toyota').vehicleRead).toEqual({ make: 'Ford' });
    expect(withReadMake({ vehicleRead: { colour: 'White' }, vehicleSource: 'officer' as const }, 'Toyota').vehicleRead).toEqual({ colour: 'White' });
  });
});

it('words that name no make match the native list', () => {
  const java = readFileSync(new URL('../android/app/src/main/java/au/com/civicmaps/platewatch/PlateRules.java', import.meta.url), 'utf8');
  const l = java.split('\n').find((x) => x.includes('NO_MAKE = Set.of('))!;
  const words = [...l.matchAll(/"([A-Z]+)"/g)].map((m) => m[1]!);
  expect(words).toHaveLength(6);
  for (const w of words) expect(makeFromText(w)).toBe('');
});
