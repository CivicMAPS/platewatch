/**
 * Bulk import of lists: the normalised CSV templates (timed segments, allow lists, hot lists)
 * and the CivicMAPS-preview parking data files (kerbside v1, road-segment, field-survey and
 * parking-area-zone JSON).
 *
 * One timed list = one side of a road segment, or one sub-segment of a side where the signs
 * change part way along (bounded by a bay, an address or a cross street). Signs with a time
 * allowance become restrictions; signs without one (No Stopping, No Parking, an untimed Loading
 * Zone) are kept as notes, and a side or sub-segment with nothing to time is skipped and
 * reported. A segment whose rules are still to be surveyed is imported as a placeholder, so it
 * can be found and scanned against, and its restrictions added later.
 *
 * Everything here is pure; src/ui/views/importView.ts reads the files and saves the plan.
 */
import { keepSignExtent } from './untimedSigns';
import { normalisePayment, withPrunedPaidBy } from './payment';
import { uid } from './db';
import { systemSource } from './listPolicy';
import { RELEASE_SCHEMA, validateRelease, type KerbsideRelease } from './kerbsideRelease';
import { areaDatasetToRelease, isAreaDataset, releaseToDrafts } from './releaseAdapters';
import { normalisePlate, PLATE_MAX, plateKey } from './plate';
import { minutesFromCode, spaceTypeOf, spaceTypeOfRule } from './restriction';
import {
  RISK_LEVEL_LABELS,
  RISK_TAG_LABELS,
  RISK_TAGS,
  type AllowEntry,
  type AllowList,
  type HotEntry,
  type HotList,
  type KerbSection,
  type PaymentAreas,
  type PermitZoneList,
  type PlateList,
  type RiskLevel,
  type RiskTag,
  type StreetSegment,
  type StreetSide,
  type TimedList,
  type TimedRestriction,
  type UntimedControl,
  type VehicleDetails,
  type Weekday,
} from './types';
import { captureKey, captureRoads, captureToRow, capturesFromCsvRows, capturesFromKml, isCaptureHeader, isKml, pinsToSection, UNCLEAR_ROAD, type FieldCapture } from './fieldCapture';
import { compareSections, fillEnd, pointText, sameEnds, sectionAccuracy, sectionLength, sectionPlaceName, sectionSignName } from './kerbSection';
import { distanceToPoints, segmentNameKey, segmentPoints, type LatLng } from './segmentPosition';
import { compactVehicle, REGISTRATION_STATES, registrationTypeCode, vehicleOf, vehicleTypeCode } from './vehicle';
import { areaId, parseArea, parsePermitNumber, permitRecords, permitToEntry, validatePermitRecord, validPermitDate } from './permit';
import { manualPermitError, type ManualPermitInput } from './permitList';
import { localDateString } from './time';
import { parseCsv } from './csv';
import { defaultListName, describeSegment, formatBays, normName, parseBays, segmentKey, shortName } from './segmentText';

export { defaultListName, describeSegment, formatBays, normName, parseBays, segmentKey, shortName };

/* ───────────────────────────── Results ───────────────────────────── */

type Draftable<T extends PlateList> = Omit<T, 'id' | 'createdAt' | 'updatedAt'>;

/**
 * One sign (or meter) recorded on site: where its pins are, and its section when it covers part of the
 * kerb. `sources` is each placemark it was read from, as written in the row's notes.
 */
interface CapturedRow { line: number; row: Row; sources?: string[]; pins?: KerbSection; section?: KerbSection }

export interface TimedDraft {
  /** A blank provider column clears sign assignments. An omitted column leaves them alone. */
  paymentColumns?: { parkingArea: boolean; easyPark: boolean; payStay: boolean; meters: boolean };
  kind: 'timed';
  list: Draftable<TimedList>;
  /** The same published list ID is used by local import and the manager console. */
  systemId?: string;
  /**
   * From pins recorded on site: they add their signs to the kerb and say nothing of its others. The rows
   * are kept, as the kerb is made again from those whose pins are accepted. `road` tells apart two roads
   * of the same name (captureRoads).
   */
  captured?: { file: string; rows: CapturedRow[]; road: string };
  /** No timed rules yet (still to be surveyed): imported so the segment exists. */
  pending: boolean;
  /** File (and row) it came from, for the import report. */
  source: string;
}
export interface AllowDraft {
  kind: 'allow';
  list: Draftable<AllowList>;
  source: string;
}
export interface HotDraft {
  kind: 'hot';
  list: Draftable<HotList>;
  source: string;
}
/** Numbered bays (with positions) for a timed list, from the bays CSV. */
export interface BaysDraft {
  kind: 'bays';
  target: { segment: StreetSegment; externalId?: string };
  bays: number[];
  points: { bay: number; lat: number; lng: number; sign?: string }[];
  source: string;
}
/** A kerb signed only PZ (permit holders of its area, at all times), from a timed-segments CSV. */
export interface PermitZoneDraft {
  kind: 'permit_zone';
  list: Draftable<PermitZoneList>;
  source: string;
}
export type ImportDraft = TimedDraft | AllowDraft | HotDraft | BaysDraft | PermitZoneDraft;

export interface ImportIssue {
  file: string;
  /** 1-based line in a CSV file (the header is row 1). */
  row?: number;
  message: string;
}

export type ImportKind =
  | 'timed-csv'
  | 'allow-csv'
  | 'hot-csv'
  | 'bays-csv'
  | 'permits-csv'
  | 'civicmaps-kerbside'
  | 'civicmaps-road-segment'
  | 'civicmaps-survey'
  | 'civicmaps-parking-areas'
  | 'civicmaps-mixed'
  | 'civicmaps-release'
  | 'melbourne-system-lists'
  | 'area-dataset'
  | 'permits-json'
  | 'field-capture'
  | 'unknown';

export interface ImportResult {
  file: string;
  kind: ImportKind;
  drafts: ImportDraft[];
  /** Rows or records that could not be imported. */
  issues: ImportIssue[];
  /** Sides and stretches left out on purpose (nothing to time), for the report. */
  skipped: string[];
  /** CSV columns this kind of file has no use for, as written: the file imports without them. */
  unusedColumns?: string[];
  /** Disability and PX2 permits (permits CSV): tags for the permit list, not lists. */
  permits?: ManualPermitInput[];
}

/* ───────────────────────────── Templates ───────────────────────────── */

/**
 * The normalised CSV templates. docs/IMPORT-TEMPLATES.md documents each column; the files in
 * templates/ are generated from these (a test keeps them identical).
 */
export const CSV_TEMPLATES = {
  timed: {
    fileName: 'platewatch-timed-segments-template.csv',
    header:
      'segment_id,part_id,road_segment_id,patrol_zone,patrol_zone_name,road,locality,between_from,between_to,side,part_from,part_to,permit_area,parking_area,easypark_areas,paystay_zones,meter_ids,restrictions_status,control,sign_code,limit_minutes,days,start,end,exceptions,grace_minutes,list_name,notes',
    example: [
      'copp-normanby-road-from-boundary-to-montague,all,,10,,Normanby Road,South Melbourne,Boundary Street,Montague Street,both,,,,,,,,pending_field_capture,,,,,,,,,,Signs still to be surveyed',
      'copp-31065,all,31065,10,,Coventry Street,South Melbourne,Montague Street,Ferrars Street,north,,,7,,,338831065001:CVT1,,supplied,ticket,2P,120,Mon-Fri,08:00,18:00,Permit Zone 7 excepted,5,,Example – illustrative asset ID and signs; replace',
      'copp-31065,all,31065,10,,Coventry Street,South Melbourne,Montague Street,Ferrars Street,north,,,7,,,,,supplied,no_stopping,,,Mon-Fri,07:00,09:00,,,,Example – illustrative asset ID and signs; replace',
      'com-20055,bay-58-bay-72,20055,,Chinatown,Little Bourke Street,Melbourne,Swanston Street,Elizabeth Street,south,Bay 58,Bay 72,,645,,,,supplied,loading_zone,LZ 30,30,Mon-Fri,07:00,16:00,Commercial vehicles only,,,',
      'com-20055,bay-58-bay-72,20055,,Chinatown,Little Bourke Street,Melbourne,Swanston Street,Elizabeth Street,south,Bay 58,Bay 72,,645,7514,,,supplied,metered,2P,120,Sat-Sun,07:00,22:00,,,,',
    ].join('\n'),
  },
  bays: {
    fileName: 'platewatch-bays-template.csv',
    header: 'segment_id,part_id,road,between_from,between_to,side,part_from,part_to,bay,lat,lng,sign_number',
    example: [
      'com-20055,bay-58-bay-72,Little Bourke Street,Swanston Street,Elizabeth Street,south,Bay 58,Bay 72,58,-37.8127332,144.9645599,',
      'com-20055,bay-58-bay-72,Little Bourke Street,Swanston Street,Elizabeth Street,south,Bay 58,Bay 72,59,-37.8127544,144.9644881,',
      'com-20055,bay-58-bay-72,Little Bourke Street,Swanston Street,Elizabeth Street,south,Bay 58,Bay 72,61,-37.8128019,144.9643276,',
    ].join('\n'),
  },
  allow: {
    fileName: 'platewatch-allow-list-template.csv',
    header: 'list_name,plate,permit_no,council,linking_id,valid_from,valid_to,parking_area,street_number,street,address_lat,address_lng,registration_state,registration_type,type,make,colour,label',
    example: [
      'RPA 7 residents,1AB2CD,RPA-2026-0789,com,,2026-07-01,2027-06-30,7,12,Gladstone Street,,,VIC,private,sedan,Toyota,White,',
      'RPA 7 residents,XYZ789,RPA/COMB/FS-2026-0791/1,com,,01/07/2026,31/12/2026,7,3/45,Gladstone Street,,,VIC,lease,hatchback,Mazda,Blue,',
      'Street permits,STR001,RSP-2026-0790,com,,2026-07-01,2027-06-30,,8,Smith Street,,,VIC,private,suv,Kia,Silver,',
    ].join('\n'),
  },
  hot: {
    fileName: 'platewatch-hot-list-template.csv',
    header: 'list_name,plate,risk_level,risks,registration_state,registration_type,type,make,colour,notes,alert_message,owner_description',
    example: 'Officer safety,ABC123,high,Aggressive;Threats / intimidation,VIC,private,ute,Toyota,White,Approach with a second officer,Do not approach — prior aggressive male driver interaction,"Male, 40s, heavy build"',
  },
  permits: {
    fileName: 'platewatch-disability-px2-permits-template.csv',
    header: 'plate,kind,state,permit_number,expires',
    example: ['DPS123,disability,NSW,MPS-1234567,2027-06-30', 'PX2456,px2,QLD,PX2-778812,', 'ABC789,disability,SA,,'].join('\n'),
  },
} as const;

/**
 * Vehicle details from a CSV row (registration_type, make, type, colour). Older columns still read:
 * body_type → type, color → colour, and a free-text `vehicle` (older permit files) → make.
 */
function vehicleColumns(row: Record<string, string | undefined>): { vehicle: Partial<VehicleDetails>; problems: string[] } {
  const problems: string[] = [];
  // Registration type and vehicle type are fixed lists (codes or labels, any case).
  const regType = registrationTypeCode(row.registration_type);
  if (regType === null) problems.push(`registration_type "${row.registration_type}" is not private, commercial, company, lease, diplomatic or other`);
  const rawType = row.type || row.body_type || '';
  const type = vehicleTypeCode(rawType);
  if (type === null) problems.push(`type "${rawType}" is not a vehicle type on the list`);
  const state = (row.registration_state ?? '').trim().toUpperCase();
  if (state && !(REGISTRATION_STATES as readonly string[]).includes(state)) problems.push(`registration_state "${state}" is not an Australian state or territory`);
  return {
    vehicle: {
      registrationType: regType ?? '',
      make: row.make || row.vehicle || '',
      bodyType: type ?? '',
      colour: row.colour || row.color || '',
      registrationState: state || 'VIC',
    },
    problems,
  };
}

export const templateCsv = (kind: keyof typeof CSV_TEMPLATES) => `${CSV_TEMPLATES[kind].header}\n${CSV_TEMPLATES[kind].example}\n`;

/* ───────────────────────────── CSV ───────────────────────────── */

export { parseCsv };

/* ───────────────────────────── Signs, days, times ───────────────────────────── */

export type ParsedSign = { code: string; minutes: number; description: string } | { note: string; control: UntimedControl['control'] };

const NOTE_LABELS: Record<string, [string, UntimedControl['control']]> = {
  no_stopping: ['No stopping', 'no_stopping'],
  no_stopping_area: ['No stopping', 'no_stopping'],
  no_parking: ['No parking', 'no_parking'],
  clearway: ['Clearway', 'clearway'],
  bus_zone: ['Bus zone', 'bus_zone'],
  taxi_zone: ['Taxi zone', 'taxi_zone'],
  permit_zone: ['Permit zone', 'permit_zone'],
  // "PZ", as council maps and kerb plates label it.
  pz: ['Permit zone', 'permit_zone'],
  disabled: ['Disabled parking', 'accessible'],
  accessible: ['Accessible parking', 'accessible'],
  works_zone: ['Works zone', 'works_zone'],
};

const titleCase = (s: string) => s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());

