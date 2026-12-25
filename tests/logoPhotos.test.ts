import { describe, expect, it } from 'vitest';
import { collectLogoPhotos, confirmedMakes, findPlate, logoPhotosZip, platesToCover, searchArea, type LogoPhoto, type LogoScan, type OpenPhoto } from '../src/lib/logoPhotos';
import { barIsBlack, photoHeight } from '../src/lib/logoPhotoReader';
import { dataBarHeight } from '../src/lib/capture';
import { unzipEntry } from '../src/lib/zip';

const scan = (id: string, plate: string, extra: Partial<LogoScan> = {}): LogoScan => ({ id, plate, image: new Blob(['x']), ...extra });
const officer = (id: string, plate: string, make: string) => scan(id, plate, { vehicleRead: { make }, vehicleSource: 'officer' });
const notice = (scanId: string, number: string, make: string, extra: object = {}) => ({ scanId, number, record: { number, vehicle: { make }, ...extra } });
const line = (text: string, x: number, y: number, width: number, height: number) => ({ text, x, y, width, height });

describe('which makes count as confirmed', () => {
  it('takes makes set by an officer or on a notice, never one the app read or passed on', () => {
    const { makes } = confirmedMakes([
      officer('a', 'ABC123', 'toyota'),
      scan('b', 'DEF456', { vehicleRead: { make: 'Mazda' } }),
      scan('c', 'GHI789', { vehicleRead: { make: 'Kia' }, vehicleSource: 'inherited' }),
      scan('d', 'JKL012'), scan('e', 'MNO345'),
    ], [notice('d', '1', 'BYD'), notice('e', '2', 'Ford')]);
    expect(Object.fromEntries(makes)).toEqual({
      ABC123: { make: 'Toyota', source: 'officer' },
      JKL012: { make: 'BYD', source: 'notice' },
      MNO345: { make: 'Ford', source: 'notice' },
    });
  });

  it('never takes a make, a state or a correction from a test notice', () => {
    const test = (scanId: string, number: string, make: string, extra: object = {}) => notice(scanId, number, make, { test: true, ...extra });
    expect(confirmedMakes([scan('a', 'ABC123')], [test('a', '1', 'Toyota')])).toEqual({ makes: new Map(), conflicts: 0 });
    const real = { makes: new Map([['ABC123', { make: 'Mazda', source: 'notice' }]]), conflicts: 0 };
    expect(confirmedMakes([scan('a', 'ABC123')], [notice('a', '1', 'Mazda'), test('a', '2', 'Toyota')])).toEqual(real);
    expect(confirmedMakes([scan('a', 'ABC123')], [notice('a', '1', 'Mazda'), test('a', '2', 'Mazda', { reissueOf: '1' })])).toEqual(real);
    const nsw = { ...test('a', '2', 'Mazda'), record: { vehicle: { make: 'Mazda', registrationState: 'NSW' }, test: true as const } };
    const vic = { scanId: 'a', number: '1', record: { vehicle: { make: 'Mazda', registrationState: 'VIC' } } };
    expect(confirmedMakes([scan('a', 'ABC123')], [vic, nsw])).toEqual(real);
  });

  it('leaves out a make that is not on the list, and a cancelled number', () => {
    const { makes } = confirmedMakes([officer('a', 'ABC123', 'TEST'), scan('b', 'DEF456')], [{ scanId: 'b', number: '1' }]);
    expect(makes.size).toBe(0);
  });

  it('leaves out a vehicle with two confirmed makes', () => {
    const r = confirmedMakes([officer('a', 'ABC123', 'Toyota'), officer('b', 'ABC123', 'Mazda')], []);
    expect(r.makes.size).toBe(0);
    expect(r.conflicts).toBe(1);
  });

  it('uses the reissued notice in place of the one it corrects', () => {
    const { makes, conflicts } = confirmedMakes([scan('a', 'ABC123')], [notice('a', '1', 'Toyota'), notice('a', '2', 'Mazda', { reissueOf: '1' })]);
    expect(makes.get('ABC123')?.make).toBe('Mazda');
    expect(conflicts).toBe(0);
  });
});

describe('the area above the plate', () => {
  it('is 1.5 plate widths wide, centred, and 2.5 above, ending above the characters', () => {
    expect(searchArea({ x: 1000, y: 1000, width: 200, height: 60 }, { width: 2560, height: 1440 })).toEqual({ x: 950, y: 491, width: 300, height: 500 });
  });
  it('stops at the edge of the photo', () => {
    expect(searchArea({ x: 0, y: 300, width: 200, height: 60 }, { width: 2560, height: 1440 })).toEqual({ x: 0, y: 0, width: 250, height: 291 });
  });
  it('is nothing when the plate is at the top of the photo', () => {
    expect(searchArea({ x: 1000, y: 90, width: 200, height: 60 }, { width: 2560, height: 1440 })).toBeNull();
  });
});

