/**
 * Vehicle details in the structure infringement issuance requires (owner direction 23/11/2026):
 * Licence plate, Registration type, Make, Type, Colour — and the second entry of the licence
 * plate, made after the other details and checked against the first.
 */
import makesData from '../data/vehicle-makes.json';
import { normalisePlate } from './plate';
import type { VehicleDetails } from './types';

/** Registration type (fixed list, permit schema / infringement structure). */
export const REGISTRATION_TYPES = [
  ['private', 'Private'],
  ['commercial', 'Commercial'],
  ['company', 'Company'],
  ['lease', 'Lease'],
  ['diplomatic', 'Diplomatic'],
  ['other', 'Other'],
] as const;

/** Vehicle type (body type), fixed list for real use. */
export const VEHICLE_TYPES = [
  ['sedan', 'Sedan'],
  ['hatchback', 'Hatchback'],
  ['suv', 'SUV'],
  ['wagon', 'Wagon'],
  ['coupe', 'Coupe'],
  ['convertible', 'Convertible'],
  ['ute', 'Ute'],
  ['van', 'Van'],
  ['people_mover', 'People mover'],
  ['light_truck', 'Light truck'],
  ['truck', 'Truck'],
  ['bus', 'Bus'],
  ['motorcycle', 'Motorcycle'],
  ['scooter', 'Scooter'],
  ['other', 'Other'],
] as const;

export const REGISTRATION_STATES = ['VIC', 'NSW', 'QLD', 'SA', 'WA', 'TAS', 'ACT', 'NT'] as const;

const codeOf = (list: readonly (readonly [string, string])[], v: string | undefined): string | null => {
  const x = (v ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!x) return '';
  return list.find(([c, l]) => c === x || l.toLowerCase().replace(/\s+/g, '_') === x)?.[0] ?? null;
};

/** Registration type code for a value (code or label, any case); '' when blank; null when not on the list. */
export const registrationTypeCode = (v: string | undefined) => codeOf(REGISTRATION_TYPES, v);
/** Vehicle type code for a value; '' when blank; null when not on the list. */
export const vehicleTypeCode = (v: string | undefined) => codeOf(VEHICLE_TYPES, v);
export const registrationTypeLabel = (c: string) => REGISTRATION_TYPES.find(([k]) => k === c)?.[1] ?? c;
export const vehicleTypeLabel = (c: string) => VEHICLE_TYPES.find(([k]) => k === c)?.[1] ?? c;

/**
 * Vehicle makes, best-selling first (field test 2026-12-08 item 3): the order of the latest annual
 * Australian new-vehicle sales, kept as data in src/data/vehicle-makes.json.
 */
export const VEHICLE_MAKES: readonly string[] = [...makesData.makes, ...makesData.notSoldIn2025];
export const COLOURS = [
  'White', 'Black', 'Silver', 'Grey', 'Blue', 'Red', 'Green', 'Yellow', 'Orange', 'Brown', 'Gold', 'Beige',
  'Purple', 'Maroon', 'Other',
];

export const EMPTY_VEHICLE: VehicleDetails = { registrationType: '', make: '', bodyType: '', colour: '', registrationState: 'VIC' };

/** The vehicle details held on a hot-list or permit entry (missing fields empty). */
export function vehicleOf(e: Partial<VehicleDetails>): VehicleDetails {
  return { registrationType: e.registrationType ?? '', make: e.make ?? '', bodyType: e.bodyType ?? '', colour: e.colour ?? '', registrationState: e.registrationState || 'VIC' };
}

export function hasVehicle(v: Partial<VehicleDetails>): boolean {
  return !!(v.registrationType || v.make || v.bodyType || v.colour);
}

/** All four details entered (required before the plate is entered again at issue). */
export function vehicleComplete(v: VehicleDetails): boolean {
  return !!(v.registrationType.trim() && v.make.trim() && v.bodyType.trim() && v.colour.trim());
}

/** "Colour Make Type · Registration type · State", for display. */
export function describeVehicle(v: Partial<VehicleDetails>): string {
  const main = [v.colour, v.make, v.bodyType ? vehicleTypeLabel(v.bodyType) : ''].filter((x) => x?.trim()).join(' ');
  return [main, v.registrationType ? registrationTypeLabel(v.registrationType) : '', v.registrationState && v.registrationState !== 'VIC' ? v.registrationState : ''].filter(Boolean).join(' · ');
}

/** Trimmed details, empty fields left out (for storage on allow entries). */
export function compactVehicle(v: Partial<VehicleDetails>): Partial<VehicleDetails> {
  const out: Partial<VehicleDetails> = {};
  for (const k of ['registrationType', 'make', 'bodyType', 'colour', 'registrationState'] as const) {
    const x = v[k]?.trim();
    if (x) out[k] = x;
  }
  return out;
}

/**
 * Second entry of the licence plate: compared with the first exactly (spaces and case ignored,
 * no look-alike tolerance). `mismatch` is flagged and blocks issue until corrected.
 */
export function plateReentry(first: string, second: string): 'pending' | 'match' | 'mismatch' {
  const b = normalisePlate(second);
  if (!b) return 'pending';
  return normalisePlate(first) === b ? 'match' : 'mismatch';
}

/**
 * Type-to-complete (8 Dec item 3): the options matching what was typed, prefix matches first, each
 * group in list order (makes: best-selling first), at most `max`. Case and spaces/hyphens ignored.
 */
export function complete(options: readonly string[], typed: string, max = 6): string[] {
  const norm = (x: string) => x.toLowerCase().replace(/[\s-]+/g, '');
  const t = norm(typed);
  if (!t) return options.slice(0, max);
  const prefix = options.filter((o) => norm(o).startsWith(t));
  const inside = options.filter((o) => !norm(o).startsWith(t) && norm(o).includes(t));
  return [...prefix, ...inside].slice(0, max);
}

/** The option spelled as on the list when one matches what was typed (case-insensitive), else the text as typed. */
export function canonicalOption(options: readonly string[], typed: string): string {
  const t = typed.trim();
  return options.find((o) => o.toLowerCase() === t.toLowerCase()) ?? t;
}

export type FromScanKey = 'make' | 'colour' | 'registrationState' | 'registrationType';

/**
 * The vehicle the infringement hand-off starts from (owner 09/12/2026: the form was left for the
 * officer to fill): an exact hot-list or permit entry's details win; the sighting's read make,
 * colour and state fill the gaps; a blank registration type starts as Private, the usual case.
 * `fromScan` names what came from the scan or the default, for the officer to check.
 */
export function handoffVehicleFrom(entry: Partial<VehicleDetails> | undefined, read: { make?: string; colour?: string; registrationState?: string }): { vehicle: VehicleDetails; fromScan: FromScanKey[] } {
  const registered = vehicleOf(entry ?? {});
  // vehicleOf defaults the state to VIC: only an entry's own state counts as registered.
  const entryState = entry?.registrationState ?? '';
  const make = registered.make || canonicalOption(VEHICLE_MAKES, read.make ?? '');
  const colour = registered.colour || canonicalOption(COLOURS, read.colour ?? '');
  const fromScan: FromScanKey[] = [];
  if (!registered.make && make) fromScan.push('make');
  if (!registered.colour && colour) fromScan.push('colour');
  if (!entryState && read.registrationState) fromScan.push('registrationState');
  if (!registered.registrationType) fromScan.push('registrationType');
  return {
    vehicle: { ...registered, make, colour, registrationType: registered.registrationType || 'private', registrationState: entryState || read.registrationState || registered.registrationState },
    fromScan,
  };
}
