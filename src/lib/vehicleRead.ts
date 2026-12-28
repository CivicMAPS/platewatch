/**
 * Vehicle details read from a capture, to pre-fill the infringement hand-off (owner direction
 * 30/11/2026): the make from badge or model text on the car body, and the colour from the paint
 * beside the plate, and the state of registration from the state printed on the plate (NSW, VIC,
 * QLD, SA, WA, TAS, ACT, NT; plateState in plate.ts). The plate itself only ever comes from plate text; a badge is never a plate
 * (BADGE_WORDS in plate.ts). The officer confirms both reads, chooses the vehicle type and enters
 * the plate a second time.
 */
import { BADGE_WORDS, extractPlateCandidates, isPlateVariant, isRegistrationLine, isSameCarPlate, looseKey, normalisePlate, plateState, plateTokens } from './plate';
import { COLOURS } from './vehicle';

/** Badge and model words → make (VEHICLE_MAKES spelling); null for words that name no make. */
export const MAKE_OF_BADGE: Record<string, string | null> = {
  NISSAN: 'Nissan', TOYOTA: 'Toyota', HOLDEN: 'Holden', MAZDA: 'Mazda', HONDA: 'Honda', SUBARU: 'Subaru',
  SUZUKI: 'Suzuki', HYUNDAI: 'Hyundai', ISUZU: 'Isuzu', MITSUBISHI: 'Mitsubishi', LEXUS: 'Lexus',
  VOLVO: 'Volvo', SKODA: 'Skoda', TESLA: 'Tesla', HAVAL: 'GWM', PEUGEOT: 'Peugeot', RENAULT: 'Renault',
  CITROEN: 'Citroen', PORSCHE: 'Porsche', JAGUAR: 'Jaguar', CHERY: 'Chery', DODGE: 'Dodge',
  INFINITI: 'Infiniti', GENESIS: 'Genesis', CUPRA: 'Cupra', POLESTAR: 'Polestar', VOLKSWAGEN: 'Volkswagen',
  MERCEDES: 'Mercedes-Benz', CHEVROLET: 'Chevrolet', CHRYSLER: 'Chrysler',
  COROLLA: 'Toyota', CAMRY: 'Toyota', HILUX: 'Toyota', PRADO: 'Toyota', YARIS: 'Toyota', KLUGER: 'Toyota',
  LANDCRUISER: 'Toyota', RANGER: 'Ford', EVEREST: 'Ford', NAVARA: 'Nissan', XTRAIL: 'Nissan',
  PATROL: 'Nissan', QASHQAI: 'Nissan', OUTLANDER: 'Mitsubishi', TRITON: 'Mitsubishi', PAJERO: 'Mitsubishi',
  FORESTER: 'Subaru', OUTBACK: 'Subaru', IMPREZA: 'Subaru', COMMODORE: 'Holden', COLORADO: 'Holden',
  TUCSON: 'Hyundai', SPORTAGE: 'Kia', CERATO: 'Kia', SORENTO: 'Kia', TIGUAN: 'Volkswagen',
  AMAROK: 'Volkswagen', CIVIC: 'Honda', ACCORD: 'Honda',
  HYBRID: null, TURBO: null, DIESEL: null, SPORT: null, MOTORS: null, AUTOS: null,
};

/**
 * Makes matched only as a whole word: too short to find inside other text, or (ROVER) part of
 * another badge word. RANGEROVER is here so that it is not read as a Ford RANGER.
 */
/** Mirrored in PlateRules.java SHORT_MAKES (the native reader forwards these lines as badges). */
export const SHORT_MAKES: Record<string, string> = { FORD: 'Ford', KIA: 'Kia', AUDI: 'Audi', JEEP: 'Jeep', MAZDA: 'Mazda', BMW: 'BMW', BYD: 'BYD', LDV: 'LDV', GWM: 'GWM',
  MG: 'MG', MINI: 'Mini', RAM: 'Ram', ROVER: 'Land Rover', LANDROVER: 'Land Rover', RANGEROVER: 'Land Rover',
  GEELY: 'Geely', KGM: 'KGM', OMODA: 'Omoda', JAECOO: 'Jaecoo', ZEEKR: 'Zeekr', FIAT: 'Fiat',
  JAC: 'JAC', LEAPMOTOR: 'Leapmotor', ALFA: 'Alfa Romeo', ROMEO: 'Alfa Romeo', DEEPAL: 'Deepal', GMC: 'GMC',
  LAMBORGHINI: 'Lamborghini', MASERATI: 'Maserati', FERRARI: 'Ferrari', ASTON: 'Aston Martin', FOTON: 'Foton', BENTLEY: 'Bentley',
  LOTUS: 'Lotus', MCLAREN: 'McLaren', ROLLS: 'Rolls-Royce', DENZA: 'Denza', DAEWOO: 'Daewoo', DAIHATSU: 'Daihatsu',
  HINO: 'Hino', PROTON: 'Proton', SAAB: 'Saab', SSANGYONG: 'SsangYong',
};

