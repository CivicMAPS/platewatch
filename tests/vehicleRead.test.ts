import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { BADGE_WORDS, extractPlateCandidates, plateState } from '../src/lib/plate';
import { plateFromLines } from '../src/lib/nativeOcr';
import { areaStateOf, colourFromPixels, whiteBalanced, MAKE_OF_BADGE, makeFromText, makeNearPlate, mergeReads, paintRegions, pixelColour, resolveState, SHORT_MAKES, recordVehicle, sightingVehicle, stateNearPlate, stateSourceLabel, vehicleRead, withOfficerState } from '../src/lib/vehicleRead';

const fill = (rgb: [number, number, number], n = 400) => Array.from({ length: n }, () => [...rgb, 255]).flat();

describe('makeFromText', () => {
  it('reads the make from a badge (field log 30/11/2026)', () => {
    expect(makeFromText('NISSAN')).toBe('Nissan');
    expect(makeFromText('TOYOTA | 1AB2CD')).toBe('Toyota');
    expect(makeFromText('ENISSAN')).toBe('Nissan');
  });
  it('maps a model badge to its make', () => {
    expect(makeFromText('HILUX')).toBe('Toyota');
    expect(makeFromText('RANGER XLT')).toBe('Ford');
  });
  it('tolerates OCR look-alikes and spaced letters', () => {
    expect(makeFromText('T0Y0TA')).toBe('Toyota');
    expect(makeFromText('N I S S A N')).toBe('Nissan');
  });
  it('reads short makes only as a whole word', () => {
    expect(makeFromText('KIA')).toBe('Kia');
    expect(makeFromText('FORD')).toBe('Ford');
    expect(makeFromText('KIA123')).toBe('');
  });
  it('gives no make for generic badges, plates or sign words', () => {
    expect(makeFromText('TURBO')).toBe('');
    expect(makeFromText('HYBRID')).toBe('');
    expect(makeFromText('1QR6QX')).toBe('');
    expect(makeFromText('2 HOUR PARKING')).toBe('');
  });
  it('never reads the plate itself as a badge', () => {
    expect(makeFromText('C1V1C2', 'C1V1C2')).toBe('');
  });
  it('covers every badge word', () => {
    expect(Object.keys(MAKE_OF_BADGE).sort()).toEqual([...BADGE_WORDS].sort());
  });
});

describe('plate and make kept apart', () => {
  it('a badge is never a plate candidate', () => {
    expect(extractPlateCandidates('NISSAN\n1AB2CD')).not.toContain('NISSAN');
    expect(extractPlateCandidates('NISSAN\n1AB2CD')[0]).toBe('1AB2CD');
    expect(extractPlateCandidates('TOYOTA')).toEqual([]);
  });
  it('keeps the main plate when a slogan is read on its line, over a smaller plate at the edge (PR #194 review)', () => {
    const r = plateFromLines([
      { text: '1QR 6QX 200M-Z00M', x: 300, y: 120, width: 600, height: 150 },
      { text: 'XYZ789', x: 3, y: 4, width: 115, height: 28 },
    ], { width: 1200, height: 400 });
    expect(r.plate).toBe('1QR6QX');
  });

  it('ML Kit lines give the plate and the make separately', () => {
    const r = plateFromLines(
      [
        { text: 'NISSAN', x: 400, y: 300, width: 300, height: 80 },
        { text: '1AB 2CD', x: 380, y: 500, width: 340, height: 90 },
      ],
      { width: 1100, height: 1000 },
    );
    expect(r.plate).toBe('1AB2CD');
    expect(r.make).toBe('Nissan');
    expect(r.candidates).not.toContain('NISSAN');
  });
  it('no badge read: no make', () => {
    const r = plateFromLines([{ text: '1AB2CD', x: 380, y: 500, width: 340, height: 90 }], { width: 1100, height: 1000 });
    expect(r.make).toBeUndefined();
  });
});

