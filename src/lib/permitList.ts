/**
 * The disability & PX2 permit list (owner direction 09/12/2026): every disability or PX2 tag on the
 * device, and permits an officer adds by hand. The council's data holds only the permits its state
 * issued, so interstate disability and PX2 permits are added here, by plate.
 *
 * A permit added here is a known-vehicle tag like one left by a "Disability permit displayed"
 * dismissal: the first scan of the plate (and the first on each later day) asks the officer to check
 * the vehicle for the displayed permit. Confirmed: twice the allowance in timed spaces, paid and
 * not paid; a PX2 permit gives no access to disability-only spaces; statutory spaces never.
 */
import { normalisePlate, plateKey } from './plate';
import { localDateString } from './time';
import { REGISTRATION_STATES } from './vehicle';
import { permitDatesInvalid, validPermitDate } from './permit';
import type { FlagPermit, ManualPermitKind, PermitType, PlateFlag } from './types';

/** Permit types a tag's permit details may name (permits added at the vehicle). */
const PERMIT_TYPES: readonly PermitType[] = ['RPA', 'RSP', 'RP', 'FS', 'CS'];

export const MANUAL_PERMIT_KINDS: readonly { kind: ManualPermitKind; label: string; hint: string }[] = [
  { kind: 'disability', label: 'Disability permit', hint: 'Double time in timed spaces; prescribed time in disability spaces.' },
  { kind: 'px2', label: 'PX2 permit', hint: 'Double time in all green signed spaces, paid and not paid. No access to disability spaces.' },
];

export const PERMIT_STATES = REGISTRATION_STATES;

export interface ManualPermitInput {
  plate: string;
  kind: ManualPermitKind;
  state?: string;
  number?: string;
  expires?: string;
  /**
   * When the vehicle was seen with the permit displayed (a permits CSV's optional observed_at).
   * The tag dates from then, so a removal made on the device after it is not undone by the import.
   */
  observedAt?: number;
}

/** Why a permit cannot be added as entered, or null. */
export function manualPermitError(input: ManualPermitInput, today: string): string | null {
  const plate = normalisePlate(input.plate);
  if (!plate) return 'Enter the vehicle’s number plate.';
  if (plate.length < 2 || plate.length > 10) return 'A number plate has 2 to 10 letters and digits.';
  if (input.kind !== 'disability' && input.kind !== 'px2') return 'Choose Disability or PX2.';
  if (input.state && !(PERMIT_STATES as readonly string[]).includes(input.state)) return 'Choose the issuing state or territory.';
  if ((input.number ?? '').trim().length > 40) return 'The permit number is too long.';
  if (input.expires) {
    // A real calendar date: 2027-02-31 and 2026-02-29 are refused (Date.parse would roll them over).
    if (!validPermitDate(input.expires)) return 'Enter the expiry as a real date.';
    if (input.expires < today) return 'This permit has already expired.';
  }
  return null;
}

/** The tag a hand-entered permit becomes; the first scan of the plate asks for the vehicle check. */
export function manualPermitFlag(input: ManualPermitInput, at: number): PlateFlag {
  const plate = normalisePlate(input.plate);
  const permit: FlagPermit = {
    ...(input.number?.trim() ? { number: input.number.trim().toUpperCase() } : {}),
    ...(input.state ? { state: input.state } : {}),
    ...(input.expires ? { expires: input.expires } : {}),
  };
  return {
    key: plateKey(plate),
    plate,
    kind: input.kind,
    createdAt: input.observedAt ?? at,
    sourceScanId: '',
    confirmedDay: '',
    source: 'manual',
    ...(Object.keys(permit).length ? { permit } : {}),
  };
}

/** Keys of the permits dated by an observation (observed_at), for putPermitFlags' `observed`. */
export function observedPermitKeys(inputs: readonly ManualPermitInput[]): Set<string> {
  return new Set(inputs.filter((x) => x.observedAt !== undefined).map((x) => plateKey(normalisePlate(x.plate))));
}

/** Disability and PX2 tags (the permit list), newest first. */
export function permitListEntries(flags: PlateFlag[]): PlateFlag[] {
  return flags.filter((f) => f.kind === 'disability' || f.kind === 'px2').sort((a, b) => b.createdAt - a.createdAt);
}

/** A listed permit came with an impossible date (review R04): kept for review, never applied. */
export function permitDateInvalid(f: PlateFlag): boolean {
  return permitDatesInvalid(f.permit);
}

/** A listed permit's expiry has passed (it no longer applies at a scan). */
export function permitExpired(f: PlateFlag, at: number): boolean {
  return !!f.permit?.expires && f.permit.expires < localDateString(at);
}

/** Text fields of a permit from a backup or the backend (unknown keys and bad values dropped). */
export function flagPermit(v: unknown): { permit?: FlagPermit } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const src = v as Record<string, unknown>;
  const text = (x: unknown, max: number) => (typeof x === 'string' ? x.trim().slice(0, max) : '');
  const number = text(src.number, 40);
  const state = text(src.state, 3).toUpperCase();
  const expires = text(src.expires, 10);
  const validFrom = text(src.validFrom, 10);
  // A supplied date must be a real one (review R04): 2027-02-31 is not dropped as if none were given
  // (an undated tag applies), it marks the tag invalid so that it does not apply until re-entered.
  const invalidDate = src.invalidDate === true || [expires, validFrom].some((d) => d !== '' && !validPermitDate(d));
  // A permit added at the vehicle (src/lib/fieldPermit.ts) also carries its start and types.
  const types = Array.isArray(src.types) ? [...new Set(src.types.filter((t): t is PermitType => typeof t === 'string' && (PERMIT_TYPES as readonly string[]).includes(t)))] : [];
  const permit: FlagPermit = {
    ...(number ? { number } : {}),
    ...((PERMIT_STATES as readonly string[]).includes(state) ? { state } : {}),
    // Kept as written when in the date shape, even impossible (marked invalid above): handsets before
    // 1.6.7 ignore the mark and compare the text, so a past one still reads as expired there.
    ...(/^\d{4}-\d{2}-\d{2}$/.test(expires) ? { expires } : {}),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(validFrom) ? { validFrom } : {}),
    ...(types.length ? { types } : {}),
    ...(invalidDate ? { invalidDate: true as const } : {}),
  };
  return Object.keys(permit).length ? { permit } : {};
}