/**
 * A sign as written in the CSV template ("2P", "2P Meter", "1/2P", "P15", "LZ30", "No Stopping")
 * or a CivicMAPS-preview sign type ("2p_meter", "loading_zone_30_min", "no_stopping"), with an
 * optional separate limit ("30_min").
 */
export function parseSign(input: string, limit?: string | null): ParsedSign {
  const raw = input.trim();
  const k = raw.toLowerCase().replace(/[\s-]+/g, '_');
  const limitMin = limit ? Number(/(\d+)/.exec(limit)?.[1]) : NaN;

  // Loading zones: "LZ30", "loading_zone_30_min", "Loading Zone 15 min", or a separate limit.
  const lz = /^lz_?(\d+)$/.exec(k) ?? /^loading_zone(?:_(\d+)_?(?:m|min|mins|minutes))?$/.exec(k);
  if (lz) {
    const minutes = lz[1] ? Number(lz[1]) : limitMin;
    return Number.isFinite(minutes) && minutes > 0 ? { code: `LZ${minutes}`, minutes, description: '' } : { note: 'Loading zone (no time limit given)', control: 'loading_zone' };
  }
  // "2P", "2p_meter", "1/2P", "1_2p", "P15", "2P Ticket", "15_min".
  const parts = k.split('_');
  const suffix = (from: number) => titleCase(parts.slice(from).join(' '));
  let m = /^(\d+)\/(\d+)p$/.exec(parts[0]!);
  if (m) return timedSign(`${m[1]}/${m[2]}P`, 1);
  if (/^\d+$/.test(parts[0]!) && /^\d+p$/.test(parts[1] ?? '')) return timedSign(`${parts[0]}/${parts[1]!.toUpperCase()}`, 2);
  m = /^(\d+(?:\.\d+)?)p$/.exec(parts[0]!);
  if (m) return timedSign(`${m[1]}P`, 1);
  m = /^p(\d+)$/.exec(parts[0]!);
  if (m) return timedSign(`P${m[1]}`, 1);
  // "15min", "15_min", "30 minutes".
  const joined = /^(\d+)(?:m|min|mins|minutes)$/.exec(parts[0]!);
  const separate = /^\d+$/.test(parts[0]!) && /^(?:m|min|mins|minutes)$/.test(parts[1] ?? '');
  if (joined || separate) {
    const minutes = Number(joined ? joined[1] : parts[0]);
    return { code: `${minutes} min`, minutes, description: suffix(separate ? 2 : 1) };
  }
  const known = NOTE_LABELS[k];
  if (known) return { note: known[0], control: known[1] };
  return { note: titleCase(raw), control: 'other' };

  function timedSign(code: string, descFrom: number): ParsedSign {
    const minutes = minutesFromCode(code);
    return minutes ? { code, minutes, description: suffix(descFrom) } : { note: titleCase(raw), control: 'other' };
  }
}

const DAY_INDEX: Record<string, Weekday> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const ALL_DAYS: Weekday[] = [0, 1, 2, 3, 4, 5, 6];

/** "Mon-Fri", "Sat-Sun", "Mon,Wed,Fri", "Every day", "all_days", "Weekdays". Null when unreadable. */
export function parseDays(input: string): Weekday[] | null {
  const s = input.trim().toLowerCase().replace(/_/g, ' ');
  if (!s || /^(every ?day|all days|daily|mon ?- ?sun|any day)$/.test(s)) return [...ALL_DAYS];
  if (s === 'weekdays') return [1, 2, 3, 4, 5];
  if (s === 'weekends') return [0, 6];
  const out = new Set<Weekday>();
  for (const part of s.split(/[,;&/]|\band\b/).map((p) => p.trim()).filter(Boolean)) {
    const range = /^([a-z]{3})[a-z]*\s*(?:-|–|to)\s*([a-z]{3})[a-z]*$/.exec(part);
    if (range) {
      const a = DAY_INDEX[range[1]!];
      const b = DAY_INDEX[range[2]!];
      if (a === undefined || b === undefined) return null;
      for (let d = a; ; d = ((d + 1) % 7) as Weekday) {
        out.add(d);
        if (d === b) break;
      }
      continue;
    }
    const day = DAY_INDEX[part.slice(0, 3)];
    if (day === undefined || !/^[a-z]+$/.test(part)) return null;
    out.add(day);
  }
  return out.size ? [...out].sort((x, y) => x - y) : null;
}

const HHMM = /^([01]?\d|2[0-4])[:.]?([0-5]\d)$/;
function hhmm(input: string): string | null {
  const m = HHMM.exec(input.trim());
  if (!m) return null;
  const h = Number(m[1]);
  if (h === 24 && m[2] !== '00') return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

/** Start and end time, or all day. Null when unreadable. */
function parseTimes(start: string, end: string): { allDay: boolean; startTime: string; endTime: string } | null {
  const a = start.trim().toLowerCase();
  const b = end.trim().toLowerCase();
  if ((!a && !b) || /^all[ _]?times?$/.test(a)) return { allDay: true, startTime: '00:00', endTime: '24:00' };
  const s = hhmm(a);
  const e = hhmm(b);
  if (!s || !e || s === e) return null;
  if (s === '00:00' && e === '24:00') return { allDay: true, startTime: '00:00', endTime: '24:00' };
  return { allDay: false, startTime: s, endTime: e };
}

/** CivicMAPS-preview rule time: "07:00-16:00", "00:00-24:00", "all_times". */
function parseRuleTime(time: string): { allDay: boolean; startTime: string; endTime: string } | null {
  const t = time.trim();
  if (/^all[ _]?times?$/i.test(t)) return parseTimes('', '');
  const m = /^(\S+?)\s*[-–]\s*(\S+)$/.exec(t);
  return m ? parseTimes(m[1]!, m[2]!) : null;
}

/** "northern", "North side", "N", "centre", "both sides", "odd" → a StreetSide. */
export function parseSide(input: string | null | undefined): StreetSide | null {
  const s = (input ?? '').trim().toLowerCase();
  if (!s || /^both/.test(s)) return 'both';
  if (/^(c|centre|center|central|median)\b/.test(s)) return 'centre';
  if (/^n/.test(s)) return 'north';
  if (/^s/.test(s)) return 'south';
  if (/^e(ast|$)/.test(s)) return 'east';
  if (/^w/.test(s)) return 'west';
  if (/^odd/.test(s)) return 'odd';
  if (/^even/.test(s)) return 'even';
  return null;
}

/** All-caps zone names from CivicMAPS ("CHINATOWN") shown as "Chinatown". */
const zoneTitle = (s: string) => (s === s.toUpperCase() ? s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : s);

const cleanPayment = (p: PaymentAreas): PaymentAreas | undefined => {
  const n = normalisePayment(p);
  return n.parkingArea || n.easyPark.length || n.payStay.length || n.meters ? n : undefined;
};

function newRestriction(code: string, minutes: number, days: Weekday[], t: { allDay: boolean; startTime: string; endTime: string }, grace = 0, description = ''): TimedRestriction {
  return { id: uid(), code, limitMinutes: minutes, graceMinutes: grace, days, startTime: t.startTime, endTime: t.endTime, allDay: t.allDay, description };
}

/* ───────────────────────────── Timed CSV ───────────────────────────── */

type Row = Record<string, string>;

/**
 * Column names as in civicmaps.kerbside_release, mapped to the names used here (which the first
 * templates used, so older CSV files keep importing).
 */
const COLUMN_ALIASES: Record<string, string> = {
  road: 'street',
  road_segment_name: 'street',
  between_from: 'from_street',
  between_street_name: 'from_street',
  between_to: 'to_street',
  and_street_name: 'to_street',
  locality: 'suburb',
  part_from: 'sub_from',
  part_to: 'sub_to',
  permit_area: 'rpa',
  sign_code: 'sign',
  limit_minutes: 'minutes',
  grace_minutes: 'grace',
  latitude: 'lat',
  longitude: 'lng',
  bay_number: 'bay',
  road_side: 'side',
  enforcement_zone: 'patrol_zone',
  road_segment_asset_id: 'road_segment_id',
  meters: 'meter_ids',
  meter_id: 'meter_ids',
};

const columnName = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, '_');
const canonical = (name: string) => COLUMN_ALIASES[name] ?? name;

function rowsWithHeader(table: string[][]): { header: string[]; rows: { line: number; row: Row }[] } {
  const header = (table[0] ?? []).map((h) => canonical(columnName(h)));
  const rows = table.slice(1).map((cells, i) => {
    const row: Row = {};
    header.forEach((h, j) => (row[h] = (cells[j] ?? '').trim()));
    return { line: i + 2, row };
  });
  return { header, rows };
}

const splitList = (s: string) => s.split(/[;,|]/).map((x) => x.trim()).filter(Boolean);

/** Controls with no time allowance unless a limit is given. */
const UNTIMED_CONTROLS = new Set(['permit_zone', 'no_stopping', 'no_parking', 'clearway', 'bus_zone', 'taxi_zone', 'accessible', 'works_zone', 'other']);
const ALL_CONTROLS = new Set([...UNTIMED_CONTROLS, 'time_limit', 'metered', 'ticket', 'loading_zone']);
const CONTROL_TEXT: Record<string, string> = {
  permit_zone: 'Permit zone', no_stopping: 'No stopping', no_parking: 'No parking', clearway: 'Clearway', bus_zone: 'Bus zone', taxi_zone: 'Taxi zone',
  accessible: 'Accessible parking', works_zone: 'Works zone', other: 'Other', loading_zone: 'Loading zone (no time limit given)',
};

/** The extent ID "<segment_id>:<side>:<part>" when the CSV gives a segment_id, as in civicmaps.kerbside_release (no part_id: "all"). */
function csvExternalId(row: Row, side: StreetSide): string | undefined {
  return row.segment_id ? `${row.segment_id}:${side}:${row.part_id || 'all'}` : undefined;
}

function timedFromCsv(file: string, table: string[][], out: ImportResult): void {
  timedFromRows(file, rowsWithHeader(table).rows, out);
}

/** Field captures (CSV or KML from a mapping app): one template row per sign, with its pins as A and B. */
function fieldCaptures(file: string, captures: FieldCapture[], out: ImportResult): void {
  const read: { c: FieldCapture; row: Row; source: string }[] = [];
  for (const c of captures) {
    const { row, problem, source } = captureToRow(c);
    if (row) read.push({ c, row, source: source ?? '' });
    else out.issues.push({ file, row: c.line, message: problem! });
  }
  const roads = captureRoads(read.map((r) => r.row));
  const signs = new Map<string, { line: number; row: Row; road: string; captures: FieldCapture[]; sources: string[] }>();
  read.forEach(({ c, row, source }, i) => {
    const key = `${roads[i]}::${captureKey(row)}`;
    const earlier = signs.get(key);
    if (!earlier) {
      signs.set(key, { line: c.line, row, road: roads[i]!, captures: [c], sources: [source] });
      return;
    }
    // The same sign again (the other end of the zone): one row, with both captures noted.
    if (!earlier.sources.includes(source)) {
      earlier.row.notes = `${earlier.row.notes} ${source}`;
      earlier.sources.push(source);
    }
    for (const k of ['road_segment_id', 'suburb']) earlier.row[k] ||= row[k] ?? '';
    earlier.captures.push(c);
  });
  const byRoad = new Map<string, CapturedRow[]>();
  for (const { line, row, road, captures: on, sources } of signs.values()) {
    const pins = pinsToSection(on);
    byRoad.set(road, [...(byRoad.get(road) ?? []), { line, row, sources, ...(pins ? { pins, ...(row.control && row.control !== 'permit_zone' ? { section: pins } : {}) } : {}) }]);
  }
  for (const [road, rows] of byRoad) timedFromRows(file, rows, out, road);
}