describe('paint colour', () => {
  it.each([
    [[245, 245, 245], 'White'],
    [[15, 15, 18], 'Black'],
    [[180, 182, 185], 'Silver'],
    [[100, 102, 105], 'Grey'],
    [[200, 25, 30], 'Red'],
    [[90, 10, 20], 'Maroon'],
    [[20, 60, 190], 'Blue'],
    [[30, 140, 50], 'Green'],
    [[240, 210, 20], 'Yellow'],
    [[240, 120, 20], 'Orange'],
  ] as [[number, number, number], string][])('%j is %s', (rgb, name) => {
    expect(pixelColour(...rgb)).toBe(name);
    expect(colourFromPixels(fill(rgb)).colour).toBe(name);
  });
  it('a clear majority wins over shadow and reflections', () => {
    const px = [...fill([200, 25, 30], 300), ...fill([15, 15, 18], 60), ...fill([245, 245, 245], 40)];
    expect(colourFromPixels(px).colour).toBe('Red');
  });
  it('no clear majority: left for the officer', () => {
    const px = [...fill([200, 25, 30], 100), ...fill([20, 60, 190], 100), ...fill([30, 140, 50], 100)];
    expect(colourFromPixels(px).colour).toBe('');
  });
  it('samples the bumper beside the plate, not the plate', () => {
    const plate = { x: 400, y: 500, width: 200, height: 60 };
    const regions = paintRegions(plate, { width: 1000, height: 1000 });
    expect(regions).toHaveLength(2);
    for (const r of regions) expect(r.x + r.width <= plate.x || r.x >= plate.x + plate.width).toBe(true);
  });
  it('clips to the image and drops a side off the edge', () => {
    const regions = paintRegions({ x: 0, y: 10, width: 200, height: 60 }, { width: 500, height: 100 });
    expect(regions).toHaveLength(1);
    for (const r of regions) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(500);
      expect(r.y + r.height).toBeLessThanOrEqual(100);
    }
  });
});

describe('vehicleRead', () => {
  it('keeps only what was read', () => {
    expect(vehicleRead('Nissan', 'White')).toEqual({ make: 'Nissan', colour: 'White' });
    expect(vehicleRead('', 'White')).toEqual({ colour: 'White' });
    expect(vehicleRead('', '')).toBeUndefined();
  });
});

const stateVectors = readFileSync(new URL('./fixtures/plate-states.tsv', import.meta.url), 'utf8')
  .split('\n')
  .filter((l) => l.trim() && !l.startsWith('#'))
  .map((l) => l.split('\t') as [string, string]);

describe('state of registration (shared vectors with the native reader)', () => {
  it.each(stateVectors)('%s → "%s"', (line, state) => {
    expect(plateState(line)).toBe(state ?? '');
  });
  it('is read from the plate surround, not from text elsewhere', () => {
    const plate = { x: 400, y: 500, width: 300, height: 90 };
    expect(stateNearPlate([{ text: 'VICTORIA', x: 420, y: 600, width: 260, height: 40 }], plate)).toBe('VIC');
    expect(stateNearPlate([{ text: 'NSW', x: 300, y: 520, width: 80, height: 40 }], plate)).toBe('NSW');
    // A parking sign far up the frame, another car's plate across the street.
    expect(stateNearPlate([{ text: 'SA PERMIT ZONE', x: 400, y: 0, width: 300, height: 50 }], plate)).toBe('');
    expect(stateNearPlate([{ text: 'QLD', x: 1500, y: 510, width: 80, height: 40 }], plate)).toBe('');
  });
  it('ML Kit lines: plate, make and state kept apart', () => {
    const r = plateFromLines(
      [
        { text: 'NISSAN', x: 400, y: 300, width: 300, height: 80 },
        { text: 'VIC 1AB 2CD', x: 330, y: 500, width: 420, height: 90 },
        { text: 'VICTORIA - THE EDUCATION STATE', x: 380, y: 600, width: 340, height: 30 },
      ],
      { width: 1100, height: 1000 },
    );
    expect(r.plate).toBe('1AB2CD');
    expect(r.make).toBe('Nissan');
    expect(r.registrationState).toBe('VIC');
    expect(r.candidates.some((c) => c.includes('VIC'))).toBe(false);
  });
  it('stores the state with the other reads', () => {
    expect(vehicleRead('', '', 'NSW')).toEqual({ registrationState: 'NSW' });
  });
});

describe('review 30/11/2026', () => {
  it('the plate is never searched again in the joined-text fallback', () => {
    expect(makeFromText('TESLA3', 'TESLA3')).toBe('');
    expect(makeFromText('TESLA | TESLA3', 'TESLA3')).toBe('Tesla');
  });
  it('a two-way tie leaves Colour blank, in either order', () => {
    const red = fill([200, 25, 30], 100), blue = fill([20, 60, 190], 100);
    expect(colourFromPixels([...red, ...blue]).colour).toBe('');
    expect(colourFromPixels([...blue, ...red]).colour).toBe('');
  });
  it('short makes match the native list', () => {
    const java = readFileSync(new URL('../android/app/src/main/java/au/com/civicmaps/platewatch/PlateRules.java', import.meta.url), 'utf8');
    const line = java.split('\n').find((l) => l.includes('SHORT_MAKES = Set.of('))!;
    expect([...line.matchAll(/"([A-Z]+)"/g)].map((m) => m[1]).sort()).toEqual(Object.keys(SHORT_MAKES).sort());
  });
  it('ML Kit gives the plate box, for the colour read on imported photos', () => {
    const r = plateFromLines([{ text: '1AB 2CD', x: 380, y: 500, width: 340, height: 90 }], { width: 1100, height: 1000 });
    expect(r.box).toEqual({ x: 380, y: 500, width: 340, height: 90 });
  });
});

