/**
 * Permits added at the vehicle (owner direction 15/12/2026). In a permit zone, or on a timed kerb
 * that is a permit zone at the time, a vehicle with no permit on record used to have only one answer:
 * "Permit unconfirmed". The officer can now photograph the permit displayed in the vehicle; text
 * recognition on the device fills in the form, the officer checks it, and the permit is added.
 *
 * - Kept permanently and sent to CommandMAPS (owner, 15/12/2026), like a disability or PX2 permit an
 *   officer adds: a plate tag of kind `permit` with `source: 'manual'` and the permit's details
 *   (`plate_tags.tag_permit`). Supervisors see it under Tagged vehicles and remove it there; the
 *   removal reaches every handset at its next sync.
 * - The engine reads these tags as permits held for the plate (`fieldPermitList`), so the scan that
 *   added it, and every later scan, is decided as for a permit on the council's list: a valid permit
 *   that applies here is recorded as exempt at the read.
 * - A permit-displayed tag left by an overstay dismissal (no permit details) is unchanged: it still
 *   asks for the vehicle check.
 *
 * Pure: no storage, no UI.
 */
import { normalisePlate, plateKey, comparePlates } from './plate';
import { parsePermitNumber, parseAreas, permitDatesInvalid, validPermitDate } from './permit';
import type { AllowEntry, AllowList, PermitType, PlateFlag } from './types';

export const FIELD_PERMIT_LIST_ID = 'field-permits';
export const FIELD_PERMIT_LIST_NAME = 'Permits added at the vehicle';
export const FIELD_PERMIT_LABEL = 'Added at the vehicle';

/** Types an officer can give a permit whose number does not say (the council's own formats do). */
export const FIELD_PERMIT_TYPES: readonly PermitType[] = ['RPA', 'RSP', 'RP', 'CS', 'FS'];

export interface FieldPermitInput {
  plate: string;
  /** As printed on the permit. */
  permitNo: string;
  /** From the permit number when it follows a council format; otherwise chosen by the officer. */
  types: PermitType[];
  /** Issuing council's user-facing code (com, copp). */
  council: string;
  /** Residential parking area (7, 4B). Required for area permits. */
  area: string;
  /** Street of a street permit (RSP) or resident permit (RP). */
  street: string;
  /** YYYY-MM-DD; optional. */
  validFrom: string;
  /** YYYY-MM-DD; required: a permit zone only counts a dated permit. */
  validTo: string;
}

/** A permit added at the vehicle: a manual permit tag carrying an expiry date. */
export function isFieldPermit(f: Pick<PlateFlag, 'kind' | 'source' | 'permit'>): boolean {
  // A permit that came with an impossible date is never held (review R04), even with a valid expiry.
  return f.kind === 'permit' && f.source === 'manual' && !!f.permit?.expires && !permitDatesInvalid(f.permit);
}

/** The permit's types: from the number when it follows a known format, else as entered. */
export function fieldPermitTypes(permitNo: string, entered: readonly PermitType[]): PermitType[] {
  return parsePermitNumber(permitNo)?.types ?? [...new Set(entered.filter((t) => FIELD_PERMIT_TYPES.includes(t)))];
}

/**
 * Why the permit cannot be added as entered, or null. `today`: YYYY-MM-DD on the device.
 * `checkExpiry: false`: a permit added to an earlier scan, whose validity at that scan the engine
 * decides with its grace period (permitValidity), not this form check.
 */