/** MODEL 3, Y, S or X: Tesla's badge names no make. MODELS as one word is a dealer's. See TESLA_MODEL in PlateRules.java. */
const TESLA_BADGE = /\bM[O0]DEL ?[3YX]\b|\bM[O0]DEL S\b/;

/**
 * The make named by badge or model text in a reading ("TOYOTA | 1AB2CD", "HILUX"), or '' when none or
 * when it names several: a dealer's frame (CHRYSLER JEEP DODGE) says nothing of the car (field log
 * 29/12/2026). Long words also match with OCR look-alikes (T0Y0TA) and inside a longer line. `plate`
 * (the plate read) is skipped, and so is any line that is a registration (KIA 123): it says nothing of
 * the make.
 */
export function makeFromText(text: string, plate = ''): string {
  const makes = makesInText(text, plate);
  return makes.size === 1 ? [...makes][0]! : '';
}

/** Every make named in a reading, as makeFromText reads it. */
function makesInText(text: string, plate = ''): Set<string> {
  const own = normalisePlate(plate);
  // The plate reading itself is never a badge (a personalised plate may spell a model: TESLA3).
  const tokens = text.split(/[\n\r|]+/).filter((l) => !isRegistrationLine(l)).join(' ').toUpperCase().split(/[^A-Z0-9]+/).filter((t) => t && !(own && t === own));
  const makes = new Set<string>();
  const listed = (t: string) => {
    if (Object.hasOwn(SHORT_MAKES, t)) return void makes.add(SHORT_MAKES[t]!);
    const loose = looseKey(t);
    for (const word of BADGE_WORDS) {
      const make = MAKE_OF_BADGE[word];
      if (make && (t.includes(word) || loose.includes(looseKey(word)))) makes.add(make);
    }
  };
  if (TESLA_BADGE.test(tokens.join(' '))) makes.add('Tesla');
  tokens.forEach(listed);
  // Badge letters read with gaps (N I S S A N, T 0 Y 0 T A): try the other text joined up, look-alikes
  // too, as makeBadge in PlateRules.java does (review PW14).
  if (!makes.size) listed(tokens.join(''));
  return makes;
}