describe('plates in the photo', () => {
  it('finds this vehicle, the largest when it is read twice', () => {
    const big = line('ABC 123', 900, 900, 300, 80);
    expect(findPlate([line('ABC123', 10, 10, 50, 12), line('XYZ789', 100, 900, 400, 90), big], 'ABC123')).toBe(big);
  });
  it('accepts a look-alike reading only when there is no exact one', () => {
    const near = line('A8C 123', 900, 900, 300, 80);
    expect(findPlate([near], 'ABC123')).toBe(near);
    expect(findPlate([line('XYZ 789', 0, 0, 300, 80)], 'ABC123')).toBeNull();
  });
  it('reads past the symbol between the two halves of a Victorian plate, before any look-alike', () => {
    const real = line('1AB X 2CD', 900, 900, 300, 80);
    expect(findPlate([line('1A8 2CD', 0, 0, 600, 160), real], '1AB2CD')).toBe(real);
  });
  it('never takes the end of a longer registration for this plate (review of #155)', () => {
    const mine = line('ABC123', 100, 300, 100, 30), wa = line('1 ABC 123', 300, 300, 130, 40);
    expect(findPlate([mine, wa], 'ABC123')).toBe(mine);
    for (const text of ['1 ABC 123', '1 ABC123', 'WA 1 ABC 123', '1-ABC-123']) {
      expect(findPlate([line(text, 0, 0, 130, 40)], 'ABC123')).toBeNull();
      expect(findPlate([line(text, 0, 0, 130, 40)], '1ABC123')).not.toBeNull();
    }
    expect(findPlate([line('S 123 ABC', 0, 0, 130, 40)], '123ABC')).toBeNull();
    for (const text of ['VIC ABC 123', 'ABC 123 NSW', 'ABC 123']) expect(findPlate([line(text, 0, 0, 130, 40)], 'ABC123')).not.toBeNull();
    expect(findPlate([line('1 SA 2CD', 0, 0, 130, 40)], '1SA2CD')).not.toBeNull();
  });
  it('takes the plate as read before a larger one that needs correcting (review of #155)', () => {
    const mine = line('ABC123', 100, 300, 100, 30);
    for (const text of ['ABC1Z3', 'ABCI23', 'ABC1231', 'ABC 123 MOTORS']) {
      const other = line(text, 300, 300, 130, 40);
      expect([text, findPlate([mine, other], 'ABC123')]).toEqual([text, mine]);
      expect([text, findPlate([other], 'ABC123')]).toEqual([text, other]);
    }
    for (const text of ['VIC 1 SA 2CD', '1 SA 2CD VIC']) {
      expect(findPlate([line(text, 0, 0, 130, 40)], '1SA2CD')).not.toBeNull();
      expect(findPlate([line(text, 0, 0, 130, 40)], '12CD')).toBeNull();
    }
  });
  it('covers anything in the area that could be a plate, and keeps the badge words', () => {
    const area = { x: 100, y: 100, width: 400, height: 600 };
    const covered = platesToCover([
      line('XYZ 789', 150, 150, 100, 20), line('BYD', 250, 300, 80, 30), line('TOYOTA', 250, 340, 80, 30),
      line('N I S S A N', 250, 380, 80, 20), line('QQQ111', 1000, 150, 100, 20), line('MUMMY', 150, 600, 100, 20),
    ], 'MUMMY', area);
    expect(covered).toEqual([{ x: 135, y: 145, width: 130, height: 30 }, { x: 135, y: 595, width: 130, height: 30 }]);
  });
  it('covers all-letter plates, part-read plates, and dealer and business names (review PW03)', () => {
    const area = { x: 100, y: 100, width: 400, height: 600 };
    const covers = (text: string) => platesToCover([line(text, 200, 200, 80, 30)], 'ABC123', area).length === 1;
    expect(['MYCAR', '1XY', '7Q', 'XYZ', 'CHADSTONE FORD', 'SMITH PLUMBING', '0400 000 000'].filter((t) => !covers(t))).toEqual([]);
    // An emblem read as a letter or two, and the maker's own words, stay.
    expect(['H', 'VW', 'BYD', 'KIA', 'TOYOTA HILUX'].filter(covers)).toEqual([]);
  });
});

describe('the data bar under an evidence photo', () => {
  it('has the height it is drawn with', () => {
    expect(dataBarHeight(2560, 3)).toBe(194);
    expect(dataBarHeight(800, 4)).toBe(108);
  });
  it('is cut off whole, however many lines it was drawn with (review PW03)', () => {
    for (const lines of [3, 4, 7]) {
      const bar = dataBarHeight(2560, lines);
      expect(photoHeight(2560, 1440 + bar, (from, to) => from >= 1440 && to <= 1440 + bar)).toBe(1440);
    }
  });
  it('without a bar, or black all the way up, the photo is not used', () => {
    expect(photoHeight(2560, 1440, () => false)).toBeNull();
    expect(photoHeight(2560, 1440, () => true)).toBeNull();
    expect(photoHeight(2560, 200, () => true)).toBeNull();
  });
  it('is told from road by its black edge', () => {
    expect(barIsBlack(new Uint8ClampedArray([0, 0, 0, 255, 12, 8, 10, 255]))).toBe(true);
    expect(barIsBlack(new Uint8ClampedArray([0, 0, 0, 255, 90, 88, 85, 255]))).toBe(false);
  });
});