export function fieldPermitError(input: FieldPermitInput, today: string, opts: { checkExpiry?: boolean } = {}): string | null {
  const plate = normalisePlate(input.plate);
  if (plate.length < 2 || plate.length > 10) return 'The number plate has 2 to 10 letters and digits.';
  const no = input.permitNo.trim();
  if (!no) return 'Enter the permit number as printed on the permit.';
  if (no.length > 40) return 'The permit number is too long.';
  const types = fieldPermitTypes(no, input.types);
  if (!types.length) return 'Choose the permit type.';
  if (!/^[a-z]{2,8}$/.test(input.council.trim().toLowerCase())) return 'The issuing council is not known for this kerb.';
  const area = input.area.trim();
  if (area && !parseAreas(area).every((a) => /^\d{1,2}[A-Z]?$/i.test(a.area))) return 'Enter the area as printed, e.g. 7, 4B or 23/24.';
  if ((types.includes('RPA') || types.includes('CS')) && !area) return 'Enter the parking area on the permit.';
  if (types.includes('RSP') && !input.street.trim()) return 'Enter the street on the permit.';
  if (types.includes('RP') && !area && !input.street.trim()) return 'Enter the area or the street on the permit.';
  if (!input.validTo) return 'Enter the date the permit is valid to.';
  if (!validPermitDate(input.validTo)) return 'Enter the valid-to date as a real date.';
  if (input.validFrom && !validPermitDate(input.validFrom)) return 'Enter the valid-from date as a real date.';
  if (input.validFrom && input.validFrom > input.validTo) return 'The permit starts after it ends.';
  if (opts.checkExpiry !== false && input.validTo < today) return 'This permit has expired.';
  return null;
}

/** The tag a permit added at the vehicle becomes (kept and sent to CommandMAPS). */
export function fieldPermitFlag(input: FieldPermitInput, at: number, sourceScanId: string): PlateFlag {
  const plate = normalisePlate(input.plate);
  const number = input.permitNo.trim().toUpperCase().replace(/\s+/g, '');
  // A border permit keeps each area: "23/24".
  const area = parseAreas(input.area).map((a) => a.area).join('/');
  const street = input.street.trim();
  return {
    key: plateKey(plate),
    plate,
    kind: 'permit',
    createdAt: at,
    sourceScanId,
    confirmedDay: '',
    source: 'manual',
    where: { council: input.council.trim().toLowerCase(), ...(area ? { rpa: area } : {}), ...(street ? { street } : {}) },
    permit: {
      number,
      expires: input.validTo,
      ...(input.validFrom ? { validFrom: input.validFrom } : {}),
      types: fieldPermitTypes(number, input.types),
    },
  };
}

/** A permit added at the vehicle as the permit entry the engine checks. */
export function fieldPermitEntry(f: PlateFlag): AllowEntry {
  const w = f.where ?? {};
  const p = f.permit ?? {};
  return {
    id: `field:${f.key}`,
    plate: f.plate,
    key: f.key,
    label: FIELD_PERMIT_LABEL,
    permitNo: p.number ?? '',
    validFrom: p.validFrom ?? '',
    validTo: p.expires ?? '',
    addedAt: f.createdAt,
    ...(p.types?.length ? { permitTypes: [...p.types] } : {}),
    ...(w.council ? { council: { code: w.council } } : {}),
    ...(w.rpa ? { rpa: w.rpa } : {}),
    ...(w.street ? { streets: [w.street] } : {}),
  };
}

/**
 * The permits added at the vehicle, as one allow list for the engine (none: empty). Never stored:
 * built from the tags each time, so a removal in CommandMAPS takes effect at the next sync.
 */
export function fieldPermitList(flags: readonly PlateFlag[] | undefined): AllowList[] {
  const entries = (flags ?? []).filter(isFieldPermit).map(fieldPermitEntry);
  if (!entries.length) return [];
  return [{ type: 'allow', id: FIELD_PERMIT_LIST_ID, name: FIELD_PERMIT_LIST_NAME, notes: '', createdAt: 0, updatedAt: 0, entries, source: { origin: 'officer' } }];
}

/**
 * Whether a tag already on the plate stops a permit being added here: disability, PX2 and emergency
 * tags carry rights of their own and are changed in CommandMAPS only. A permit or visitor tag, or a
 * permit added earlier (renewed), is replaced.
 */
export function fieldPermitBlockedBy(existing: Pick<PlateFlag, 'kind'> | undefined): PlateFlag['kind'] | null {
  return existing && existing.kind !== 'permit' && existing.kind !== 'visitor' ? existing.kind : null;
}

/**
 * Whether a permit just added replaces the plate's permit tag (one tag per plate). A permit added to
 * an earlier scan may be an old one (Codex review on #144): it never replaces a tag that runs later,
 * and one already expired today is kept on its scan only, not as the plate's tag. `today`: YYYY-MM-DD.
 */