/** `road` is given for rows recorded on site (captureRoads). */
function timedFromRows(file: string, rows: readonly CapturedRow[], out: ImportResult, road?: string): void {
  const groups = new Map<string, { draft: TimedDraft; notes: string[]; untimed: UntimedControl[]; timed: number; lines: number[] }>();
  for (const given of rows) {
    const { line, row, section } = given;
    const issue = (message: string) => out.issues.push({ file, row: line, message });
    if (!row.street || !row.from_street || !row.to_street) {
      issue('road, between_from and between_to are required.');
      continue;
    }
    const side = parseSide(row.side);
    if (!side) {
      issue(`side "${row.side}" is not north, south, east, west, both, odd or even.`);
      continue;
    }
    const status = (row.restrictions_status || '').toLowerCase();
    if (status && !['supplied', 'pending_field_capture', 'no_parking_spaces'].includes(status)) {
      issue(`restrictions_status "${row.restrictions_status}" must be supplied, pending_field_capture or no_parking_spaces.`);
      continue;
    }
    const control = (row.control || '').toLowerCase().replace(/[\s-]+/g, '_');
    if (control && !ALL_CONTROLS.has(control)) {
      issue(`control "${row.control}" is not one of ${[...ALL_CONTROLS].join(', ')}.`);
      continue;
    }
    let bays: number[] | undefined;
    if (row.bays) {
      const b = parseBays(row.bays);
      if (!b) {
        issue(`bays "${row.bays}" must be numbers or ranges such as 54-62;70.`);
        continue;
      }
      bays = b;
    }
    const segment: StreetSegment = {
      street: row.street,
      fromStreet: row.from_street,
      toStreet: row.to_street,
      side,
      suburb: row.suburb ?? '',
      ...(row.sub_from ? { subFrom: row.sub_from } : {}),
      ...(row.sub_to ? { subTo: row.sub_to } : {}),
    };
    if (status === 'no_parking_spaces') {
      out.skipped.push(`${describeSegment(segment)}: no parking spaces — row ${line}`);
      continue;
    }

    // A sign needs readable days and times; check before the row joins its list.
    let restriction: TimedRestriction | null = null;
    let untimed: UntimedControl | null = null;
    const hasSign = status !== 'pending_field_capture' && Boolean(row.sign || row.minutes || control);
    if (hasSign) {
      const override = row.minutes ? Number(row.minutes) : NaN;
      if (row.minutes && !(Number.isInteger(override) && override >= 1 && override <= 1440)) {
        issue(`limit_minutes "${row.minutes}" must be a whole number between 1 and 1440.`);
        continue;
      }
      // PZ: permit holders only at all times unless the signs split it by time (owner direction
      // 30/11/2026), so a PZ row without days applies every day.
      const permitZoneRow = control === 'permit_zone' || (!control && !!row.sign && (parseSign(row.sign) as { control?: string }).control === 'permit_zone');
      const days = permitZoneRow && !row.days?.trim() ? ([0, 1, 2, 3, 4, 5, 6] as Weekday[]) : parseDays(row.days ?? '');
      if (!days) {
        issue(`days "${row.days}" not understood (use Mon-Fri, Sat-Sun, Mon,Wed or Every day).`);
        continue;
      }
      const times = parseTimes(row.start ?? '', row.end ?? '');
      if (!times) {
        issue(`start/end "${row.start}"–"${row.end}" must be HH:MM (24 h), or both blank for all times.`);
        continue;
      }
      const grace = row.grace ? Number(row.grace) : 0;
      if (!(grace >= 0 && grace <= 120)) {
        issue(`grace_minutes "${row.grace}" must be between 0 and 120.`);
        continue;
      }
      const parsed: ParsedSign | null = row.sign ? parseSign(row.sign, row.minutes || null) : null;
      const exceptions = splitList(row.exceptions ?? '').join(' · ');
      const timedByControl = control && !UNTIMED_CONTROLS.has(control) && (Number.isFinite(override) || (parsed && 'code' in parsed));
      if ((parsed && 'code' in parsed && !UNTIMED_CONTROLS.has(control)) || timedByControl) {
        const code = parsed && 'code' in parsed ? parsed.code : row.sign ? row.sign.toUpperCase() : control === 'loading_zone' ? `LZ${override}` : `${override} min`;
        const minutes = Number.isFinite(override) ? override : (parsed as { minutes: number }).minutes;
        const signDesc = parsed && 'code' in parsed ? parsed.description : '';
        const description = [signDesc, exceptions].filter(Boolean).join(' · ');
        // Space type from the control column (OQ30-7); a sign that itself says Meter / Ticket also counts.
        const st = control === 'metered' || control === 'ticket' ? spaceTypeOfRule(control) : spaceTypeOf({ description: signDesc });
        restriction = { ...newRestriction(code, minutes, days, times, grace, description), spaceType: st };
      } else if (!control && Number.isFinite(override) && row.sign) {
        restriction = newRestriction(row.sign.toUpperCase(), override, days, times, grace, exceptions);
      } else {
        const c = (control || (parsed && 'control' in parsed ? parsed.control : 'other')) as UntimedControl['control'];
        const label = parsed && 'note' in parsed ? parsed.note : row.sign || CONTROL_TEXT[c] || 'Other';
        if (c === 'no_parking' && override > 60) {
          issue(`limit_minutes "${row.minutes}": the time on a No Parking sign is 1 to 60 minutes.`);
          continue;
        }
        untimed = { control: c, label, days, ...times, description: exceptions, ...(c === 'no_parking' && Number.isFinite(override) ? { signMinutes: override } : {}) };
      }
      // Pins say where the sign is. One pin does not make a time limit less than the kerb's; it is the
      // first end of a zone, which never covers a whole kerb by itself.
      // Paid parking with no time limit is the whole kerb's (kerbSection.ts, actsInSection).
      if (section && untimed && untimed.control !== 'metered' && untimed.control !== 'ticket') untimed = { ...untimed, extent: 'part', section };
      else if (section && restriction && (section.b || control === 'loading_zone')) {
        const { limitMinutes, days: on, allDay, startTime, endTime, description, spaceType } = restriction;
        untimed = {
          control: control === 'loading_zone' ? 'loading_zone' : 'time_limit', label: control === 'loading_zone' ? 'Loading zone' : 'Time limit',
          days: on, allDay, startTime, endTime, description, signMinutes: limitMinutes, extent: 'part', section, ...(spaceType ? { spaceType } : {}),
        };
        restriction = null;
      }
    }

    const ext = csvExternalId(row, side);
    const key = ext ? `ext:${ext}` : segmentKey(segment);
    let g = groups.get(key);
    if (!g) {
      g = {
        draft: {
          kind: 'timed',
          pending: true,
          ...(road === undefined ? {} : { captured: { file, rows: [], road } }),
          paymentColumns: { parkingArea: 'parking_area' in row, easyPark: 'easypark_areas' in row, payStay: 'paystay_zones' in row, meters: 'meter_ids' in row },
          source: `${file} row ${line}`,
          list: {
            type: 'timed',
            name: row.list_name || defaultListName(segment),
            notes: '',
            segment,
            restrictions: [],
            allowListIds: [],
            payment: { easyPark: [], payStay: [] },
            ...(ext ? { externalId: ext } : {}),
          },
        },
        notes: [],
        untimed: [],
        timed: 0,
        lines: [],
      };
      groups.set(key, g);
    }
    g.lines.push(line);
    g.draft.captured?.rows.push(given);
    const l = g.draft.list;
    // First value given wins for single-valued fields; lists of IDs are combined.
    if (!l.patrolZone && row.patrol_zone) l.patrolZone = row.patrol_zone;
    if (!l.patrolZoneName && row.patrol_zone_name) l.patrolZoneName = row.patrol_zone_name;
    // permit_area: the kerb's own area first, then the other areas it accepts (WS7: "23;24;23B;24B").
    if (!l.rpa && row.rpa) {
      const [own = '', ...others] = splitList(row.rpa);
      l.rpa = own;
      const ownKey = own.toUpperCase();
      const accepted = [...new Set(others.map((x) => x.toUpperCase()))].filter((x) => x !== ownKey);
      const bad = accepted.filter((x) => !/^\d{1,2}[A-Z]?$/.test(x));
      if (bad.length) out.issues.push({ file, row: line, message: `permit_area: ${bad.join(', ')} is not an area code (such as 24 or 23B); left out.` });
      const good = accepted.filter((x) => !bad.includes(x));
      if (good.length) l.acceptedAreas = good;
    }
    if (!l.roadSegmentId && row.road_segment_id) l.roadSegmentId = row.road_segment_id;
    if (!l.segment.suburb && row.suburb) l.segment = { ...l.segment, suburb: row.suburb };
    if (row.list_name && l.name === defaultListName(l.segment)) l.name = row.list_name;
    const pay = l.payment!;
    if (!pay.parkingArea && row.parking_area) pay.parkingArea = row.parking_area;
    // The numbers on a sign's row pay for that sign's restriction; `zone:meter` ties a meter to a zone.
    const rowAreas = splitList(row.easypark_areas ?? '');
    const rowZones: string[] = [];
    const meters = (pay.meters ??= []);
    for (const a of rowAreas) if (!pay.easyPark.includes(a)) pay.easyPark.push(a);
    for (const z of splitList(row.paystay_zones ?? '')) {
      const [zone = '', meter = ''] = z.split(':').map((x) => x.trim());
      if (!zone) continue;
      rowZones.push(zone);
      if (!pay.payStay.some((p) => p.zone === zone)) pay.payStay.push({ zone });
      if (meter) meters.push({ id: meter, easyPark: [], payStay: [zone] });
    }
    // Meters for the whole segment (and its parking area).
    for (const m of splitList(row.meter_ids ?? '')) meters.push({ id: m, easyPark: [], payStay: [] });
    const paidSign = restriction ?? (untimed?.control === 'metered' || untimed?.control === 'ticket' || untimed?.control === 'time_limit' ? untimed : null);
    if (paidSign && (rowAreas.length || rowZones.length)) paidSign.paidBy = { easyPark: rowAreas, payStay: [...new Set(rowZones)] };
    if (bays) l.bays = [...new Set([...(l.bays ?? []), ...bays])].sort((x, y) => x - y);
    if (row.notes && !g.notes.includes(row.notes)) g.notes.push(row.notes);
    if (untimed) g.untimed.push(untimed);
    if (restriction) {
      l.restrictions.push(restriction);
      g.timed++;
    }
    if (hasSign) g.draft.pending = false;
  }
  for (const g of groups.values()) {
    const l = g.draft.list;
    l.notes = g.notes.join('\n');
    l.payment = cleanPayment(l.payment!);
    if (g.untimed.length) l.untimedControls = g.untimed;
    // Signed only PZ: a permit zone for the kerb's area, enforced by permit, not by time. A PZ
    // signed for some days or hours keeps them as its schedule (outside them: no restriction).
    const allTimes = (u: UntimedControl) => u.days.length === 7 && (u.allDay || (u.startTime === '00:00' && u.endTime === '24:00'));
    if (!g.draft.pending && !g.timed && g.untimed.length && g.untimed.every((u) => u.control === 'permit_zone')) {
      const schedule = g.untimed.some(allTimes) ? [] : g.untimed.map(({ days, allDay, startTime, endTime }) => ({ days, allDay, startTime, endTime }));
      const council = /^(?:\d+-)?([a-z]{2,8})-/.exec(l.externalId ?? '')?.[1];
      const rpa = l.rpa?.trim().toUpperCase();
      if (!council || !rpa || !/^\d{1,2}[A-Z]?$/.test(rpa)) {
        out.issues.push({ file, row: g.lines[0], message: `${describeSegment(l.segment)}: a permit zone needs its council (a segment_id such as copp-…) and permit_area (such as 25 or 4B).` });
        continue;
      }
      out.drafts.push({
        kind: 'permit_zone',
        source: g.draft.source,
        list: {
          type: 'permit_zone',
          name: l.name,
          notes: l.notes,
          segment: l.segment,
          councilCode: council,
          rpa,
          ...(l.acceptedAreas?.length ? { acceptedAreas: l.acceptedAreas } : {}),
          ...(l.externalId ? { externalId: l.externalId } : {}),
          ...(l.patrolZone ? { patrolZone: l.patrolZone } : {}),
          ...(l.patrolZoneName ? { patrolZoneName: l.patrolZoneName } : {}),
          ...(schedule.length ? { schedule } : {}),
        },
      });
      continue;
    }
    // Signs given but none of them timed (e.g. No Stopping only): nothing to time. Paid parking with no limit is kept: payment is checked there.
    if (!g.draft.pending && !g.timed && !g.untimed.some((u) => u.section || u.control === 'metered' || u.control === 'ticket')) {
      out.skipped.push(`${describeSegment(l.segment)}: no timed parking (${[...new Set(g.untimed.map((u) => u.label))].join('; ')}) — rows ${g.lines.join(', ')}`);
      continue;
    }
    out.drafts.push(g.draft);
  }
}

/** Bays CSV: one row per numbered bay, with its position and plate number where known. */
function baysFromCsv(file: string, table: string[][], out: ImportResult): void {
  const groups = new Map<string, BaysDraft>();
  for (const { line, row } of rowsWithHeader(table).rows) {
    const issue = (message: string) => out.issues.push({ file, row: line, message });
    if (!row.street || !row.from_street || !row.to_street) {
      issue('road, between_from and between_to are required.');
      continue;
    }
    const side = parseSide(row.side);
    if (!side) {
      issue(`side "${row.side}" is not north, south, east, west, both, odd or even.`);
      continue;
    }
    const bay = Number(row.bay);
    if (!Number.isInteger(bay) || bay < 0) {
      issue(`bay "${row.bay}" must be a whole number.`);
      continue;
    }
    const lat = row.lat ? Number(row.lat) : NaN;
    const lng = row.lng ? Number(row.lng) : NaN;
    if ((row.lat || row.lng) && !(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) {
      issue(`lat/lng "${row.lat}, ${row.lng}" must be decimal degrees (WGS84), e.g. -37.8125, 144.9649.`);
      continue;
    }
    const segment: StreetSegment = {
      street: row.street,
      fromStreet: row.from_street,
      toStreet: row.to_street,
      side,
      suburb: row.suburb ?? '',
      ...(row.sub_from ? { subFrom: row.sub_from } : {}),
      ...(row.sub_to ? { subTo: row.sub_to } : {}),
    };
    const ext = csvExternalId(row, side);
    const key = ext ? `ext:${ext}` : segmentKey(segment);
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { kind: 'bays', source: `${file} row ${line}`, target: { segment, ...(ext ? { externalId: ext } : {}) }, bays: [], points: [] }));
    if (!g.bays.includes(bay)) g.bays.push(bay);
    if (Number.isFinite(lat)) g.points = [...g.points.filter((p) => p.bay !== bay), { bay, lat, lng, ...(row.sign_number ? { sign: row.sign_number } : {}) }];
  }
  for (const g of groups.values()) g.bays.sort((a, b) => a - b);
  out.drafts.push(...groups.values());
}