describe('review of a18eb90', () => {
  const plate = { text: '1AB 2CD', x: 400, y: 500, width: 300, height: 90 };
  it('ML Kit: the make comes from the badge on the plate’s vehicle, not a distant one', () => {
    const r = plateFromLines(
      [{ text: 'NISSAN', x: 20, y: 20, width: 120, height: 30 }, plate, { text: 'TOYOTA', x: 450, y: 330, width: 200, height: 60 }],
      { width: 1100, height: 1000 },
    );
    expect(r.plate).toBe('1AB2CD');
    expect(r.make).toBe('Toyota');
  });
  it('ML Kit: conflicting badges near the plate leave the make blank', () => {
    expect(makeNearPlate([{ text: 'TOYOTA', x: 450, y: 330, width: 200, height: 60 }, { text: 'NISSAN', x: 450, y: 620, width: 200, height: 60 }], plate)).toBe('');
  });
  it('ML Kit: no badge near the plate, no make', () => {
    expect(makeNearPlate([{ text: 'NISSAN', x: 20, y: 20, width: 120, height: 30 }], plate)).toBe('');
  });
  it('badge text keeps its word gaps, so short makes are found (FORD XLT)', () => {
    expect(makeFromText('FORD XLT')).toBe('Ford');
    expect(makeFromText('FORDXLT')).toBe('');
  });
});

describe('Tasmania (owner direction 30/11/2026)', () => {
  it('reads TAS and TASMANIA as the state of registration', () => {
    expect(plateState('TAS')).toBe('TAS');
    expect(plateState('TASMANIA - EXPLORE THE POSSIBILITIES')).toBe('TAS');
  });
  it('a Tasmanian plate keeps its five characters beside the code', () => {
    const r = plateFromLines(
      [
        { text: 'TAS A12BC', x: 380, y: 500, width: 340, height: 90 },
        { text: 'TASMANIA', x: 420, y: 600, width: 260, height: 40 },
      ],
      { width: 1100, height: 1000 },
    );
    expect(r.plate).toBe('A12BC');
    expect(r.registrationState).toBe('TAS');
  });
});

describe('state source (field test item 3)', () => {
  const timed = { type: 'timed', areaState: 'NSW' };
  it('a vehicle-mode sighting whose OCR includes the state: stateSource ocr', () => {
    // As PatrolCamera reports it: the state read beside the plate (VIC 1AB 2CD).
    const ocrState = stateNearPlate([{ text: 'VIC', x: 10, y: 0, width: 30, height: 8 }], { x: 0, y: 10, width: 120, height: 40 });
    expect(resolveState(ocrState, areaStateOf(timed, 'VIC'))).toEqual({ state: 'VIC', stateSource: 'ocr' });
    expect(vehicleRead('', '', 'VIC', 'ocr')).toEqual({ registrationState: 'VIC', stateSource: 'ocr' });
  });

  it("without it: the area's state, stateSource inferred", () => {
    expect(resolveState('', areaStateOf(timed, 'VIC'))).toEqual({ state: 'NSW', stateSource: 'inferred' });
    // A list without a release state falls back to the device default.
    expect(resolveState('', areaStateOf({ type: 'timed' }, 'VIC'))).toEqual({ state: 'VIC', stateSource: 'inferred' });
    expect(resolveState('', areaStateOf(null, 'QLD'))).toEqual({ state: 'QLD', stateSource: 'inferred' });
    expect(resolveState('', '')).toEqual({ state: '' });
    expect(vehicleRead('', '', '', undefined)).toBeUndefined();
  });

  it('a state read on the plate at an earlier scan beats a later inferred one', () => {
    expect(mergeReads({ registrationState: 'NSW', stateSource: 'ocr' }, { make: 'Toyota', registrationState: 'VIC', stateSource: 'inferred' }))
      .toEqual({ make: 'Toyota', registrationState: 'NSW', stateSource: 'ocr' });
    expect(mergeReads({ registrationState: 'VIC', stateSource: 'inferred' }, { registrationState: 'NSW', stateSource: 'ocr' }))
      .toEqual({ registrationState: 'NSW', stateSource: 'ocr' });
  });

  it('the officer corrects a saved state of registration; make and colour stay', () => {
    const read = withOfficerState({ make: 'Toyota', colour: 'White', registrationState: 'VIC', stateSource: 'inferred' }, 'NSW');
    expect(read).toEqual({ make: 'Toyota', colour: 'White', registrationState: 'NSW', stateSource: 'officer' });
    expect(withOfficerState(undefined, 'QLD')).toEqual({ registrationState: 'QLD', stateSource: 'officer' });
    // A re-sighting with an assumed state does not undo the officer's state on the first sighting.
    expect(mergeReads(read, { registrationState: 'VIC', stateSource: 'inferred' }).registrationState).toBe('NSW');
    // Corrected on the re-sighting: it wins over the first sighting's OCR state.
    expect(sightingVehicle({ vehicleRead: withOfficerState({ registrationState: 'VIC', stateSource: 'ocr' }, 'SA') }, { vehicleRead: { registrationState: 'VIC', stateSource: 'ocr' } }).registrationState).toBe('SA');
  });

  it('labels where a state came from', () => {
    expect(stateSourceLabel({})).toBe('Not read');
    expect(stateSourceLabel({ registrationState: 'NSW', stateSource: 'ocr' })).toBe('Read on the plate');
    expect(stateSourceLabel({ registrationState: 'NSW', stateSource: 'officer' })).toBe('Set by officer');
    expect(stateSourceLabel({ registrationState: 'VIC', stateSource: 'inferred' })).toMatch(/Assumed/);
  });
});