export function replacesPermitTag(existing: PlateFlag | undefined, added: PlateFlag, today: string): boolean {
  const ends = added.permit?.expires ?? '';
  if (!ends || ends < today) return false;
  if (!existing || !isFieldPermit(existing)) return true;
  return (existing.permit?.expires ?? '') <= ends;
}

/* ───────────── Reading the photographed permit ───────────── */

export interface PermitRead {
  permitNo?: string;
  types?: PermitType[];
  area?: string;
  validFrom?: string;
  validTo?: string;
  /** The scanned plate printed on the permit: exactly, a look-alike, another plate, or not found. */
  plate: 'match' | 'similar' | 'other' | 'not_found';
  /** Plates read on the permit (other than the scanned one), for the officer to check. */
  otherPlates: string[];
}

const MONTHS: Record<string, number> = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DEC: 12 };

/** Digit groups read with letters in them (O for 0, I/L for 1, S for 5, B for 8). */
const digits = (s: string) => s.replace(/[OQD]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8');

function isoDate(y: number, m: number, d: number): string | null {
  const year = y < 100 ? 2000 + y : y;
  if (year < 2000 || year > 2099) return null;
  const iso = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return validPermitDate(iso) ? iso : null;
}

interface FoundDate { iso: string; at: number }

function datesIn(text: string): FoundDate[] {
  const out: FoundDate[] = [];
  const add = (iso: string | null, at: number) => { if (iso && !out.some((d) => d.at === at)) out.push({ iso, at }); };
  // 31/03/2027, 31-03-2027, 31.03.27, 31 03 2027 (Australian day first)
  for (const m of text.matchAll(/\b([0-3]?[0-9OIL])\s?[/.\-\s]\s?([01]?[0-9OIL])\s?[/.\-\s]\s?((?:20)?[0-9OIL]{2})\b/g))
    add(isoDate(Number(digits(m[3]!)), Number(digits(m[2]!)), Number(digits(m[1]!))), m.index!);
  // 2027-03-31
  for (const m of text.matchAll(/\b(20[0-9]{2})-([01][0-9])-([0-3][0-9])\b/g)) add(isoDate(Number(m[1]), Number(m[2]), Number(m[3])), m.index!);
  // 31 Mar 2027, 31 March 2027, 31-MAR-27
  for (const m of text.matchAll(/\b([0-3]?[0-9])(?:ST|ND|RD|TH)?[\s\-/]*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)[A-Z]*[\s\-/,]*((?:20)?[0-9]{2})\b/g))
    add(isoDate(Number(m[3]), MONTHS[m[2]!]!, Number(m[1])), m.index!);
  return out.sort((a, b) => a.at - b.at);
}

/** What the words just before a date say it is. */
function dateRole(text: string, at: number): 'to' | 'from' | null {
  const before = text.slice(Math.max(0, at - 28), at);
  // The nearest label wins: "Valid from 01/04/2026 to 31/03/2027" labels the second date "to".
  const to = Math.max(before.lastIndexOf('EXPIR'), before.lastIndexOf('UNTIL'), before.lastIndexOf('TILL'), before.lastIndexOf(' TO'), before.lastIndexOf('END'));
  const from = Math.max(before.lastIndexOf('FROM'), before.lastIndexOf('ISSUE'), before.lastIndexOf('START'), before.lastIndexOf('COMMENC'));
  if (to < 0 && from < 0) return null;
  return to > from ? 'to' : 'from';
}