/* ───────────────────────────── Allow and hot CSV ───────────────────────────── */

/** Why a plate cannot be one: a longer plate would be kept and never match (owner 28/12/2026). */
function plateProblem(plate: string): string | undefined {
  return plate.length > PLATE_MAX ? `plate "${plate}" has ${plate.length} letters and digits; a number plate has up to ${PLATE_MAX}.` : undefined;
}

/** "2026-07-01" or Australian "01/07/2026" → "2026-07-01"; null when unreadable. */
function isoDate(input: string): string | null {
  const s = input.trim();
  if (!s) return '';
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`;
  m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return null;
}

/** Allow or hot list drafts by name (case-insensitive), in the order first seen. */
function namedLists<T extends AllowDraft | HotDraft>(make: (name: string) => T): { get: (name: string) => T; all: () => T[] } {
  const byName = new Map<string, T>();
  return {
    get(name) {
      const k = name.trim().toLowerCase();
      let d = byName.get(k);
      if (!d) byName.set(k, (d = make(name.trim())));
      return d;
    },
    all: () => [...byName.values()],
  };
}

/** The address point from optional columns: undefined when both are blank, null when invalid. */
function addressPoint(latText = '', lngText = ''): { lat: number; lng: number } | undefined | null {
  if (!latText.trim() && !lngText.trim()) return undefined;
  const lat = Number(latText.trim());
  const lng = Number(lngText.trim());
  if (!latText.trim() || !lngText.trim() || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function allowFromCsv(file: string, table: string[][], out: ImportResult): void {
  const lists = namedLists<AllowDraft>((name) => ({ kind: 'allow', source: file, list: { type: 'allow', name, notes: '', entries: [] } }));
  for (const { line, row } of rowsWithHeader(table).rows) {
    const plate = normalisePlate(row.plate ?? '');
    if (!row.list_name || !plate) {
      out.issues.push({ file, row: line, message: 'list_name and plate are required.' });
      continue;
    }
    const badPlate = plateProblem(plate);
    if (badPlate) {
      out.issues.push({ file, row: line, message: badPlate });
      continue;
    }
    const validFrom = isoDate(row.valid_from ?? '');
    const validTo = isoDate(row.valid_to ?? '');
    if (validFrom === null || validTo === null) {
      out.issues.push({ file, row: line, message: 'valid_from / valid_to must be YYYY-MM-DD or DD/MM/YYYY.' });
      continue;
    }
    // A date such as 2027-02-31 has the right form and never applies (owner 28/12/2026).
    const unreal = ([['valid_from', validFrom], ['valid_to', validTo]] as const).find(([, d]) => d && !validPermitDate(d));
    if (unreal || (validFrom && validTo && validFrom > validTo)) {
      out.issues.push({ file, row: line, message: unreal ? `${unreal[0]} "${row[unreal[0]]}" is not a real date.` : 'valid_from is after valid_to.' });
      continue;
    }
    const { vehicle, problems } = vehicleColumns(row);
    if (problems.length) {
      out.issues.push({ file, row: line, message: `${problems.join('; ')}.` });
      continue;
    }
    const permitNo = (row.permit_no ?? '').trim().toUpperCase();
    const parts = permitNo ? parsePermitNumber(permitNo) : null;
    const entry: AllowEntry = { id: uid(), plate, key: plateKey(plate), label: row.label ?? '', permitNo, validFrom, validTo, addedAt: Date.now() };
    // Permit details the council holds: vehicle details (infringement structure), types, area, address.
    Object.assign(entry, compactVehicle(vehicle));
    if (parts) entry.permitTypes = parts.types;
    const council = (row.council ?? '').trim().toLowerCase();
    if (council) entry.council = { code: council, ...(row.linking_id?.trim() ? { linkingId: row.linking_id.trim() } : {}) };
    const point = addressPoint(row.address_lat, row.address_lng);
    if (point === null) {
      out.issues.push({ file, row: line, message: 'address_lat and address_lng must both be given, in decimal degrees.' });
      continue;
    }
    if (row.street?.trim()) entry.address = { streetNumber: (row.street_number ?? '').trim(), street: row.street.trim(), ...(point ? { location: point } : {}) };
    const rpa = (row.parking_area ?? row.rpa ?? '').trim();
    const streets = [
      ...(row.streets ?? '').split(/[;|]/).map((x) => x.trim()).filter(Boolean),
      // RSP / RP apply on the registered address's street.
      ...(parts?.types.some((t) => t === 'RSP' || t === 'RP') && entry.address ? [entry.address.street] : []),
    ];
    if (rpa) entry.rpa = rpa;
    if (streets.length) entry.streets = [...new Set(streets)];
    const entries = lists.get(row.list_name).list.entries;
    const i = entries.findIndex((e) => e.key === entry.key);
    if (i >= 0) entries[i] = { ...entry, id: entries[i]!.id };
    else entries.push(entry);
  }
  out.drafts.push(...lists.all());
}

const RISK_BY_LABEL = new Map<string, RiskTag>(RISK_TAGS.flatMap((t) => [[t, t], [RISK_TAG_LABELS[t].toLowerCase(), t]] as [string, RiskTag][]));
const LEVEL_BY_LABEL = new Map<string, RiskLevel>(
  (Object.keys(RISK_LEVEL_LABELS) as RiskLevel[]).flatMap((l) => [[l, l], [RISK_LEVEL_LABELS[l].toLowerCase(), l]] as [string, RiskLevel][]),
);

function hotFromCsv(file: string, table: string[][], out: ImportResult): void {
  const lists = namedLists<HotDraft>((name) => ({ kind: 'hot', source: file, list: { type: 'hot', name, notes: '', entries: [] } }));
  for (const { line, row } of rowsWithHeader(table).rows) {
    const plate = normalisePlate(row.plate ?? '');
    if (!row.list_name || !plate) {
      out.issues.push({ file, row: line, message: 'list_name and plate are required.' });
      continue;
    }
    const badPlate = plateProblem(plate);
    if (badPlate) {
      out.issues.push({ file, row: line, message: badPlate });
      continue;
    }
    const level = LEVEL_BY_LABEL.get((row.risk_level || 'caution').toLowerCase());
    if (!level) {
      out.issues.push({ file, row: line, message: `risk_level "${row.risk_level}" must be caution, high or extreme.` });
      continue;
    }
    const hotVehicle = vehicleColumns(row);
    if (hotVehicle.problems.length) {
      out.issues.push({ file, row: line, message: `${hotVehicle.problems.join('; ')}.` });
      continue;
    }
    const risks: RiskTag[] = [];
    const unknown: string[] = [];
    for (const r of (row.risks ?? '').split(/[;|]/).map((x) => x.trim()).filter(Boolean)) {
      const tag = RISK_BY_LABEL.get(r.toLowerCase().replace(/\s+/g, ' ')) ?? RISK_BY_LABEL.get(r.toLowerCase().replace(/[\s/]+/g, '_'));
      if (tag) risks.push(tag);
      else unknown.push(r);
    }
    if (unknown.length) {
      out.issues.push({ file, row: line, message: `risks not recognised: ${unknown.join(', ')} (use ${RISK_TAGS.map((t) => RISK_TAG_LABELS[t]).join(', ')}).` });
      continue;
    }
    const entry: HotEntry = {
      id: uid(),
      plate,
      key: plateKey(plate),
      risks: [...new Set(risks)],
      riskLevel: level,
      ...vehicleOf(hotVehicle.vehicle),
      // Model is not part of the vehicle-details structure: an older file's model column goes to notes.
      notes: [row.notes ?? '', row.model?.trim() ? `Model: ${row.model.trim()}` : ''].filter(Boolean).join(' · '),
      ...(row.alert_message?.trim() ? { alertMessage: row.alert_message.trim().slice(0, 160) } : {}),
      ...(row.owner_description?.trim() ? { ownerDescription: row.owner_description.trim().slice(0, 300) } : {}),
      addedAt: Date.now(),
    };
    const entries = lists.get(row.list_name).list.entries;
    const i = entries.findIndex((e) => e.key === entry.key);
    if (i >= 0) entries[i] = { ...entry, id: entries[i]!.id };
    else entries.push(entry);
  }
  out.drafts.push(...lists.all());
}

/* ───────────────────────────── CivicMAPS-preview JSON ───────────────────────────── */

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** A sub-segment bound: a street, "Bay 58", an address, or a coordinate object. */
function bound(v: unknown): string {
  if (isObj(v) && Array.isArray(v.value)) return `point ${(v.value as number[]).map((n) => Number(n).toFixed(5)).join(', ')}`;
  return str(v);
}

/** EasyPark area as a number, null, or a map of stretch → number. */
function easyParkAreas(v: unknown): string[] {
  if (isObj(v)) return Object.values(v).map(str).filter(Boolean);
  const s = str(v);
  return s ? [s] : [];
}

interface RuleSet {
  type: string;
  limit?: string;
  rules: { days: string; time: string }[];
}

function ruleSets(v: unknown): RuleSet[] {
  return arr(v)
    .filter(isObj)
    .map((s) => ({
      type: str(s.type ?? s.restriction),
      limit: str(s.limit) || undefined,
      rules: arr(s.rules).filter(isObj).map((r) => ({ days: str(r.days), time: str(r.time) })),
    }))
    .filter((s) => s.type);
}

interface SubSegment {
  street: string;
  fromStreet: string;
  toStreet: string;
  side: StreetSide;
  subFrom?: string;
  subTo?: string;
  zoneName?: string;
  roadSegmentId?: string;
  parkingArea?: string;
  easyPark: string[];
  bays?: number[];
  bayPoints?: { bay: number; lat: number; lng: number }[];
  signs: RuleSet[];
  /** Explicitly still to be surveyed. */
  pending: boolean;
  notes: string[];
}

/** Turn one side or sub-segment into a timed list draft, or a skip reason. */
function draftFromSub(file: string, s: SubSegment, out: ImportResult): void {
  const segment: StreetSegment = {
    street: s.street,
    fromStreet: s.fromStreet,
    toStreet: s.toStreet,
    side: s.side,
    suburb: '',
    ...(s.subFrom ? { subFrom: s.subFrom } : {}),
    ...(s.subTo ? { subTo: s.subTo } : {}),
  };
  const restrictions: TimedRestriction[] = [];
  const untimed: UntimedControl[] = [];
  for (const set of s.signs) {
    const sign = parseSign(set.type, set.limit);
    const rules = set.rules.length ? set.rules : [{ days: 'all_days', time: 'all_times' }];
    for (const r of rules) {
      const days = parseDays(r.days);
      const times = parseRuleTime(r.time);
      if ('code' in sign) {
        if (!days || !times) {
          out.issues.push({ file, message: `${describeSegment(segment)}: ${set.type} "${r.days} ${r.time}" not understood; rule left out.` });
          continue;
        }
        restrictions.push(newRestriction(sign.code, sign.minutes, days, times, 0, sign.description));
      } else if (days && times) {
        untimed.push({ control: sign.control, label: sign.note, days, ...times, description: '' });
      } else {
        // Unreadable times on an untimed sign ("all_other_times"): keep it, as signed, every day.
        untimed.push({ control: sign.control, label: sign.note, days: days ?? [0, 1, 2, 3, 4, 5, 6], allDay: true, startTime: '00:00', endTime: '24:00', description: `${r.days} ${r.time}`.trim() });
      }
    }
  }
  if (s.signs.length && !restrictions.length) {
    out.skipped.push(`${describeSegment(segment)}: no timed parking (${[...new Set(untimed.map((u) => u.label))].join('; ')})`);
    return;
  }
  const payment = cleanPayment({ ...(s.parkingArea ? { parkingArea: s.parkingArea } : {}), easyPark: s.easyPark, payStay: [] });
  out.drafts.push({
    kind: 'timed',
    pending: !restrictions.length,
    source: file,
    list: {
      type: 'timed',
      name: defaultListName(segment),
      notes: s.notes.join('\n'),
      segment,
      restrictions,
      allowListIds: [],
      ...(untimed.length ? { untimedControls: untimed } : {}),
      ...(s.bayPoints?.length ? { bayPoints: s.bayPoints } : {}),
      ...(s.zoneName ? { patrolZoneName: zoneTitle(s.zoneName) } : {}),
      ...(s.roadSegmentId ? { roadSegmentId: s.roadSegmentId } : {}),
      ...(payment ? { payment } : {}),
      ...(s.bays?.length ? { bays: s.bays } : {}),
    },
  });
}

/** Sub-segment bounds only when they are a part of the side, not the whole of it. */
function partOf(from: string, to: string, segFrom: string, segTo: string): { subFrom?: string; subTo?: string } {
  const whole = [normName(from), normName(to)].sort().join('|') === [normName(segFrom), normName(segTo)].sort().join('|');
  return whole || (!from && !to) ? {} : { ...(from ? { subFrom: from } : {}), ...(to ? { subTo: to } : {}) };
}

/** civicmaps.kerbside_parking_segment.v1 */
function fromKerbside(file: string, d: Json, out: ImportResult): void {
  const street = str(d.on_street);
  const fromStreet = str(d.street_from);
  const toStreet = str(d.street_to);
  for (const side of arr(d.sides).filter(isObj)) {
    const sideName = parseSide(str(side.street_side) || str(side.display_side)) ?? 'both';
    for (const sub of arr(side.sub_segments).filter(isObj)) {
      const from = bound(sub.from);
      const to = bound(sub.to);
      const base = { street, fromStreet, toStreet, side: sideName, ...partOf(from, to, fromStreet, toStreet) };
      if (str(sub.sub_segment_type) === 'no_parking_spaces') {
        out.skipped.push(`${describeSegment({ ...base, suburb: '' })}: no parking spaces`);
        continue;
      }
      const bayObjs = arr(sub.bays).filter(isObj);
      const bays = bayObjs.map((b) => Number(b.bay)).filter((n) => Number.isFinite(n));
      const bayPoints = bayObjs
        .filter((b) => Number.isFinite(Number(b.bay)) && isObj(b.location) && typeof b.location.latitude === 'number' && typeof b.location.longitude === 'number')
        .map((b) => ({ bay: Number(b.bay), lat: (b.location as Json).latitude as number, lng: (b.location as Json).longitude as number }));
      draftFromSub(file, {
        ...base,
        zoneName: str(d.patrol_zone) || undefined,
        roadSegmentId: str(d.road_segment_id) || undefined,
        parkingArea: str(sub.parking_area) || undefined,
        easyPark: easyParkAreas(sub.easypark_area),
        bays: [...new Set(bays)].sort((x, y) => x - y),
        bayPoints,
        signs: ruleSets(sub.parking_rules),
        pending: /pending/.test(str(sub.parking_rules_status)),
        notes: str(sub.notes) && !/^Bay allocation inferred/.test(str(sub.notes)) ? [str(sub.notes)] : [],
      }, out);
    }
  }
}

/** road-segments/<street>/<from>-to-<to>.json: { street, segments: [{ between, side, signs | sub_segments }] } */
function fromRoadSegments(file: string, d: Json, out: ImportResult): void {
  const street = str(d.street);
  for (const seg of arr(d.segments).filter(isObj)) {
    const between = isObj(seg.between) ? seg.between : {};
    const fromStreet = str(between.from);
    const toStreet = str(between.to);
    const side = parseSide(str(seg.side)) ?? 'both';
    const parkingArea = str(seg.parking_area_number) || undefined;
    const subs = arr(seg.sub_segments).filter(isObj);
    if (!subs.length) {
      draftFromSub(file, { street, fromStreet, toStreet, side, parkingArea, easyPark: easyParkAreas(seg.easypark_area), signs: ruleSets(seg.signs), pending: !arr(seg.signs).length, notes: [] }, out);
      continue;
    }
    for (const sub of subs) {
      draftFromSub(file, {
        street,
        fromStreet,
        toStreet,
        side,
        ...partOf(bound(sub.from), bound(sub.to), fromStreet, toStreet),
        parkingArea: str(sub.parking_area_number) || parkingArea,
        easyPark: easyParkAreas(sub.easypark_area ?? seg.easypark_area),
        signs: ruleSets(sub.signs),
        pending: !arr(sub.signs).length,
        notes: [],
      }, out);
    }
  }
}

/** Field survey (civicmaps.parking_segment): { street, between, sides: [{ side, restrictions: [...] }], laneways } */
function fromSurvey(file: string, d: Json, out: ImportResult): void {
  const street = str(d.street);
  const between = isObj(d.between) ? d.between : {};
  const fromStreet = str(between.from);
  const toStreet = str(between.to);
  const parkingArea = str(d.parking_area_number) || undefined;
  const easyPark = easyParkAreas(d.easypark_area);
  for (const side of arr(d.sides).filter(isObj)) {
    const sideName = parseSide(str(side.side)) ?? 'both';
    // Restrictions at the same place (address reference and bays) form one sub-segment.
    const places = new Map<string, { from: string; to: string; bays: number[]; signs: Json[] }>();
    for (const r of arr(side.restrictions).filter(isObj)) {
      const bays = arr(r.bay_numbers).map(Number).filter(Number.isFinite).sort((x, y) => x - y);
      const ref = str(r.location_reference);
      const from = ref || str(r.from) || (bays.length ? `Bay ${bays.join(', ')}` : '');
      const to = ref ? '' : str(r.to);
      const key = `${from}|${to}|${bays.join(',')}`;
      const p = places.get(key) ?? { from, to, bays, signs: [] };
      p.signs.push(r);
      places.set(key, p);
    }
    for (const p of places.values()) {
      draftFromSub(file, {
        street,
        fromStreet,
        toStreet,
        side: sideName,
        ...partOf(p.from, p.to, fromStreet, toStreet),
        parkingArea,
        easyPark,
        bays: p.bays,
        signs: ruleSets(p.signs),
        pending: false,
        notes: [],
      }, out);
    }
  }
  for (const lane of arr(d.laneways).filter(isObj)) {
    const b = isObj(lane.between) ? lane.between : {};
    draftFromSub(file, { street: str(lane.street), fromStreet: str(b.from), toStreet: str(b.to), side: 'both', easyPark: [], signs: ruleSets([lane]), pending: false, notes: [] }, out);
  }
}

/** parking-area-zones/<area>.json: { area, parking_zones | records | numeric_records: [...] } */
function fromParkingAreas(file: string, d: Json, out: ImportResult): void {
  const rows = arr(d.parking_zones ?? d.records ?? d.numeric_records).filter(isObj);
  let missing = 0;
  for (const r of rows) {
    const street = str(r.onstreet);
    const fromStreet = str(r.streetfrom);
    const toStreet = str(r.streetto);
    if (!street || !fromStreet || !toStreet) {
      missing++;
      continue;
    }
    const meters = Number(r.meter_count);
    draftFromSub(file, {
      street,
      fromStreet,
      toStreet,
      side: 'both',
      zoneName: str(d.area) || undefined,
      roadSegmentId: str(r.segment_id) || undefined,
      parkingArea: str(r.parking_area_number) || undefined,
      easyPark: easyParkAreas(r.easy_park_area_number),
      signs: [],
      pending: true,
      notes: Number.isFinite(meters) && meters > 0 ? [`${meters} parking meter${meters === 1 ? '' : 's'}`] : [],
    }, out);
  }
  if (missing) out.skipped.push(`${missing} parking area record${missing === 1 ? '' : 's'} without a street segment yet (still to be completed)`);
}

function jsonKind(d: Json): ImportKind {
  if (d.schema === RELEASE_SCHEMA) return 'civicmaps-release';
  if (isAreaDataset(d)) return 'area-dataset';
  if (str(d.schema).startsWith('civicmaps.kerbside_parking_segment') || (Array.isArray(d.sides) && 'on_street' in d)) return 'civicmaps-kerbside';
  if (Array.isArray(d.segments) && 'street' in d) return 'civicmaps-road-segment';
  if (Array.isArray(d.sides) && 'street' in d) return 'civicmaps-survey';
  if ('area' in d && (Array.isArray(d.parking_zones) || Array.isArray(d.records) || Array.isArray(d.numeric_records))) return 'civicmaps-parking-areas';
  return 'unknown';
}

/** civicmaps.kerbside_release: validated first; a release with problems is not imported at all. */
function fromRelease(file: string, r: KerbsideRelease, out: ImportResult): void {
  const errors = validateRelease(r);
  if (errors.length) {
    for (const e of errors.slice(0, 200)) out.issues.push({ file, message: `${e.path}: ${e.message}` });
    if (errors.length > 200) out.issues.push({ file, message: `…and ${errors.length - 200} more problems.` });
    return;
  }
  const { drafts, skipped } = releaseToDrafts(r);
  out.skipped.push(...skipped);
  for (const x of drafts) out.drafts.push({ kind: 'timed', list: x.list, pending: x.pending, source: file });
}

/** Council "street_segments + record_defaults" area datasets, adapted to a candidate release on the way in. */
function fromAreaDataset(file: string, d: Json, out: ImportResult): void {
  const { release, warnings } = areaDatasetToRelease(d);
  for (const w of warnings) out.issues.push({ file, message: w });
  fromRelease(file, release, out);
}

/* ───────────────────────────── Entry point ───────────────────────────── */

/** Read one file (CSV template or CivicMAPS-preview JSON) into drafts, issues and skips. */
/**
 * Permit JSON: one permit list per council in the file, "Permits · <council>". Each record is
 * validated against the permit schema rules; a record with problems is listed and not imported.
 */
function permitsFromJson(file: string, records: unknown[], out: ImportResult): void {
  const lists = new Map<string, AllowDraft>();
  records.forEach((r, i) => {
    const errs = validatePermitRecord(r, `permits[${i}].`);
    if (errs.length) {
      for (const message of errs) out.issues.push({ file, message });
      return;
    }
    const entry = permitToEntry(r as Record<string, any>, uid());
    const council = entry.council!.code;
    let d = lists.get(council);
    if (!d) lists.set(council, (d = { kind: 'allow', source: file, list: { type: 'allow', name: `Permits · ${council}`, notes: '', entries: [] } }));
    const i2 = d.list.entries.findIndex((e) => e.key === entry.key && e.permitNo === entry.permitNo);
    if (i2 >= 0) d.list.entries[i2] = entry;
    else d.list.entries.push(entry);
  });
  out.drafts.push(...lists.values());
}

/* ───────────────────────────── Disability & PX2 permits ───────────────────────────── */

const pick = (row: Row, ...names: string[]): string => {
  for (const n of names) if (row[n]?.trim()) return row[n]!.trim();
  return '';
};

/** Every column a permits CSV may hold (current names and the older ones still read). */
const PERMIT_COLUMNS = ['plate', 'kind', 'permit_type', 'type', 'state', 'issuing_state', 'registration_state', 'permit_number', 'permit_no', 'number', 'expires', 'expiry', 'valid_to', 'observed_at'];

/**
 * A disability or PX2 permits CSV (checked after the allow and hot lists, whose list_name /
 * risk_level columns win): a plate and a permit column, or only permit-template columns — so
 * `plate`, `plate,state` and `plate,valid_to` are permit files too.
 */
function isPermitsHeader(header: readonly string[]): boolean {
  if (!header.includes('plate')) return false;
  if (['kind', 'permit_type', 'permit_number', 'expires', 'expiry', 'issuing_state'].some((h) => header.includes(h))) return true;
  return header.filter(Boolean).every((h) => PERMIT_COLUMNS.includes(h));
}

/** Permit kind as written: blank or a disability word is a disability permit; PX2 is PX2. */
function permitKindOf(v: string): ManualPermitInput['kind'] | null {
  const k = v.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (!k || ['disability', 'disabled', 'dps', 'dpp', 'mps', 'disabilitypermit', 'disabilityparkingpermit'].includes(k)) return 'disability';
  if (k === 'px2' || k === 'px2permit') return 'px2';
  return null;
}

/** An observed_at value: an ISO date and time with a zone, not in the future; null when it is not. */
function observedTime(v: string, now: number): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(v)) return null;
  if (!validPermitDate(v.slice(0, 10))) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) && t <= now ? t : null;
}

function permitsFromCsv(file: string, table: string[][], now: number, out: ImportResult): void {
  const today = localDateString(now);
  const byKey = new Map<string, ManualPermitInput>();
  for (const { line, row } of rowsWithHeader(table).rows) {
    const kind = permitKindOf(pick(row, 'kind', 'permit_type', 'type'));
    if (!kind) {
      out.issues.push({ file, row: line, message: `kind "${pick(row, 'kind', 'permit_type', 'type')}" must be disability or PX2.` });
      continue;
    }
    const rawExpiry = pick(row, 'expires', 'expiry', 'valid_to');
    const expires = isoDate(rawExpiry);
    if (expires === null) {
      out.issues.push({ file, row: line, message: 'expires must be YYYY-MM-DD or DD/MM/YYYY.' });
      continue;
    }
    const rawObserved = pick(row, 'observed_at');
    const observedAt = rawObserved ? observedTime(rawObserved, now) : undefined;
    if (observedAt === null) {
      out.issues.push({ file, row: line, message: 'observed_at must be a past ISO date and time with a time zone.' });
      continue;
    }
    const input: ManualPermitInput = {
      plate: row.plate ?? '',
      kind,
      ...(pick(row, 'state', 'issuing_state', 'registration_state') ? { state: pick(row, 'state', 'issuing_state', 'registration_state').toUpperCase() } : {}),
      ...(pick(row, 'permit_number', 'permit_no', 'number') ? { number: pick(row, 'permit_number', 'permit_no', 'number') } : {}),
      ...(expires ? { expires } : {}),
      ...(observedAt !== undefined ? { observedAt } : {}),
    };
    const problem = manualPermitError(input, today);
    if (problem) {
      out.issues.push({ file, row: line, message: problem });
      continue;
    }
    // The same plate twice: the later row wins.
    const key = plateKey(normalisePlate(input.plate));
    byKey.delete(key);
    byKey.set(key, input);
  }
  out.permits = [...byKey.values()];
  if (!out.permits.length && !out.issues.length) out.issues.push({ file, message: 'The file has no permit rows.' });
}

/* ───────────────────────────── Column names ───────────────────────────── */

/** Columns read besides those in the template: older names, and ones only some files have. */
const EXTRA_COLUMNS: Record<keyof typeof CSV_TEMPLATES, readonly string[]> = {
  timed: ['bays'],
  bays: ['suburb'],
  allow: ['rpa', 'streets', 'vehicle', 'body_type', 'color'],
  hot: ['vehicle', 'body_type', 'color', 'model'],
  permits: PERMIT_COLUMNS,
};

/** Letters to change, add, drop or swap with the next to turn one name into the other. */
function nameDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i && j ? 0 : i + j)));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  return d[a.length]![b.length]!;
}

/**
 * The header's columns against those this kind of file is read by (owner 28/12/2026: a misspelt name
 * was ignored in silence). False: nothing is imported, as a column is a near miss for one the file
 * lacks, and what is blank has a meaning (no days is every day). Any other unknown column is listed.
 */
function checkColumns(kind: keyof typeof CSV_TEMPLATES, file: string, table: string[][], out: ImportResult): boolean {
  const given = (table[0] ?? []).map(columnName).filter(Boolean);
  const has = new Set(given.map(canonical));
  const template = CSV_TEMPLATES[kind].header.split(',');
  const known = new Set([...template, ...EXTRA_COLUMNS[kind]].map(canonical));
  // The names that would have made it another kind of file: a hot list must not be read as permits.
  const deciding = kind === 'allow' ? ['risk_level'] : kind === 'permits' ? ['list_name', 'risk_level'] : [];
  const names = [...new Set([...template, ...EXTRA_COLUMNS[kind], ...Object.keys(COLUMN_ALIASES).filter((n) => known.has(canonical(n))), ...deciding])];
  const unused: string[] = [];
  const misspelt: string[] = [];
  for (const name of given) {
    if (known.has(canonical(name))) continue;
    const near = names
      .filter((n) => !has.has(canonical(n)))
      .map((n) => ({ n, d: nameDistance(name.replace(/_/g, ''), n.replace(/_/g, '')) }))
      .filter(({ n, d }) => d <= (Math.min(n.length, name.length) < 6 ? 1 : 2))
      .sort((a, b) => a.d - b.d)[0];
    if (near) misspelt.push(`Column "${name}" is not recognised: did you mean "${near.n}"? Nothing in this file was imported.`);
    else unused.push(name);
  }
  if (!misspelt.length && kind === 'allow' && ['risks', 'alert_message', 'owner_description'].some((c) => has.has(c)))
    misspelt.push('This looks like a hot list, but it has no risk_level column. Nothing in this file was imported.');
  if (misspelt.length) {
    out.issues.push(...misspelt.map((message) => ({ file, row: 1, message })));
    return false;
  }
  if (unused.length) out.unusedColumns = [...new Set(unused)];
  return true;
}

export function parseImportFile(text: string, file: string, now = Date.now()): ImportResult {
  const out: ImportResult = { file, kind: 'unknown', drafts: [], issues: [], skipped: [] };
  const trimmed = text.replace(/^﻿/, '').trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let data: unknown;
    try {
      data = JSON.parse(trimmed);
    } catch {
      out.issues.push({ file, message: 'File is not valid JSON.' });
      return out;
    }
    if (isObj(data) && data.schema === 'platewatch.melbourne_system_lists.v1') {
      out.kind = 'melbourne-system-lists';
      const ids = new Set<string>();
      for (const row of arr(data.lists)) {
        const seg = isObj(row) && isObj(row.segment) ? row.segment : null;
        const side = seg ? parseSide(str(seg.side)) : null;
        const asset = isObj(row) ? str(row.roadSegmentId) : '';
        const id = `com-${asset}-${side}`;
        if (!isObj(row) || !seg || !side || !str(seg.street) || !/^\d+$/.test(asset) || row.id !== id || ids.has(id)) {
          out.issues.push({ file, message: 'Melbourne system list has an invalid or repeated road segment and side.' });
          out.drafts = [];
          return out;
        }
        ids.add(id);
        const refs = isObj(row.roadReference) ? row.roadReference : {};
        const numbers = (value: unknown) => arr(value).map(str).filter((part) => /^\d+$/.test(part));
        out.drafts.push({
          kind: 'timed', systemId: id, source: file, pending: true,
          list: {
            type: 'timed', name: str(row.name) || str(seg.street), notes: '',
            roadSegmentId: asset, displayId: `com-${asset}`, externalId: `com-${asset}:${side}:all`, areaState: 'VIC',
            segment: { street: str(seg.street), fromStreet: str(seg.fromStreet), toStreet: str(seg.toStreet), suburb: str(seg.suburb), side },
            ...(arr(row.bays).length ? { bays: numbers(row.bays).map(Number) } : {}),
            roadReference: { bayPlates: numbers(refs.bayPlates), parkingZones: numbers(refs.parkingZones) },
            restrictions: [], allowListIds: [],
          },
        });
      }
      if (!out.drafts.length) out.issues.push({ file, message: 'Melbourne system list file is empty.' });
      return out;
    }
    // A PlateWatch backup (backup.ts BACKUP_SCHEMA) is restored from Settings, not imported here.
    if (isObj(data) && data.schema === 'platewatch.backup') {
      out.issues.push({ file, message: 'This is a PlateWatch backup: open Settings, choose Import backup, then Merge to restore it.' });
      return out;
    }
    // Residential parking permits (schemas/civicmaps-parking-permit.v1.schema.json).
    const permits = permitRecords(data);
    if (permits) {
      out.kind = 'permits-json';
      permitsFromJson(file, permits, out);
      return out;
    }
    const docs = Array.isArray(data) ? data.filter(isObj) : isObj(data) ? [data] : [];
    const kinds = new Set<ImportKind>();
    for (const d of docs) {
      const kind = jsonKind(d);
      kinds.add(kind);
      if (kind === 'civicmaps-release') fromRelease(file, d as unknown as KerbsideRelease, out);
      else if (kind === 'area-dataset') fromAreaDataset(file, d, out);
      else if (kind === 'civicmaps-kerbside') fromKerbside(file, d, out);
      else if (kind === 'civicmaps-road-segment') fromRoadSegments(file, d, out);
      else if (kind === 'civicmaps-survey') fromSurvey(file, d, out);
      else if (kind === 'civicmaps-parking-areas') fromParkingAreas(file, d, out);
    }
    kinds.delete('unknown');
    out.kind = kinds.size === 1 ? [...kinds][0]! : kinds.size > 1 ? 'civicmaps-mixed' : 'unknown';
    if (out.kind === 'unknown') {
      out.issues.push({ file, message: 'Not a recognised file: expected a civicmaps.kerbside_release, an area dataset (street_segments), a PlateWatch CSV template, or a CivicMAPS-preview kerbside, road-segment, field-survey or parking-area-zone JSON file.' });
    }
    return out;
  }
  if (isKml(trimmed)) {
    out.kind = 'field-capture';
    const captures = capturesFromKml(trimmed);
    if (!captures.length) out.issues.push({ file, message: 'KML file has no placemarks.' });
    fieldCaptures(file, captures, out);
    return out;
  }
  const table = parseCsv(trimmed);
  const { header, rows } = rowsWithHeader(table);
  if (isCaptureHeader(header)) {
    out.kind = 'field-capture';
    fieldCaptures(file, capturesFromCsvRows(rows), out);
  } else if (header.includes('bay') && header.includes('street')) {
    out.kind = 'bays-csv';
    if (checkColumns('bays', file, table, out)) baysFromCsv(file, table, out);
  } else if (header.includes('street') && header.includes('from_street')) {
    out.kind = 'timed-csv';
    if (checkColumns('timed', file, table, out)) timedFromCsv(file, table, out);
  } else if (header.includes('plate') && header.includes('risk_level')) {
    out.kind = 'hot-csv';
    if (checkColumns('hot', file, table, out)) hotFromCsv(file, table, out);
  } else if (header.includes('plate') && header.includes('list_name')) {
    out.kind = 'allow-csv';
    if (checkColumns('allow', file, table, out)) allowFromCsv(file, table, out);
  } else if (isPermitsHeader(header)) {
    out.kind = 'permits-csv';
    if (checkColumns('permits', file, table, out)) permitsFromCsv(file, table, now, out);
  } else if (/\.(csv|txt)$/i.test(file)) {
    out.issues.push({ file, row: 1, message: 'CSV header not recognised: start from one of the PlateWatch templates (timed segments, allow list, hot list or disability & PX2 permits).' });
  } else {
    out.issues.push({ file, message: 'Not a recognised file: expected a PlateWatch CSV template or a CivicMAPS-preview JSON data file.' });
  }
  return out;
}

/* ───────────────────────────── Plan ───────────────────────────── */

/** Pins further than this from the kerb's line are held for review. The line is the middle of the road; pins of the right kerb were up to 26 m from it on St Kilda Road and its side streets. */
export const PIN_FAR_M = 30;

/** What the pins of one sign say, for the officer to look over. */
export interface ImportedSection {
  id: string;
  segment: StreetSegment;
  /** "Bus zone", "Loading zone 15 min", "1P"; and as named in a sentence. */
  name: string;
  place: string;
  /** Its pins. */
  section: KerbSection;
  /** The sign covers the part between its pins, not the whole kerb. */
  part: boolean;
  line: LatLng[] | null;
  /** How far the furthest pin is from the kerb, when that is too far. */
  farM?: number;
  /** The same sign is already on the kerb and the pins do not tell whether this is that one. */
  overlaps?: boolean;
  /** The pins give another road than the kerb has, or do not tell which of two roads of the name they are on. */
  road?: string;
  /** The sign is already here with ends set on site or on a map: those stay (`section` is them). */
  kept?: boolean;
  /** In doubt, and the officer has not confirmed it: not imported. */
  held: boolean;
  /** Too short for a scan at ±4 m to be clearly inside. */
  short: boolean;
}

export interface ImportPlan {
  created: PlateList[];
  updated: PlateList[];
  /** Matching lists left as they were (updating turned off). */
  unchanged: number;
  /** Bays CSV rows whose segment has no timed list on the device or in the import. */
  unmatchedBays: string[];
  /** Signs whose pins give a section, for the officer to look over. */
  sections: ImportedSection[];
  /** Timed lists with no restrictions yet, among created. */
  placeholders: number;
}

/**
 * Match drafts against the lists on the device: timed lists by segment (street, cross streets,
 * side, sub-segment), allow and hot lists by name. Matching lists are updated (when allowed):
 * imported fields replace theirs, the list keeps its id, name, linked allow lists and history,
 * and a placeholder never wipes restrictions already entered.
 */
export function planImport(drafts: readonly ImportDraft[], existing: readonly PlateList[], opts: { updateExisting: boolean; confirmed?: ReadonlySet<string> }, now = Date.now()): ImportPlan {
  // A timed list is found by its dataset external ID first, then by its segment.
  // Permit zones are kerbs too: found the same way, so a pending kerb imported earlier becomes the
  // permit zone (or a permit zone a timed list) instead of a second list for the same kerb.
  const keysOf = (l: { type: PlateList['type']; name: string; segment?: StreetSegment; externalId?: string }): string[] =>
    l.type === 'timed' || (l.type === 'permit_zone' && l.externalId)
      ? [...(l.externalId ? [`ext:${l.externalId}`] : []), `timed:${segmentKey(l.segment!)}`]
      : [`${l.type}:${l.name.trim().toLowerCase()}`];
  const index = new Map<string, PlateList>();
  const byId = new Map(existing.map((l) => [l.id, l]));
  for (const l of existing) for (const k of keysOf(l)) if (!index.has(k)) index.set(k, l);
  const changed = new Map<string, { list: PlateList; isNew: boolean }>();
  const leftAlone = new Set<string>();

  const unmatchedBays: string[] = [];
  /** Files each changed list came from (a draft's source is "file" or "file row n"). */
  const filesById = new Map<string, Set<string>>();
  const noteFile = (id: string, source: string) => {
    let set = filesById.get(id);
    if (!set) filesById.set(id, (set = new Set()));
    set.add(source.replace(/ row \d+$/, ''));
  };

  const sections: ImportedSection[] = [];
  const blockOf = (s: StreetSegment) => segmentNameKey(s.street, s.fromStreet, s.toStreet);
  const blocks = new Map(existing.flatMap((l) => {
    const line = l.type === 'timed' || l.type === 'permit_zone' ? segmentPoints(l.segment) : null;
    return line && 'segment' in l ? [[blockOf(l.segment), line] as const] : [];
  }));
  // A kerb this import makes gets another ID each time the plan is worked out.
  const lastingId = (l: PlateList | undefined) => (l && !changed.get(l.id)?.isNew ? l.id : '');
  for (const given of drafts) {
    let d = given;
    const keys = d.kind === 'bays' ? keysOf({ type: 'timed', name: '', ...d.target }) : keysOf(d.list as PlateList);
    const systemId = d.kind === 'timed' ? d.systemId : undefined;
    const fits = d.kind === 'timed' && d.captured && !systemId ? kerbsForPins(d, byId.values()) : [];
    let chosen: PlateList | undefined;
    if (d.kind === 'timed' && d.captured && fits.length > 1) {
      // Several kerbs fit the pins: the officer says which.
      const { file, rows } = d.captured;
      const cards = fits.map((l, i): [PlateList, ImportedSection] => {
        const segment = 'segment' in l && l.segment ? l.segment : (d as TimedDraft).list.segment;
        const id = JSON.stringify([file, 'which', lastingId(l) || i, segment.suburb, ...rows.map(pinsId)]);
        const which = [segment.suburb && `in ${segment.suburb}`, 'roadSegmentId' in l && l.roadSegmentId && `road segment ${l.roadSegmentId}`].filter(Boolean).join(', ');
        return [l, { id, segment, name: signsText(rows.length), place: '', section: {}, part: false, line: segmentPoints(segment), held: !opts.confirmed?.has(id), short: false, road: `${fits.length} kerbs have this street, cross streets and side, and the pins do not say which one this is. This one is ${which || `the list "${l.name}"`}.` }];
      });
      const said = cards.find(([, card]) => !card.held);
      sections.push(...(said ? [said[1]] : cards.map(([, card]) => card)));
      if (!said) continue;
      chosen = said[0];
    }
    const found = systemId && d.kind === 'timed'
      ? byId.get(systemId) ?? index.get(`ext:${d.list.externalId}`)
      : d.kind === 'timed' && d.captured ? chosen ?? fits[0]
      : keys.map((k) => index.get(k)).find(Boolean);
    if (systemId && found && found.type !== 'timed' && found.type !== 'permit_zone') {
      leftAlone.add(found.id);
      continue;
    }
    const target = found ? changed.get(found.id)?.list ?? found : undefined;
    if (d.kind === 'bays') {
      // Bays attach to a timed list already on the device or in this import; they never create one.
      if (!target || target.type !== 'timed') {
        unmatchedBays.push(`${describeSegment(d.target.segment)}: no timed list for bays ${formatBays(d.bays)} (${d.source})`);
        continue;
      }
      const isNewTarget = changed.get(target.id)?.isNew ?? false;
      if (!isNewTarget && !opts.updateExisting) {
        leftAlone.add(target.id);
        continue;
      }
      const points = new Map((target.bayPoints ?? []).map((p) => [p.bay, p]));
      for (const p of d.points) points.set(p.bay, p);
      const merged: TimedList = {
        ...target,
        bays: [...new Set([...(target.bays ?? []), ...d.bays])].sort((a, b) => a - b),
        ...(points.size ? { bayPoints: [...points.values()].sort((a, b) => a.bay - b.bay) } : {}),
        updatedAt: now,
      };
      changed.set(merged.id, { list: merged, isNew: isNewTarget });
      noteFile(merged.id, d.source);
      for (const k of keysOf(merged)) index.set(k, merged);
      continue;
    }
    if (d.kind === 'timed' && d.captured) {
      const own = target?.type === 'timed' || target?.type === 'permit_zone' ? target.segment : d.list.segment;
      // A kerb not entered yet, or with no line, is on the same block as its other side.
      const line = segmentPoints(own) ?? blocks.get(blockOf(own)) ?? null;
      const checked = checkPins(d, target, lastingId(target), own, line, opts.confirmed, !!chosen);
      sections.push(...checked.sections);
      if (!checked.draft) continue;
      d = checked.draft;
    }
    let next: PlateList;
    let isNew = true;
    if (!target) next = { ...structuredClone(d.list), id: systemId ?? uid(), createdAt: now, updatedAt: now } as PlateList;
    else {
      isNew = changed.get(target.id)?.isNew ?? false;
      if (!isNew && !opts.updateExisting) {
        leftAlone.add(target.id);
        continue;
      }
      next = mergeInto(target, d, now);
    }
    changed.set(next.id, { list: next, isNew });
    byId.set(next.id, next);
    noteFile(next.id, d.source);
    for (const k of [...keys, ...keysOf(next)]) index.set(k, next);
  }
  // Every list an import creates or changes is a system list (OQ26-5): in EnforcementMAPS its
  // settings are not edited on the device. Record which file(s) it came from.
  for (const [id, files] of filesById) {
    const c = changed.get(id);
    if (c) c.list = { ...c.list, source: systemSource([...files].join(', '), now) };
  }
  const createdLists = [...changed.values()].filter((c) => c.isNew).map((c) => c.list);
  return {
    created: createdLists,
    updated: [...changed.values()].filter((c) => !c.isNew).map((c) => c.list),
    unchanged: leftAlone.size,
    unmatchedBays,
    sections,
    placeholders: createdLists.filter((l) => l.type === 'timed' && !l.restrictions.length && !l.untimedControls?.some((c) => c.section?.a && c.section.b)).length,
  };
}

/** How a captured road differs from a kerb's: by road segment ID, else by suburb. Empty: it does not. */
function roadDiffers(d: TimedDraft, kerb: PlateList): string {
  const l = d.list;
  const id = 'roadSegmentId' in kerb ? kerb.roadSegmentId?.trim() : '';
  if (id && l.roadSegmentId) return id === l.roadSegmentId ? '' : `The pins say road segment ${l.roadSegmentId}; this kerb is ${id}.`;
  const [suburb, has] = [l.segment.suburb, 'segment' in kerb ? kerb.segment?.suburb ?? '' : ''].map((x) => x.trim());
  return suburb && has && normName(suburb) !== normName(has) ? `The pins say ${suburb}; this kerb is in ${has}.` : '';
}

/** The kerbs pins can belong to, of those with their street, cross streets and side: the same road first. */
function kerbsForPins(d: TimedDraft, lists: Iterable<PlateList>): PlateList[] {
  const key = segmentKey(d.list.segment);
  const same = [...lists].filter((l) => (l.type === 'timed' || (l.type === 'permit_zone' && l.externalId)) && segmentKey(l.segment) === key);
  const id = d.list.roadSegmentId;
  const suburb = normName(d.list.segment.suburb.trim());
  const like = same.filter((l) => !roadDiffers(d, l));
  return [
    same.filter((l) => id && 'roadSegmentId' in l && l.roadSegmentId?.trim() === id),
    like.filter((l) => suburb && 'segment' in l && normName(l.segment?.suburb?.trim() ?? '') === suburb),
    like,
  ].find((x) => x.length) ?? same;
}

const pinsId = (r: CapturedRow) => [captureKey(r.row), ...[r.pins?.a, r.pins?.b].map((p) => (p ? `${p.lat},${p.lng}` : ''))];
const signsText = (n: number) => (n === 1 ? '1 sign or meter' : `${n} signs or meters`);

/** What one captured row puts on the kerb. */
function signOfRow(file: string, row: CapturedRow, road: string): { sign?: UntimedControl; limit?: TimedRestriction } {
  const out: ImportResult = { file, kind: 'field-capture', drafts: [], issues: [], skipped: [] };
  timedFromRows(file, [row], out, road);
  const l = out.drafts[0]?.kind === 'timed' ? out.drafts[0].list : undefined;
  return { ...(l?.untimedControls?.[0] ? { sign: l.untimedControls[0] } : {}), ...(l?.restrictions[0] ? { limit: l.restrictions[0] } : {}) };
}

/**
 * A captured kerb's rows against the kerb. A row in doubt is left out whole, with its payment numbers,
 * until the officer confirms it; the confirmation is of these pins with this sign, so another file of
 * the same name asks again. Null: nothing is left.
 */
function checkPins(d: TimedDraft, target: PlateList | undefined, targetId: string, segment: StreetSegment, line: LatLng[] | null, confirmed: ReadonlySet<string> | undefined, chosen: boolean): { draft: TimedDraft | null; sections: ImportedSection[] } {
  const { file, rows, road } = d.captured!;
  const sections: ImportedSection[] = [];
  const kerbId = [file, targetId, segment.suburb, segmentKey(segment), target && 'roadSegmentId' in target ? target.roadSegmentId ?? '' : '', d.list.roadSegmentId ?? '', d.list.segment.suburb];

  const doubt = chosen ? '' : road === UNCLEAR_ROAD ? 'Another road has the same street, cross streets and side, and the pins do not say which one this is.' : target ? roadDiffers(d, target) : '';
  if (doubt) {
    const id = JSON.stringify([...kerbId, doubt, ...rows.map(pinsId)]);
    const held = !confirmed?.has(id);
    sections.push({ id, segment, name: signsText(rows.length), place: '', section: {}, part: false, line, road: doubt, held, short: false });
    if (held) return { draft: null, sections };
  }

  const accepted = rows.filter((r) => {
    if (!r.pins?.a) return true;
    const { sign, limit } = signOfRow(file, r, road);
    const far = line ? Math.max(...[r.pins.a, r.pins.b].flatMap((p) => (p ? [distanceToPoints(p, line)] : []))) : 0;
    const was = target?.type === 'timed' ? target.untimedControls ?? [] : [];
    const on = sign?.section && target?.type === 'timed' ? signOnKerb(sign, was, segmentPoints(target.segment)) : { unclear: false };
    const overlaps = on.unclear;
    const had = on.at === undefined ? undefined : was[on.at]!.section;
    const kept = !!had && !!sign?.section && joinEnds(had, sign.section) === had;
    const doubtful = far > PIN_FAR_M || overlaps;
    const id = JSON.stringify([...kerbId, far > PIN_FAR_M, overlaps, ...pinsId(r)]);
    const held = doubtful && !confirmed?.has(id);
    if (sign?.section || doubtful) {
      const shown = sign ?? (limit ? { control: 'time_limit' as const, label: 'Time limit', signMinutes: limit.limitMinutes } : { control: 'other' as const, label: r.row.control === 'permit_zone' ? 'Permit zone' : 'Meter or kerb details' });
      const length = sign?.section ? sectionLength(r.pins, line) : null;
      sections.push({
        id, segment, name: sectionSignName(shown), place: sectionPlaceName(shown), section: kept ? had : r.pins, part: !!sign?.section, line, held, ...(kept ? { kept } : {}),
        short: length !== null && length <= sectionAccuracy(r.pins.a) + sectionAccuracy(r.pins.b!) + 8,
        ...(far > PIN_FAR_M ? { farM: Math.round(far) } : {}), ...(overlaps ? { overlaps } : {}),
      });
    }
    return !held;
  });
  if (accepted.length === rows.length) return { draft: d, sections };
  const again: ImportResult = { file, kind: 'field-capture', drafts: [], issues: [], skipped: [] };
  timedFromRows(file, accepted, again, road);
  const draft = again.drafts[0];
  return { draft: draft?.kind === 'timed' ? { ...draft, source: d.source } : null, sections };
}

const timesKey = (c: { days: readonly number[]; allDay: boolean; startTime: string; endTime: string }, what: string) =>
  [what, [...c.days].sort().join(''), c.allDay ? 'all' : `${c.startTime}-${c.endTime}`].join('|');
const untimedKey = (c: UntimedControl) => timesKey(c, `${c.control}|${c.control === 'time_limit' || c.control === 'loading_zone' ? c.signMinutes ?? '' : c.control === 'other' ? c.label.toLowerCase() : ''}`);
/** A limit row by what it is: a loading zone is not ordinary parking for the same time. */
const limitKey = (r: TimedRestriction) => timesKey(r, `${/^LZ|\bloading\b/i.test(`${r.code} ${r.description}`) ? 'loading_zone' : 'time_limit'}|${r.limitMinutes}`);

/** Which of the kerb's signs a sign with pins is: the one at its place, else one with no ends yet. `unclear`: the pins do not tell. */
function signOnKerb(c: UntimedControl, was: readonly UntimedControl[], line: LatLng[] | null, taken?: ReadonlySet<number>): { at?: number; unclear: boolean } {
  const same: number[] = [], free: number[] = [];
  let part = false;
  let exact: number | undefined;
  was.forEach((x, i) => {
    if (taken?.has(i) || untimedKey(x) !== untimedKey(c)) return;
    if (!x.section?.a && !x.section?.b) free.push(i);
    else {
      const how = c.section ? compareSections(x.section, c.section, line) : 'same';
      if (how === 'same' && c.section && samePins(x.section, c.section)) exact ??= i;
      if (how === 'same') same.push(i);
      else if (how === 'part') part = true;
    }
  });
  if (exact !== undefined) return { at: exact, unclear: false };
  const only = same.length === 1 ? was[same[0]!]!.section! : undefined;
  // It also reaches into another section, with ends that are not this one's; or it does not tell which end was recorded.
  const unclear = same.length > 1 || (part && !(only && c.section && sameEnds(only, c.section))) || (!!only && !!c.section && !joinEnds(only, c.section));
  const at = unclear ? undefined : same[0] ?? free[0];
  return { ...(at === undefined ? {} : { at }), unclear };
}

/** The very same pins, in either order: the file read again. */
const samePins = (x: KerbSection, y: KerbSection) => {
  const [p, q] = [x, y].map((s) => [s.a, s.b].map((e) => (e ? pointText(e) : '')).sort().join('|'));
  return p === q;
};

/** A sign's ends with those of new pins: what was set on site or on a map stays, and a pair fills the end that is missing. Null: the pair does not tell which. */
function joinEnds(had: KerbSection, given: KerbSection): KerbSection | null {
  const set = [had.a, had.b].some((p) => p && p.source !== 'avenza');
  if (had.a && had.b) return set || !given.b ? had : { ...given, ...(had.label ? { label: had.label } : {}) };
  if (set) return given.a && given.b ? fillEnd(had, { a: given.a, b: given.b }) : had;
  return { ...given, ...(had.label ? { label: had.label } : {}) };
}

/**
 * Pins add their signs to the kerb's own. A sign already at that place is not entered twice, and its ends
 * set on site or on a map stay; the same sign elsewhere on the kerb is another one. A limit now known to
 * cover part of the kerb no longer covers all of it. A limit for the whole kerb takes the place of the
 * kerb's limits, as from any other file.
 */
function withCaptured(target: TimedList, l: TimedDraft['list']): Pick<TimedList, 'restrictions' | 'untimedControls'> {
  const was = target.untimedControls ?? [];
  const signs = [...was];
  const taken = new Set<number>();
  const line = segmentPoints(target.segment);
  const inPart = new Set<string>();
  // Paid parking with no time limit can be on the kerb as a "P TICKET" row of a whole day: the same sign.
  const isRow = (c: UntimedControl) => (c.control === 'ticket' || c.control === 'metered')
    && target.restrictions.some((r) => r.code.toUpperCase() === c.label.toUpperCase() && r.limitMinutes === 1440 && timesKey(r, '') === timesKey(c, ''));
  for (const c of (l.untimedControls ?? []).filter((x) => !isRow(x))) {
    const { at } = signOnKerb(c, was, line, taken);
    const old = at === undefined ? undefined : was[at]!;
    const [had, given] = [old?.section, c.section];
    const section = given && had && (had.a || had.b) ? joinEnds(had, given) ?? given : given && had?.label ? { ...given, label: had.label } : given;
    const whole = c.signMinutes ? timesKey(c, `${c.control}|${c.signMinutes}`) : '';
    if (whole && given?.b) inPart.add(whole);
    const paidBy = c.paidBy ?? old?.paidBy ?? (whole ? target.restrictions.find((r) => limitKey(r) === whole)?.paidBy : undefined);
    const minutes = c.signMinutes ?? old?.signMinutes;
    const next: UntimedControl = {
      ...c, ...(minutes ? { signMinutes: minutes } : {}), ...(paidBy ? { paidBy } : {}),
      ...(section ? { section } : {}),
    };
    if (at === undefined) signs.push(next);
    else {
      taken.add(at);
      // Said again without pins: nothing new is known of where it is.
      signs[at] = given || !old!.extent ? next : { ...next, extent: old!.extent, ...(had ? { section: had } : {}) };
    }
  }
  return { restrictions: l.restrictions.length ? l.restrictions : target.restrictions.filter((r) => !inPart.has(limitKey(r))), untimedControls: signs };
}

/** Payment numbers read off pins join the kerb's own; a pin without one clears nothing. */
function joinPayment(was: PaymentAreas | undefined, given: PaymentAreas | undefined): PaymentAreas | undefined {
  if (!was || !given) return was ?? given;
  const a = normalisePayment(was), b = normalisePayment(given);
  const known = new Set((a.meters ?? []).map((m) => m.id));
  return cleanPayment({
    ...b, ...a,
    easyPark: [...new Set([...a.easyPark, ...b.easyPark])],
    payStay: [...a.payStay, ...b.payStay.filter((z) => !a.payStay.some((x) => x.zone === z.zone))],
    meters: [...(a.meters ?? []), ...(b.meters ?? []).filter((m) => !known.has(m.id))],
  });
}

/**
 * Each placemark is added to the kerb's notes once, however often its file is read and in any order.
 * What is said of its sign goes with it, and is not said again for placemarks already noted.
 */
function joinNotes(was: unknown, rows: readonly CapturedRow[]): string {
  // A kerb restored from a backup can have no notes.
  let notes = typeof was === 'string' ? was.trim() : '';
  for (const { row, sources = [] } of rows) {
    const fresh = sources.filter((x) => !notes.includes(x));
    const said = sources.reduce((text, x) => text.replace(x, ''), row.notes ?? '').replace(/\s+/g, ' ').trim();
    const add = [...fresh, ...(said && (fresh.length || !notes.includes(said)) ? [said] : [])];
    notes = [notes, ...add].filter(Boolean).join(' ');
  }
  return notes;
}

/**
 * The kerb's own area after pins that name `given`. A pin has the area code only: the council written on
 * the kerb's own area stays, as its other areas take theirs from it.
 */
function capturedRpa(target: TimedList, given: string | undefined): string | undefined {
  if (!target.rpa?.trim() || !given) return given || target.rpa;
  const own = parseArea(target.rpa);
  const { area } = parseArea(given);
  if (own.area === area || target.acceptedAreas?.some((a) => parseArea(a).area === area)) return target.rpa;
  return own.council ? areaId({ code: own.council }, area) : given;
}

/** A permit zone kerb as a timed list with the PZ sign on it, so that pins can add another sign beside it. */
function permitZoneAsTimed(l: PermitZoneList): TimedList {
  const { type: _t, councilCode: _c, schedule, ...rest } = l;
  const times = schedule?.length ? schedule : [{ days: [0, 1, 2, 3, 4, 5, 6] as Weekday[], allDay: true, startTime: '00:00', endTime: '24:00' }];
  return { ...rest, type: 'timed', restrictions: [], allowListIds: [], untimedControls: times.map((t) => ({ control: 'permit_zone', label: 'Permit zone', ...t, description: '' })) };
}

/** The file's payment details, with the kerb's own for each column the file leaves out (a blank column clears). */
function withOmitted(given: PaymentAreas, was: PaymentAreas, cols: NonNullable<TimedDraft['paymentColumns']>): PaymentAreas | undefined {
  const old = normalisePayment(was);
  const meters = (old.meters ?? []).flatMap((m) => {
    if (!m.easyPark.length && !m.payStay.length) return cols.meters ? [] : [m];
    const kept = { ...m, easyPark: cols.easyPark ? [] : m.easyPark, payStay: cols.payStay ? [] : m.payStay };
    return kept.easyPark.length || kept.payStay.length ? [kept] : [];
  });
  const parkingArea = given.parkingArea ?? (cols.parkingArea ? undefined : old.parkingArea);
  return cleanPayment({
    ...(parkingArea ? { parkingArea } : {}),
    easyPark: [...given.easyPark, ...(cols.easyPark ? [] : old.easyPark)],
    payStay: [...given.payStay, ...(cols.payStay ? [] : old.payStay)],
    meters: [...(given.meters ?? []), ...meters],
  });
}

function mergedPayment(target: TimedList, draft: TimedDraft) {
  const cols = draft.paymentColumns;
  if (draft.list.payment) return cols && target.payment ? withOmitted(draft.list.payment, target.payment, cols) : draft.list.payment;
  if (draft.pending || !cols || !target.payment || (!cols.easyPark && !cols.payStay)) return target.payment;
  const signs = [...target.restrictions, ...(target.untimedControls ?? [])];
  const areas = new Set(signs.flatMap(s => cols.easyPark ? s.paidBy?.easyPark ?? [] : []));
  const zones = new Set(signs.flatMap(s => cols.payStay ? s.paidBy?.payStay ?? [] : []));
  const p = normalisePayment(target.payment);
  return cleanPayment({
    ...p,
    easyPark: p.easyPark.filter(a => !areas.has(a)),
    payStay: p.payStay.filter(z => !zones.has(z.zone)),
    meters: p.meters?.flatMap(m => {
      if (!m.easyPark.length && !m.payStay.length) return [m];
      const easyPark = m.easyPark.filter(a => !areas.has(a));
      const payStay = m.payStay.filter(z => !zones.has(z));
      return easyPark.length || payStay.length ? [{ ...m, easyPark, payStay }] : [];
    }),
  });
}

/** The same sign at the same times: its type and allowance, not its wording. */
const signKey = (s: TimedRestriction | UntimedControl): string => JSON.stringify([
  ...('control' in s ? [s.control] : [spaceTypeOf(s), s.code, s.limitMinutes]), [...s.days].sort(), s.allDay || [s.startTime, s.endTime],
]);

/**
 * A column the file leaves out leaves its numbers alone, so each stays with the sign it pays for:
 * the new sign that is the old one, where there is one of each.
 */
function keepPaidBy<T extends TimedRestriction | UntimedControl>(next: readonly T[], was: readonly T[], cols: TimedDraft['paymentColumns'], payment: PaymentAreas | undefined): T[] {
  const signs = structuredClone(next) as T[];
  if (!cols || (cols.easyPark && cols.payStay)) return signs;
  const only = (xs: readonly T[], key: string) => { const same = xs.filter((x) => signKey(x) === key); return same.length === 1 ? same[0] : undefined; };
  return signs.map((s) => {
    const key = signKey(s);
    const old = only(signs, key) && only(was, key)?.paidBy;
    if (!old) return s;
    const paidBy = { easyPark: (cols.easyPark ? s.paidBy : old)?.easyPark ?? [], payStay: (cols.payStay ? s.paidBy : old)?.payStay ?? [] };
    return withPrunedPaidBy({ ...s, paidBy }, payment);
  });
}

function mergeInto(target: PlateList, d: ImportDraft, now: number): PlateList {
  // The kerb's signs changed type (pending or timed → PZ only, or PZ → timed): the new list takes
  // the kerb's place, keeping its ID so earlier scans stay linked to it.
  const kept = { id: target.id, createdAt: target.createdAt, updatedAt: now, ...(target.source ? { source: target.source } : {}) };
  if (d.kind === 'permit_zone' && (target.type === 'permit_zone' || target.type === 'timed')) {
    return { ...structuredClone(d.list), ...kept, notes: d.list.notes || target.notes } as PlateList;
  }
  if (d.kind === 'timed' && target.type === 'permit_zone') {
    if (d.pending) return target;
    if (d.captured) {
      // A limit for the whole kerb takes the place of the zone's sign; what else is known of the kerb stays.
      const asTimed = permitZoneAsTimed(target);
      return mergeInto(d.list.restrictions.length ? { ...asTimed, untimedControls: [] } : asTimed, d, now);
    }
    return { ...structuredClone(d.list), ...kept, notes: d.list.notes || target.notes } as PlateList;
  }
  if (d.kind === 'timed' && target.type === 'timed') {
    const l = d.list;
    // permit_area given: its other areas replace the kerb's (one value clears them, WS7). A pin gives the
    // area on one sign, not all that the kerb accepts, so it takes none away.
    const { acceptedAreas: keptAreas, ...base } = target;
    const rpa = d.captured ? capturedRpa(target, l.rpa) : l.rpa;
    const areas = d.captured ? keptAreas?.filter((a) => !rpa || parseArea(a).area !== parseArea(rpa).area) : l.rpa ? l.acceptedAreas : keptAreas;
    const payment = d.captured ? joinPayment(target.payment, l.payment) : mergedPayment(target, d);
    const cols = d.captured ? undefined : d.paymentColumns;
    const signs = d.captured && !d.pending ? withCaptured(target, l) : { restrictions: l.restrictions, untimedControls: keepSignExtent(l.untimedControls ?? [], target.untimedControls ?? []) };
    return {
      ...base,
      ...(areas?.length ? { acceptedAreas: [...areas] } : {}),
      ...(l.patrolZone ? { patrolZone: l.patrolZone } : {}),
      ...(l.patrolZoneName ? { patrolZoneName: l.patrolZoneName } : {}),
      ...(rpa ? { rpa } : {}),
      ...(l.roadSegmentId && !(d.captured && target.roadSegmentId) ? { roadSegmentId: l.roadSegmentId } : {}),
      ...(l.bays?.length && (!d.systemId || !target.bays?.length) ? { bays: l.bays } : {}),
      ...(l.bayPoints?.length ? { bayPoints: l.bayPoints } : {}),
      ...(l.roadReference ? { roadReference: l.roadReference } : {}),
      ...(l.externalId ? { externalId: l.externalId } : {}),
      ...(l.displayId ? { displayId: l.displayId } : {}),
      ...(l.areaState ? { areaState: l.areaState } : {}),
      // Signs supplied: they replace the kerb's untimed rules too, so a PZ taken off the signs is no
      // longer enforced. A pending row leaves them as they were.
      ...(d.pending ? {} : { untimedControls: keepPaidBy(signs.untimedControls ?? [], target.untimedControls ?? [], cols, payment) }),
      payment,
      segment: { ...target.segment, ...(l.segment.suburb && !(d.captured && target.segment.suburb) ? { suburb: l.segment.suburb } : {}) },
      restrictions: d.pending ? target.restrictions : keepPaidBy(signs.restrictions, target.restrictions, cols, payment),
      notes: d.captured ? joinNotes(target.notes, d.captured.rows) : l.notes || target.notes,
      updatedAt: now,
    };
  }
  if ((d.kind === 'allow' && target.type === 'allow') || (d.kind === 'hot' && target.type === 'hot')) {
    const entries = [...target.entries] as (AllowEntry | HotEntry)[];
    for (const e of d.list.entries as (AllowEntry | HotEntry)[]) {
      const i = entries.findIndex((x) => x.key === e.key);
      if (i >= 0) entries[i] = { ...e, id: entries[i]!.id, addedAt: entries[i]!.addedAt };
      else entries.push(e);
    }
    return { ...target, entries, updatedAt: now } as PlateList;
  }
  return target;
}
