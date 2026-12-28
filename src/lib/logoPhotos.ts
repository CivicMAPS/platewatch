/**
 * Logo reader, step 1 (docs/superpowers/specs/2026-12-24-logo-reader-design.md): example photos of
 * the area above the plate, each with the make the officer confirmed. The export holds no plates,
 * places, times or officers. Photos are opened by the caller (logoPhotoReader.ts).
 */
import { sha256Hex } from './hash';
import { clampRect, type Rect } from './image';
import type { TextLine } from './nativeOcr';
import { canonicalPlate, comparePlates, extractPlateCandidates, fitsPlateFormat, isPlateVariant, plateKey, plateTokens } from './plate';
import type { StoredBundle } from './signer';
import type { ScanRecord } from './types';
import { isBadgeText } from './vehicleRead';
import { canonicalOption, VEHICLE_MAKES } from './vehicle';
import { zipStore } from './zip';

export type LogoScan = Pick<ScanRecord, 'id' | 'plate' | 'image' | 'vehicleRead' | 'vehicleSource'> & { meta?: ScanRecord['meta'] };
/** A stored notice, as far as its make is concerned. No record: the number was cancelled. */
export interface LogoNotice { scanId: string; number: string; record?: { vehicle: Record<string, unknown>; reissueOf?: string; test?: true } }

export interface ConfirmedMake { make: string; source: 'officer' | 'notice' }
export interface LogoPhoto extends ConfirmedMake { image: Blob; /** Random number, the same for every photo of one vehicle. */ vehicle: string }
export interface LogoPhotoSet { photos: LogoPhoto[]; unreadable: number; plateNotFound: number; noRoom: number; /** The same picture as one already taken. */ repeated: number; conflicts: number }

export interface OpenedPhoto {
  lines: readonly TextLine[];
  width: number;
  height: number;
  /** The area as a JPEG, with `cover` painted over (both in the photo's pixels). */
  crop(area: Rect, cover: readonly Rect[]): Promise<Blob>;
}
/** The photo without its data bar, and the text in it; null when it cannot be used. */
export type OpenPhoto = (scan: LogoScan) => Promise<OpenedPhoto | null>;

/**
 * The confirmed make of each vehicle, by plate: set by an officer, or on a notice. A make the app
 * read is never used, and nothing is taken from a test notice. Left out (`conflicts`): a vehicle
 * with two different confirmed makes, and a plate seen with two states on it, which is two vehicles
 * (review PW08).
 */
export function confirmedMakes(scans: readonly LogoScan[], notices: readonly (LogoNotice | StoredBundle)[]): { makes: Map<string, ConfirmedMake>; conflicts: number } {
  const found = new Map<string, ConfirmedMake[]>();
  const add = (plate: string, typed: unknown, source: ConfirmedMake['source']) => {
    const make = canonicalOption(VEHICLE_MAKES, String(typed ?? ''));
    if (VEHICLE_MAKES.includes(make)) found.set(plateKey(plate), [...(found.get(plateKey(plate)) ?? []), { make, source }]);
  };
  const states = new Map<string, Set<string>>();
  const addState = (plate: string, state: unknown) => {
    if (state) states.set(plateKey(plate), (states.get(plateKey(plate)) ?? new Set()).add(String(state)));
  };
  for (const s of scans) if (s.vehicleSource === 'officer' || s.vehicleRead?.makeSource === 'officer') add(s.plate, s.vehicleRead?.make, 'officer');
  const plates = new Map(scans.map((s) => [s.id, s.plate]));
  const issued = notices.filter((n) => !n.record?.test);
  const replaced = new Set(issued.map((n) => n.record?.reissueOf));
  for (const n of issued) {
    const plate = plates.get(n.scanId);
    if (!plate || !n.record || replaced.has(n.number)) continue;
    add(plate, n.record.vehicle.make, 'notice');
    addState(plate, n.record.vehicle.registrationState);
  }
  for (const s of scans) if (s.vehicleRead?.stateSource !== 'inferred') addState(s.plate, s.vehicleRead?.registrationState);
  const makes = new Map<string, ConfirmedMake>();
  let conflicts = 0;
  for (const [key, all] of found) {
    if (new Set(all.map((m) => m.make)).size === 1 && (states.get(key)?.size ?? 0) < 2) makes.set(key, all[0]!);
    else conflicts++;
  }
  return { makes, conflicts };
}

/** Starting values from the design; the trial sets the final ones. In plate widths. */
const AREA_WIDTH = 1.5, AREA_HEIGHT = 2.5;
/** Less than this above the plate is not worth keeping. */
const MIN_HEIGHT = 0.5;