function permitNumberIn(text: string): string | undefined {
  // City of Port Phillip: PKRP/04701/2026
  for (const m of text.matchAll(/\bP\s?K\s?([A-Z]{2})\s*\/\s*([0-9OIL]{3,6})\s*\/\s*([0-9OIL]{4})\b/g)) {
    const no = `PK${m[1]}/${digits(m[2]!)}/${digits(m[3]!)}`;
    if (parsePermitNumber(no)) return no;
  }
  // City of Melbourne: RPA-2026-0789, RSP-2026-0790/1, RPA/COMB/FS-2026-0791
  for (const m of text.matchAll(/\b((?:RPA|RSP|RP|FS|COMB)(?:\s*\/\s*(?:RPA|RSP|RP|FS|COMB))*)\s*[-–]\s*([0-9OIL]{4})\s*[-–]\s*([0-9OIL]{4})(?:\s*\/\s*([0-9]{1,2}))?\b/g)) {
    const no = `${m[1]!.replace(/\s+/g, '')}-${digits(m[2]!)}-${digits(m[3]!)}${m[4] ? `/${m[4]}` : ''}`;
    if (parsePermitNumber(no)) return no;
  }
  // Any other council: the value after "Permit no."
  const m = /PERMIT\s*(?:NO\.?|NUMBER|NUM|#)\s*[:#.]?\s*([A-Z0-9][A-Z0-9/\-]{2,24})/.exec(text);
  return m?.[1];
}

/**
 * The permit details read from the photo's text. Every value is a suggestion the officer checks
 * against the permit; nothing is kept unless they save the form.
 */
export function readPermitText(raw: string, scannedPlate: string): PermitRead {
  const text = ` ${raw.toUpperCase().replace(/[‐‑–—]/g, '-').replace(/[ \t]+/g, ' ')} `;
  const permitNo = permitNumberIn(text);
  const types = permitNo ? parsePermitNumber(permitNo)?.types : undefined;

  const area = /\b(?:AREA|RPA|PRECINCT|ZONE)\s*(?:NO\.?|NUMBER)?\s*[:#.-]?\s*([0-9OIL]{1,2}[A-Z]?)\b/.exec(text)?.[1];

  const found = datesIn(text);
  let validFrom: string | undefined;
  let validTo: string | undefined;
  const loose: string[] = [];
  for (const d of found) {
    const role = dateRole(text, d.at);
    if (role === 'to' && !validTo) validTo = d.iso;
    else if (role === 'from' && !validFrom) validFrom = d.iso;
    else loose.push(d.iso);
  }
  // Unlabelled dates: the latest is the end (the date a displayed permit is checked for), the
  // earliest the start.
  if (loose.length) {
    const sorted = [...loose].sort();
    if (!validTo && sorted[sorted.length - 1]! !== validFrom) validTo = sorted[sorted.length - 1];
    if (!validFrom && sorted.length > 1 && sorted[0]! < (validTo ?? '')) validFrom = sorted[0];
  }

  // The scanned plate on the permit, or the plates printed after a vehicle label.
  const target = normalisePlate(scannedPlate);
  // Each line without its spaces and dashes, so "1AB 2CD" and "1AB-2CD" are found too.
  const lines = text.split('\n').map(normalisePlate).filter(Boolean);
  const windows = (line: string) => Array.from({ length: Math.max(0, line.length - target.length + 1) }, (_, i) => line.slice(i, i + target.length));
  let plate: PermitRead['plate'] = 'not_found';
  if (target.length >= 2 && lines.some((l) => l.includes(target))) plate = 'match';
  else if (target.length >= 2 && lines.some((l) => windows(l).some((w) => comparePlates(w, target) === 'possible'))) plate = 'similar';
  const otherPlates: string[] = [];
  for (const m of text.matchAll(/\b(?:REGO|REGISTRATION|REG\.?|VEHICLE|PLATE)\s*(?:NO\.?|NUMBER)?\s*[:#.-]?\s*([A-Z0-9]{2,4}[ -]?[A-Z0-9]{2,4})\b/g)) {
    const p = normalisePlate(m[1]!);
    if (p && p !== target && /\d/.test(p) && !otherPlates.includes(p)) otherPlates.push(p);
  }
  if (plate === 'not_found' && otherPlates.length) plate = 'other';

  return {
    ...(permitNo ? { permitNo } : {}),
    ...(types ? { types } : {}),
    ...(area ? { area: digits(area.slice(0, -1)) + area.slice(-1).replace(/[OIL]/, (c) => digits(c)) } : {}),
    ...(validFrom ? { validFrom } : {}),
    ...(validTo ? { validTo } : {}),
    plate,
    otherPlates,
  };
}