describe('state on an issued (locked) sighting (PR 26 review)', () => {
  const first = { vehicleRead: { registrationState: 'VIC', stateSource: 'inferred' as const } };
  const later = { vehicleRead: { registrationState: 'VIC', stateSource: 'inferred' as const, make: 'Toyota' }, vehicleSource: 'inherited' as const };
  it('shows the state frozen at issue, not a later correction of the first sighting', () => {
    const corrected = { vehicleRead: withOfficerState(first.vehicleRead, 'NSW') };
    expect(recordVehicle(later, corrected, true)).toMatchObject({ registrationState: 'VIC', stateSource: 'inferred' });
    expect(stateSourceLabel(recordVehicle(later, corrected, true))).not.toBe('Set by officer');
  });
  it('an unlocked sighting still follows the officer\'s correction', () => {
    const corrected = { vehicleRead: withOfficerState(first.vehicleRead, 'NSW') };
    expect(recordVehicle(later, corrected, false)).toMatchObject({ registrationState: 'NSW', stateSource: 'officer' });
  });
});

describe('colour against the plate white (field diagnostics 09/12/2026)', () => {
  const fill = (n: number, rgb: [number, number, number]) => Array.from({ length: n }, () => [...rgb, 255]).flat();
  // Plate: mostly white background with some dark characters.
  const plate = (white: number) => [...fill(80, [white, white, white]), ...fill(20, [30, 30, 30])];
  it('a white car in shade reads White, not Grey', () => {
    const paint = fill(200, [120, 122, 125]);
    expect(colourFromPixels(paint).colour).toBe('Grey');
    expect(colourFromPixels(whiteBalanced(paint, plate(125))).colour).toBe('White');
  });
  it('a grey car in sunlight stays Grey; silver stays Silver', () => {
    expect(colourFromPixels(whiteBalanced(fill(200, [110, 110, 112]), plate(245))).colour).toBe('Grey');
    expect(colourFromPixels(whiteBalanced(fill(200, [170, 172, 175]), plate(245))).colour).toBe('Silver');
  });
  it('a mild warm cast is removed (a strongly yellow plate is taken as a coloured plate)', () => {
    const paint = fill(200, [215, 198, 160]);
    const warmPlate = [...fill(80, [238, 222, 192]), ...fill(20, [30, 30, 30])];
    expect(colourFromPixels(paint).colour).not.toBe('White');
    expect(colourFromPixels(whiteBalanced(paint, warmPlate)).colour).toBe('White');
  });
  it('a coloured or dark plate is no reference: pixels left as they are', () => {
    const paint = fill(10, [100, 100, 100]);
    expect(Array.from(whiteBalanced(paint, fill(50, [40, 40, 40])))).toEqual(paint);
    expect(Array.from(whiteBalanced(paint, fill(50, [240, 200, 40])))).toEqual(paint);
  });
});