/** Where the emblem is looked for: centred above the plate, ending just above its characters. Null when the photo has no room there. */
export function searchArea(plate: Rect, photo: { width: number; height: number }): Rect | null {
  const bottom = plate.y - plate.height * 0.15;
  if (bottom < plate.width * MIN_HEIGHT) return null;
  const left = Math.max(0, plate.x + plate.width / 2 - (plate.width * AREA_WIDTH) / 2);
  const right = Math.min(photo.width, plate.x + plate.width / 2 + (plate.width * AREA_WIDTH) / 2);
  const top = Math.max(0, bottom - plate.width * AREA_HEIGHT);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

const characters = (l: TextLine) => plateTokens(l.text).join('');
const largest = (lines: TextLine[]) => lines.sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? null;

/**
 * This vehicle's plate in the photo, the surest reading first and the largest of equals: as read;
 * after clean-up or in part of a line (ABC1Z3, 1AB X 2CD), unless the line is another registration as
 * a whole (1 ABC 123); then look-alike characters. One that differs otherwise may be the next car's.
 */
export function findPlate(lines: readonly TextLine[], plate: string): TextLine | null {
  const key = plateKey(plate), is = (c: string) => plateKey(c) === key;
  const cleaned = (l: TextLine) => {
    const whole = canonicalPlate(characters(l));
    return fitsPlateFormat(whole) ? is(whole) : extractPlateCandidates(l.text).some(is);
  };
  return largest(lines.filter((l) => is(characters(l))))
    ?? largest(lines.filter(cleaned))
    ?? largest(lines.filter((l) => characters(l).length > 3 && comparePlates(characters(l), plate) !== 'none'));
}

/**
 * Text touching the area, a little larger than read, except make and model words and an emblem read
 * as a letter or two. Any other words could be a plate (all letters, or part of one), a dealer or a business.
 */
export function platesToCover(lines: readonly TextLine[], plate: string, area: Rect): Rect[] {
  return lines
    .filter((l) => {
      const c = l.text.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (c.length > 3 && isPlateVariant(c, plate)) return true;
      return (c.length > 2 || (c.length === 2 && /\d/.test(c))) && !isBadgeText(l.text);
    })
    .map((l) => ({ x: l.x - l.width * 0.15, y: l.y - l.height * 0.25, width: l.width * 1.3, height: l.height * 1.5 }))
    .filter((r) => r.x < area.x + area.width && r.x + r.width > area.x && r.y < area.y + area.height && r.y + r.height > area.y);
}

/** Every usable photo of a vehicle whose make is confirmed, one photo at a time. */
export async function collectLogoPhotos(o: {
  scans: readonly LogoScan[];
  bundles: readonly (LogoNotice | StoredBundle)[];
  open: OpenPhoto;
  onProgress?: (done: number, total: number) => void;
  stopped?: () => boolean;
  random?: () => number;
}): Promise<LogoPhotoSet> {
  const { makes, conflicts } = confirmedMakes(o.scans, o.bundles);
  const out: LogoPhotoSet = { photos: [], unreadable: 0, plateNotFound: 0, noRoom: 0, repeated: 0, conflicts };
  const random = o.random ?? Math.random;
  // Shuffled, so a vehicle's number says nothing about when it was seen.
  const vehicles = [...makes.keys()];
  for (let i = vehicles.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [vehicles[i], vehicles[j]] = [vehicles[j]!, vehicles[i]!];
  }
  const byVehicle = new Map<string, LogoScan[]>(vehicles.map((v) => [v, []]));
  for (const s of o.scans) if (s.image.size) byVehicle.get(plateKey(s.plate))?.push(s);
  const total = [...byVehicle.values()].reduce((n, list) => n + list.length, 0);
  let done = 0, number = 0;
  const taken = new Set<string>();
  for (const [key, scans] of byVehicle) {
    let vehicle = '';
    for (const s of scans) {
      if (o.stopped?.()) return out;
      try {
        const photo = await o.open(s);
        const plate = photo && findPlate(photo.lines, s.plate);
        const area = photo && plate && searchArea(plate, photo);
        if (!photo) out.unreadable++;
        else if (!plate) out.plateNotFound++;
        else if (!area) out.noRoom++;
        else {
          const image = await photo.crop(area, platesToCover(photo.lines, s.plate, area).map((r) => clampRect(r, photo)));
          const hash = await sha256Hex(image);
          if (taken.has(hash)) out.repeated++;
          else {
            taken.add(hash);
            vehicle ||= `v${String(++number).padStart(3, '0')}`;
            out.photos.push({ ...makes.get(key)!, vehicle, image });
          }
        }
      } catch {
        out.unreadable++;
      }
      o.onProgress?.(++done, total);
    }
  }
  return out;
}

/** The export: a folder of crops for each make, and crops.csv listing them. */
export async function logoPhotosZip(photos: readonly LogoPhoto[]): Promise<Blob> {
  const files: { name: string; data: string | Uint8Array }[] = [];
  const count = new Map<string, number>();
  let csv = 'file,make,vehicle,source\n';
  for (const p of photos) {
    const n = (count.get(p.vehicle) ?? 0) + 1;
    count.set(p.vehicle, n);
    const name = `${p.make}/${p.vehicle}-${n}.jpg`;
    csv += `${name},${p.make},${p.vehicle},${p.source}\n`;
    files.push({ name, data: new Uint8Array(await p.image.arrayBuffer()) });
  }
  // A fixed date: the entries say nothing about when they were made.
  return zipStore([{ name: 'crops.csv', data: csv }, ...files], new Date(1980, 0, 1));
}