describe('collecting the photos', () => {
  const photo = (plate: string, id = plate) => ({ lines: [line(plate, 1000, 1000, 200, 60)], width: 2560, height: 1440, crop: async () => new Blob([`crop ${id}`]) });
  const scans = [officer('a', 'ABC123', 'Toyota'), scan('b', 'ABC123'), officer('c', 'DEF456', 'Mazda'), scan('d', 'GHI789'), officer('e', 'JKL012', 'Kia'), officer('f', 'MNO345', 'Ford'), { ...officer('g', 'PQR678', 'BYD'), image: new Blob() }];
  const open: OpenPhoto = async (s) => {
    if (s.id === 'c') throw new Error('bad photo');
    if (s.id === 'e') return null;
    return photo(s.id === 'f' ? 'ZZZ999' : s.plate, s.id);
  };

  it('keeps going past a photo it cannot use, and says how many were left out', async () => {
    const seen: string[] = [];
    const r = await collectLogoPhotos({ scans, bundles: [], open, onProgress: (d, t) => seen.push(`${d}/${t}`) });
    expect(r.photos.map((p) => [p.make, p.source])).toEqual([['Toyota', 'officer'], ['Toyota', 'officer']]);
    expect(new Set(r.photos.map((p) => p.vehicle)).size).toBe(1);
    expect(r).toMatchObject({ unreadable: 2, plateNotFound: 1, conflicts: 0 });
    expect(seen.at(-1)).toBe('5/5');
  });

  it('keeps one of each repeated picture, and says how many were left out', async () => {
    const all = [officer('a', 'ABC123', 'Subaru'), scan('b', 'ABC123'), scan('c', 'ABC123'), officer('d', 'DEF456', 'Mazda')];
    const r = await collectLogoPhotos({ scans: all, bundles: [], open: async (s) => photo(s.plate, s.id === 'b' ? 'a' : s.id) });
    expect(await Promise.all(r.photos.map((p) => p.image.text())).then((t) => t.sort())).toEqual(['crop a', 'crop c', 'crop d']);
    expect(r).toMatchObject({ repeated: 1, unreadable: 0, plateNotFound: 0, noRoom: 0 });
  });

  it('stops when told to', async () => {
    let done = 0;
    const r = await collectLogoPhotos({ scans, bundles: [], open, onProgress: (d) => { done = d; }, stopped: () => done >= 1 });
    expect(done).toBe(1);
    expect(r.photos.length).toBeLessThanOrEqual(1);
  });

  it('numbers vehicles at random, not in the order they were seen', async () => {
    const two = [officer('a', 'ABC123', 'Toyota'), officer('c', 'DEF456', 'Mazda')];
    const r = await collectLogoPhotos({ scans: two, bundles: [], open: async (s) => photo(s.plate), random: () => 0 });
    expect(r.photos.map((p) => p.make)).toEqual(['Mazda', 'Toyota']);
    expect(r.photos.map((p) => p.vehicle)).toEqual(['v001', 'v002']);
  });
});

describe('the file', () => {
  it('holds only crops, makes and vehicle numbers', async () => {
    const p = (make: string, vehicle: string): LogoPhoto => ({ make, vehicle, source: 'officer', image: new Blob([`${make} crop`]) });
    const buf = await (await logoPhotosZip([p('Mercedes-Benz', 'v001'), p('Mercedes-Benz', 'v001'), p('BYD', 'v002')])).arrayBuffer();
    const names: string[] = [];
    await unzipEntry(buf, (n) => { names.push(n); return false; });
    expect(names.sort()).toEqual(['BYD/v002-1.jpg', 'Mercedes-Benz/v001-1.jpg', 'Mercedes-Benz/v001-2.jpg', 'crops.csv']);
    // The entries carry no time of their own.
    expect([...new Uint8Array(buf, 10, 4)]).toEqual([0, 0, 33, 0]);
    const csv = await unzipEntry(buf, (n) => n === 'crops.csv');
    expect(new TextDecoder().decode(csv!.data)).toBe('file,make,vehicle,source\nMercedes-Benz/v001-1.jpg,Mercedes-Benz,v001,officer\nMercedes-Benz/v001-2.jpg,Mercedes-Benz,v001,officer\nBYD/v002-1.jpg,BYD,v002,officer\n');
  });
});