/** True when every word is a listed make or model word (spaced letters too), and nothing else. */
export function isBadgeText(text: string): boolean {
  const words = text.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const listed = (w: string) => Object.hasOwn(MAKE_OF_BADGE, w) || Object.hasOwn(SHORT_MAKES, w);
  return words.length > 0 && (words.every(listed) || listed(words.join('')));
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where to sample the paint for a plate box: the bumper either side of the plate, one plate width
 * out and a little higher and lower than the plate. The plate (white or yellow), its shadow and
 * the grille or rear window above are left out.
 */
export function paintRegions(plate: Box, image: { width: number; height: number }): Box[] {
  const w = Math.max(1, plate.width), h = Math.max(1, plate.height);
  const top = Math.max(0, Math.round(plate.y - h * 0.5));
  const bottom = Math.min(image.height, Math.round(plate.y + h * 1.5));
  const clamp = (x0: number, x1: number): Box | null => {
    const a = Math.max(0, Math.round(x0)), b = Math.min(image.width, Math.round(x1));
    return b - a >= 4 && bottom - top >= 4 ? { x: a, y: top, width: b - a, height: bottom - top } : null;
  };
  return [clamp(plate.x - w * 1.1, plate.x - w * 0.1), clamp(plate.x + w * 1.1, plate.x + w * 2.1)].filter((b): b is Box => !!b);
}

type Colour = (typeof COLOURS)[number];

/** One pixel's colour name, or null for a pixel too dark or blown out to say. */
export function pixelColour(r: number, g: number, b: number): Colour | null {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const v = max / 255, s = max ? (max - min) / max : 0;
  if (v < 0.18) return 'Black';
  if (s < 0.18 || max - min < 28) return v > 0.82 ? 'White' : v > 0.55 ? 'Silver' : v > 0.3 ? 'Grey' : 'Black';
  let hue = 0;
  if (max === r) hue = ((g - b) / (max - min)) * 60;
  else if (max === g) hue = (2 + (b - r) / (max - min)) * 60;
  else hue = (4 + (r - g) / (max - min)) * 60;
  if (hue < 0) hue += 360;
  if (hue < 15 || hue >= 340) return v < 0.45 ? 'Maroon' : 'Red';
  if (hue < 40) return v < 0.55 || s < 0.45 ? 'Brown' : 'Orange';
  if (hue < 65) return s < 0.5 ? (v < 0.6 ? 'Brown' : 'Beige') : v < 0.7 ? 'Gold' : 'Yellow';
  if (hue < 170) return 'Green';
  if (hue < 260) return 'Blue';
  return 'Purple';
}

/**
 * Paint colour from RGBA pixels: the colour most pixels agree on, when at least `minShare` of the
 * pixels agree and no other colour has as many (otherwise '' and the officer chooses). Every 2nd pixel is sampled.
 */
export function colourFromPixels(rgba: ArrayLike<number>, minShare = 0.45): { colour: string; share: number } {
  const votes = new Map<string, number>();
  let n = 0;
  for (let i = 0; i + 3 < rgba.length; i += 8) {
    const c = pixelColour(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
    if (!c) continue;
    votes.set(c, (votes.get(c) ?? 0) + 1);
    n++;
  }
  const [[colour, count] = ['', 0], [, second] = ['', 0]] = [...votes.entries()].sort((a, b) => b[1] - a[1]);
  const share = n ? count / n : 0;
  // A tie is no majority, whichever colour was counted first.
  return share >= minShare && count > second ? { colour, share } : { colour: '', share };
}

/**
 * Correct paint pixels for light and shade using the plate as a white reference (field diagnostics
 * 09/12/2026: a white car in shade was read as grey). The plate's brightest tenth of pixels is its
 * white background; each channel is scaled so that it reads as white (at most 2.5 times). A plate
 * that is not near-white and neutral (a coloured custom plate, or too dark to say) leaves the
 * pixels as they are.
 */
export function whiteBalanced(paint: ArrayLike<number>, plate: ArrayLike<number>): ArrayLike<number> {
  const ch: number[][] = [[], [], []];
  for (let i = 0; i + 3 < plate.length; i += 4) for (let c = 0; c < 3; c++) ch[c]!.push(plate[i + c]!);
  if (!ch[0]!.length) return paint;
  const ref = ch.map((xs) => { xs.sort((a, b) => a - b); return xs[Math.floor(xs.length * 0.9)]!; });
  const lo = Math.min(...ref), hi = Math.max(...ref);
  if (lo < 60 || hi - lo > 0.2 * hi) return paint;
  const gain = ref.map((r) => Math.min(2.5, 240 / r));
  const out = new Uint8ClampedArray(paint.length);
  for (let i = 0; i + 3 < paint.length; i += 4) {
    for (let c = 0; c < 3; c++) out[i + c] = paint[i + c]! * gain[c]!;
    out[i + 3] = paint[i + 3]!;
  }
  return out;
}

/** Paint colour beside a plate in a captured frame ('' when it cannot be told). */
export function vehicleColour(frame: HTMLCanvasElement, plate: Box): string {
  const ctx = frame.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '';
  const pixels: number[] = [];
  for (const r of paintRegions(plate, frame)) {
    const data = ctx.getImageData(r.x, r.y, r.width, r.height).data;
    for (let i = 0; i < data.length; i++) pixels.push(data[i]!);
  }
  const px = Math.max(0, Math.round(plate.x)), py = Math.max(0, Math.round(plate.y));
  const pw = Math.min(frame.width - px, Math.round(plate.width)), ph = Math.min(frame.height - py, Math.round(plate.height));
  const plateData = pw >= 4 && ph >= 4 ? ctx.getImageData(px, py, pw, ph).data : new Uint8ClampedArray(0);
  return colourFromPixels(whiteBalanced(pixels, plateData)).colour;
}

/**
 * State of registration from the text printed on the plate: a line other than the plate line
 * itself, beside, above or below it within the plate's width (signs and other cars' text are
 * ignored). The plate line counts too when it carries a state code beside the characters
 * (VIC 1AB2CD). '' when none.
 */
export function stateNearPlate(lines: readonly (Box & { text: string })[], plate: Box): string {
  const w = plate.width, h = plate.height;
  const near = (l: Box) => {
    const cx = l.x + l.width / 2, cy = l.y + l.height / 2;
    return cx >= plate.x - w * 0.5 && cx <= plate.x + w * 1.5 && cy >= plate.y - h * 1.5 && cy <= plate.y + h * 2.5;
  };
  for (const l of lines) {
    if (!near(l)) continue;
    const s = plateState(l.text);
    if (s) return s;
  }
  return '';
}

/**
 * The make from badge lines on the same vehicle as the plate: within two plate widths either side
 * and from four plate heights above to three below (badges sit on the boot lid, tailgate or grille
 * around the plate), and not nearer another car's plate (review PW05). Badges naming different
 * makes there, or none: '' (the officer chooses).
 */
export function makeNearPlate(lines: readonly (Box & { text: string })[], plate: Box, plateText = ''): string {
  return readMakeNear(lines, plate, plateText).make;
}

/**
 * How a make read around a plate ended, for the diagnostics log (a blank make alone cannot show
 * which step to improve). `up` and `across`, for `too_far`: how far the nearest badge was from the
 * plate's centre, in plate heights (above is positive) and plate widths. Never holds the text read.
 */
export interface MakeRead {
  make: string;
  why: 'read' | 'no_text' | 'no_badge' | 'too_far' | 'conflict';
  lines: number;
  up?: number;
  across?: number;
}

const PLATE_LIKE = /^(?=.*\d)(?=.*[A-Z])[A-Z0-9]{5,8}$/;

/**
 * Whether a line could be a plate: 5 to 8 letters and digits together, not a badge (MAZDA3, KIA EV6).
 * 'maybe': only joined up with a word of four letters or more (XR6 TURBO), so more likely trim.
 */
function plateLike(text: string): 'yes' | 'maybe' | 'no' {
  if (isRegistrationLine(text)) return 'yes';
  const make = makesInText(text).size > 0, tokens = plateTokens(text);
  // Beside a badge, only a plate standing by itself: KIA EV6 joined up is no plate. Otherwise short
  // pieces side by side, however many (AB 12 CD).
  const reads = [...tokens];
  for (let i = 0; !make && i < tokens.length; i++) {
    let run = '';
    for (let j = i; j < tokens.length && !/^[A-Z]{4,}$/.test(tokens[j]!) && run.length < 8; j++) reads.push(run += tokens[j]!);
  }
  if (reads.some((r) => PLATE_LIKE.test(r) && !makesInText(r).size)) return 'yes';
  return !make && /\d/.test(text) && extractPlateCandidates(text).some((r) => PLATE_LIKE.test(r)) ? 'maybe' : 'no';
}

/**
 * Other cars' plates in the photo: plate-like lines in a box of their own. Where they are decides, not
 * what they read: clean-up can turn the next car's plate into this one's. Nor does size, as a car
 * further away has a small plate; only a doubtful line under half this plate's height is taken for
 * trim or dealer text (review of #155).
 */
function otherPlates(lines: readonly (Box & { text: string })[], plate: Box): Box[] {
  const overlaps = (l: Box) => l.x < plate.x + plate.width && l.x + l.width > plate.x && l.y < plate.y + plate.height && l.y + l.height > plate.y;
  return lines.filter((l) => {
    const like = overlaps(l) ? 'no' : plateLike(l.text);
    return like === 'yes' || (like === 'maybe' && l.height >= plate.height / 2);
  });
}

/**
 * The make to record with `plate`, the plate the officer chose, when `make` was read around the plate
 * read as `readPlate`: none when they are different cars' plates (review PW05).
 */
export function makeForPlate(make: string, readPlate: string, plate: string): string {
  const a = normalisePlate(readPlate), b = normalisePlate(plate);
  return !a || a === b || isPlateVariant(a, b) || isSameCarPlate(a, b) ? make : '';
}

/** `makeForPlate` with where the make came from: why there is none goes with the car too. */
export function readForPlate(read: { make: string; source?: MakeSource }, readPlate: string, plate: string): { make: string; source?: MakeSource } {
  return makeForPlate('same car', readPlate, plate) ? read : { make: '' };
}

/** makeNearPlate with the reason. */
export function readMakeNear(lines: readonly (Box & { text: string })[], plate: Box, plateText = ''): MakeRead {
  const w = plate.width, h = plate.height;
  const makes = new Set<string>();
  let several = false;
  const others = otherPlates(lines, plate);
  let far: { up: number; across: number } | undefined;
  for (const l of lines) {
    const cx = l.x + l.width / 2, cy = l.y + l.height / 2;
    if (cx < plate.x - w * 2 || cx > plate.x + w * 3 || cy < plate.y - h * 4 || cy > plate.y + h * 4) {
      if (!makeFromText(l.text, plateText)) continue;
      const at = { up: (plate.y + h / 2 - cy) / Math.max(1, h), across: (cx - plate.x - w / 2) / Math.max(1, w) };
      if (!far || Math.hypot(at.up, at.across) < Math.hypot(far.up, far.across)) far = at;
      continue;
    }
    const named = makesInText(l.text, plateText);
    const from = (b: Box) => Math.hypot(b.x + b.width / 2 - cx, b.y + b.height / 2 - cy);
    if (!named.size || others.some((o) => from(o) < from(plate))) continue;
    // A dealer's line of several makes decides nothing: another badge on the car may.
    if (named.size === 1) makes.add([...named][0]!);
    else several = true;
  }
  const n = lines.length;
  if (makes.size === 1) return { make: [...makes][0]!, why: 'read', lines: n };
  if (makes.size || several) return { make: '', why: 'conflict', lines: n };
  if (far) return { make: '', why: 'too_far', lines: n, up: Math.round(far.up * 10) / 10, across: Math.round(far.across * 10) / 10 };
  return { make: '', why: n ? 'no_badge' : 'no_text', lines: n };
}

/**
 * Where a state of registration came from: read on the plate, the patrol area's state (field test
 * item 3), or set by the officer at review (interstate vehicles are common: an inferred state is
 * shown for checking, never treated as read).
 */
export type StateSource = 'ocr' | 'inferred' | 'officer';

/**
 * `logo`: the logo alone gave the make. `officer`: set on the saved record. `unclear`: badge text and
 * logo differ, so there is no make until the officer sets one. Absent: badge text or, by `vehicleSource`, the officer.
 */
export type MakeSource = 'logo' | 'officer' | 'unclear';
export type VehicleRead = { make?: string; makeSource?: MakeSource; colour?: string; registrationState?: string; stateSource?: StateSource };

/** Make, colour and state read from a capture, as stored on the scan record (empty fields left out, but not why there is no make). */
export function vehicleRead(make: string, colour: string, registrationState = '', stateSource?: StateSource, makeSource?: MakeSource): VehicleRead | undefined {
  const out = { ...(make ? { make } : {}), ...(makeSource && (make || makeSource !== 'logo') ? { makeSource } : {}), ...(colour ? { colour } : {}), ...(registrationState ? { registrationState, ...(stateSource ? { stateSource } : {}) } : {}) };
  return Object.keys(out).length ? out : undefined;
}

/**
 * A record with a make read after it was saved (a late patrol badge, or its photo). Fills a blank
 * only: never over a make already there, nor on a sighting whose vehicle the officer set, nor where
 * badge text and logo differed: that is itself noted where there is no make ('' with `unclear`).
 */
export function withReadMake<T extends Sighted>(scan: T, make: string, makeSource?: MakeSource): T {
  if (!make && makeSource !== 'unclear') return scan;
  if (scan.vehicleRead?.make || officerMake(scan) || scan.vehicleRead?.makeSource === 'unclear') return scan;
  return { ...scan, vehicleRead: { ...scan.vehicleRead, ...(make ? { make } : {}), ...(makeSource ? { makeSource } : {}) } };
}

export type Sighted = { vehicleRead?: VehicleRead; vehicleSource?: 'inherited' | 'officer' };
export type VehicleFrom = { make?: string[]; colour?: string[]; state?: string[] };
/** A saved sighting, with where each part of its vehicle came from. */
export type Shared = Sighted & { id: string; vehicleFrom?: VehicleFrom; autoVehicleRead?: VehicleRead };
/** The officer chose this make, or that there is none. */
const officerMake = (scan: Sighted) => scan.vehicleSource === 'officer' || scan.vehicleRead?.makeSource === 'officer';

/**
 * A record once badge text has been read as well: `make` is what text and logo together give, '' when
 * they disagree. It replaces a make from the logo alone; otherwise as `withReadMake`. A disagreement
 * is noted (`unclear`), so a later read, also after a restart, does not bring a rejected make back.
 */
export function withSettledMake<T extends Sighted>(scan: T, make: string): T {
  const source = scan.vehicleRead?.makeSource;
  if (officerMake(scan) || source === 'unclear') return scan;
  if (source !== 'logo' && (make || scan.vehicleRead?.make)) return withReadMake(scan, make);
  const { make: _logo, makeSource: _source, ...rest } = scan.vehicleRead ?? {};
  return { ...scan, vehicleRead: { ...rest, ...(make ? { make } : { makeSource: 'unclear' }) } };
}

/** The officer's make on a saved sighting; '' for none. The colour and state stay as they are. */
export function withOfficerMake(read: VehicleRead | undefined, make: string): VehicleRead {
  const { make: _old, ...rest } = read ?? {};
  return { ...rest, ...(make ? { make } : {}), makeSource: 'officer' };
}

/**
 * The state of registration for a capture: the state OCR read on the plate, else the patrol area's
 * state flagged as inferred (owner decision 2026-12-04). '' with no source when neither is known.
 */
export function resolveState(ocrState: string, areaState: string): { state: string; stateSource?: StateSource } {
  if (ocrState) return { state: ocrState, stateSource: 'ocr' };
  return areaState ? { state: areaState, stateSource: 'inferred' } : { state: '' };
}

/** The patrol area's state: an imported list's release state, else the device's default state. */
export function areaStateOf(list: { type: string; areaState?: string } | null | undefined, defaultState: string): string {
  return (list?.type === 'timed' && list.areaState) || defaultState || '';
}

/** Two reads of one vehicle merged (later wins), except that a state read on the plate beats an inferred one. */
export function mergeReads(earlier: VehicleRead | undefined, later: VehicleRead | undefined): VehicleRead {
  const out: VehicleRead = { ...earlier, ...later };
  if (later?.make && !later.makeSource) delete out.makeSource;
  if (later?.stateSource === 'inferred' && earlier?.stateSource !== 'inferred' && earlier?.registrationState) {
    out.registrationState = earlier.registrationState;
    if (earlier.stateSource) out.stateSource = earlier.stateSource;
    else delete out.stateSource;
  }
  return out;
}

/**
 * Field test 2026-12-08 item 3 (owner): a re-sighting takes make and colour from the first
 * sighting (5 of 9 automatic colours changed between passes; make was blank on 6 of 9). The
 * automatic read of the re-sighting never overwrites them, and only ever pre-fills a first
 * sighting. The state is merged as before (a state read on the plate beats an inferred one).
 * Badge text and logo that differ on this photo are noted when there is no make to take.
 */
export function inheritVehicle(first: VehicleRead | undefined, auto: VehicleRead | undefined): VehicleRead | undefined {
  const merged = mergeReads(first, auto);
  delete merged.make;
  delete merged.colour;
  const source = first?.makeSource ?? (!first?.make && auto?.makeSource === 'unclear' ? 'unclear' : undefined);
  return vehicleRead(first?.make ?? '', first?.colour ?? '', merged.registrationState ?? '', merged.stateSource, source);
}

/**
 * Make and colour to show for a sighting (pickers, hand-off): its own when inherited or set by the
 * officer, a first sighting's automatic read, else (a re-sighting saved before 1.3.0) the first
 * sighting's. The state as mergeReads.
 */
export function sightingVehicle(
  scan: { vehicleRead?: VehicleRead; vehicleSource?: 'inherited' | 'officer' },
  first?: { vehicleRead?: VehicleRead; vehicleSource?: 'inherited' | 'officer' },
): VehicleRead {
  const state = mergeReads(first?.vehicleRead, scan.vehicleRead);
  const own = ownVehicle(scan, first).vehicleRead;
  delete state.makeSource;
  return { ...state, make: own?.make ?? '', ...(own?.makeSource ? { makeSource: own.makeSource } : {}), colour: own?.colour ?? '' };
}

/** The sighting whose make and colour are shown for `scan`. */
const ownVehicle = (scan: Sighted, first?: Sighted): Sighted => (scan.vehicleSource || !first ? scan : first);

/** Where the make shown for a sighting came from. */
export function makeSourceLabel(scan: Sighted, first?: Sighted): string {
  const own = ownVehicle(scan, first);
  if (officerMake(own)) return 'Set by officer';
  if (own.vehicleRead?.makeSource === 'unclear') return 'Badge and logo differ';
  if (!own.vehicleRead?.make) return 'Not read';
  return own.vehicleRead.makeSource === 'logo' ? 'Read from the logo' : 'Read from the badge';
}

/**
 * The state of registration a record screen shows. A sighting with an issued infringement is locked:
 * it shows what it holds itself, as frozen at issue, never a later correction of the first sighting
 * merged in (PR 26 review). Otherwise as `sightingVehicle`.
 */
export function recordVehicle(
  scan: { vehicleRead?: VehicleRead; vehicleSource?: 'inherited' | 'officer' },
  first: { vehicleRead?: VehicleRead; vehicleSource?: 'inherited' | 'officer' } | undefined,
  locked: boolean,
): VehicleRead {
  const read = sightingVehicle(scan, first);
  if (!locked || !scan.vehicleRead?.registrationState) return read;
  const { registrationState, stateSource } = scan.vehicleRead;
  const out: VehicleRead = { ...read, registrationState };
  if (stateSource) out.stateSource = stateSource;
  else delete out.stateSource;
  return out;
}

/** Why a sighting shows the state it does: read on the plate, assumed from the area (to check), or set by the officer. */
export function stateSourceLabel(read: VehicleRead): string {
  if (!read.registrationState) return 'Not read';
  return read.stateSource === 'officer' ? 'Set by officer' : read.stateSource === 'ocr' ? 'Read on the plate' : 'Assumed from the patrol area: check the plate';
}

/**
 * The officer's state of registration on a saved sighting (a wrong OCR or inferred state on the
 * record). Make and colour are kept as they are; the state is marked as the officer's, so a later
 * merge (mergeReads) never replaces it with an inferred one.
 */
export function withOfficerState(read: VehicleRead | undefined, state: string): VehicleRead {
  return { ...read, registrationState: state, stateSource: 'officer' };
}

/* A make, colour or state is shared across a timing. Each keeps the sighting it came from, so that
 * a sighting found to be another car takes only its own along (review of PR #201). */

const FIELDS = { make: ['make', 'makeSource'], colour: ['colour'], state: ['registrationState', 'stateSource'] } as const;
type Part = keyof typeof FIELDS;
const PARTS = Object.keys(FIELDS) as Part[];
const only = (read: VehicleRead | undefined, part: Part): VehicleRead =>
  Object.fromEntries(FIELDS[part].flatMap((f) => (read?.[f] ? [[f, read[f]]] : [])));
const without = (read: VehicleRead | undefined, part: Part): VehicleRead => {
  const out: VehicleRead = { ...read };
  for (const f of FIELDS[part]) delete out[f];
  return out;
};
const filled = (read: VehicleRead) => Object.keys(read).length > 0;

/**
 * A record saved before origins were kept, with them: make and colour inherited, or confirmed on two
 * sightings together, are those of the timing's first sighting. Always its ID: a stand-in, once saved,
 * would match no sighting later (Codex P2 on PR #201).
 */
export const withOrigins = <T extends Shared>(scan: T, firstId: string | undefined): T =>
  scan.vehicleFrom || !scan.vehicleSource || !firstId ? scan : { ...scan, vehicleFrom: { make: [firstId], colour: [firstId] } };

/** `next`, which is `row` with one part set from the sighting `from` (or two confirmed together): that is noted, and the row's own is kept underneath. */
export function sharedFrom<T extends Shared>(row: T, next: T, part: Part, from: string | string[]): T {
  if (next === row) return row;
  const origins = { ...row.vehicleFrom }, own = only(row.vehicleRead, part);
  const keep = from !== row.id && !origins[part] && filled(own);
  // A blank too: the officer can leave the colour out of what both share.
  if (from !== row.id) origins[part] = [from].flat();
  else delete origins[part];
  return { ...next, vehicleFrom: origins, ...(keep ? { autoVehicleRead: { ...without(row.autoVehicleRead, part), ...own } } : {}) };
}

/** `scan`, given the make of the saved record `now` (withStoredMake in db.ts): where that came from goes with it. */
export function withMakeOrigin<T extends Shared>(scan: T, now: Shared): T {
  if (!now.vehicleFrom) return scan;
  const origins = { ...(scan.vehicleFrom ?? now.vehicleFrom) };
  if (now.vehicleFrom.make) origins.make = now.vehicleFrom.make;
  else delete origins.make;
  const own = only(now.autoVehicleRead, 'make');
  return { ...scan, vehicleFrom: origins, ...(filled(own) ? { autoVehicleRead: { ...scan.autoVehicleRead, ...own } } : {}) };
}

/** The vehicle of a re-sighting that read `own` from its photo: as `inheritVehicle`, with what came from `first`. */
export function inheritFrom(first: Shared | undefined, own: VehicleRead | undefined): Pick<Shared, 'vehicleRead' | 'vehicleFrom' | 'autoVehicleRead'> & { vehicleSource: 'inherited' } {
  const read = inheritVehicle(first?.vehicleRead, own), origins: VehicleFrom = {};
  for (const part of first ? PARTS : []) {
    const has = only(read, part);
    // Make and colour are the first's wherever it has them; a state may be read alike on both.
    const theirs = part === 'state' ? JSON.stringify(has) !== JSON.stringify(only(own, part)) : filled(only(first!.vehicleRead, part));
    if (filled(has) && theirs) origins[part] = withOrigins(first!, first!.id).vehicleFrom?.[part] ?? [first!.id];
  }
  return { ...(read ? { vehicleRead: read } : {}), vehicleSource: 'inherited', vehicleFrom: origins, ...(own && filled(own) ? { autoVehicleRead: own } : {}) };
}

/** What is left of a sighting's vehicle without the parts `gone` says came from elsewhere: its own read of those. */
function ownRead(scan: Shared, gone: (from: string[]) => boolean, firstId?: string, parts = PARTS): { read: VehicleRead; origins: VehicleFrom; changed: boolean } {
  const origins = { ...withOrigins(scan, firstId).vehicleFrom };
  let read: VehicleRead = { ...scan.vehicleRead }, changed = false;
  for (const part of parts) {
    if (!origins[part] || !gone(origins[part]!)) continue;
    read = { ...without(read, part), ...only(scan.autoVehicleRead, part) };
    delete origins[part];
    changed = true;
  }
  return { read, origins, changed };
}

/**
 * A sighting whose corrected plate takes it out of its timing (first sighting `firstId`): only its own
 * make, colour and state go along, then those of the timing it joins, by that timing's earlier `first`
 * sighting. A make the officer set on this record itself stays.
 */
export function movedVehicle<T extends Shared>(scan: T, firstId: string | undefined, first?: Shared): T {
  const { vehicleRead: _read, vehicleSource: _source, vehicleFrom: _from, autoVehicleRead: _auto, ...rest } = scan;
  const { read } = ownRead(scan, () => true, firstId);
  // Blank only because it followed a blank first sighting: this photo's own read.
  for (const part of PARTS) if (!filled(only(read, part))) Object.assign(read, only(scan.autoVehicleRead, part));
  const own = filled(read) ? read : undefined;
  if (!first) return { ...rest, ...(own ? { vehicleRead: own } : {}) } as T;
  const joined = inheritFrom(first, own);
  if (own?.makeSource === 'officer') {
    joined.vehicleRead = { ...without(joined.vehicleRead, 'make'), ...only(own, 'make') };
    delete joined.vehicleFrom!.make;
  }
  return { ...rest, ...joined } as T;
}

/** A sighting that stays when `leftId` turns out to be another car: without what came from there. */
export function withoutSighting<T extends Shared>(row: T, leftId: string, firstId?: string, parts?: Part[]): T {
  const { read, origins, changed } = ownRead(row, (from) => from.includes(leftId), firstId, parts);
  if (!changed) return row;
  const next: T = { ...row, vehicleRead: read, vehicleFrom: origins };
  // Without the make the officer confirmed, what is left is a read again.
  if (row.vehicleSource === 'officer' && read.makeSource !== 'officer') {
    if (row.id === firstId) delete next.vehicleSource;
    else next.vehicleSource = 'inherited';
  }
  return next;
}

/**
 * Badge text and logo differ on the photo of `source`: noted on that sighting and on those that inherit
 * from it, never on an earlier one, whose photo showed nothing of the kind. A make its logo gave to
 * others is taken back; one that another photo gave stays on them.
 */
export function withDisagreement<T extends Shared>(row: T, source: T): T {
  const later = source.vehicleSource === 'inherited';
  if (row.id === source.id) return later && row.vehicleRead?.make && row.vehicleFrom?.make ? row : sharedFrom(row, withSettledMake(row, ''), 'make', source.id);
  const others = !!row.vehicleRead?.make && !row.vehicleFrom?.make?.includes(source.id);
  if (!later && row.vehicleSource === 'inherited') return others ? row : sharedFrom(row, withSettledMake(row, ''), 'make', source.id);
  return row.vehicleRead?.makeSource === 'logo' ? withoutSighting(row, source.id, undefined, ['make']) : row;
}

/**
 * The officer's make and colour, confirmed on a comparison with the sighting `other` (`firstId`: the
 * timing's first): of both together, so neither keeps them if one is another car.
 */
export function confirmedVehicle<T extends Shared>(scan: T, make: string, colour: string, other: string, firstId: string): T {
  const row = withOrigins(scan, firstId);
  const made = sharedFrom(row, { ...row, vehicleRead: withOfficerMake(row.vehicleRead, make), vehicleSource: 'officer' }, 'make', [scan.id, other]);
  return sharedFrom(made, { ...made, vehicleRead: { ...without(made.vehicleRead, 'colour'), ...(colour ? { colour } : {}) } }, 'colour', [scan.id, other]);
}
