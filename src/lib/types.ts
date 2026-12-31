/** Domain model for PlateWatch. All timestamps are epoch milliseconds (UTC). */

export type ListType = 'allow' | 'timed' | 'hot' | 'permit_zone';

/**
 * Where a list came from (WF-S26 OQ26-5, owner decision 23/11/2026).
 * - `system`: applied to the device from outside — imported from a file today; in EnforcementMAPS,
 *   published from the CommandMAPS dashboard by a team leader or parking services management.
 * - `officer`: created on the device by the officer for their patrol (a daily digital chalking list).
 * Lists saved before this field existed have none and are treated as `officer` lists with no day.
 */
export type ListOrigin = 'system' | 'officer';

export interface ListSource {
  origin: ListOrigin;
  /** File name(s) a system list was imported from, joined with ", ". */
  importedFrom?: string;
  /** When a system list was last imported or updated by an import. */
  importedAt?: number;
  /** Officer lists: the local day ("YYYY-MM-DD") the list was created for. */
  serviceDay?: string;
}

export interface BaseList {
  id: string;
  type: ListType;
  name: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
  /** Provenance; absent on lists saved before it existed. See `lib/listPolicy.ts`. */
  source?: ListSource;
}

/* ───────────────────────────── Vehicle details ───────────────────────────── */

/**
 * Vehicle details as infringement issuance requires them (owner direction 23/11/2026): Licence
 * plate (the entry's own plate), Registration type, Make, Type, Colour. The same structure is used
 * wherever PlateWatch holds a vehicle description (hot lists, permits, the infringement hand-off).
 */
export interface VehicleDetails {
  /** Code from REGISTRATION_TYPES (private, commercial, company, lease, diplomatic, other). */
  registrationType: string;
  make: string;
  /** Vehicle type (body type) code from VEHICLE_TYPES, shown as "Type". */
  bodyType: string;
  colour: string;
  /** State or territory of registration; VIC when not given. */
  registrationState?: string;
}

/**
 * Residential permit types (owner direction 23/11/2026):
 * - RPA — residential parking area: any time-restricted or paid space within the area.
 * - RSP — residential street permit: anywhere on the street segment of the registered address.
 * - RP  — resident permit: directly in front of the registered address.
 * - FS  — foreshore: free parking in paid foreshore spaces in the council area; time limits apply.
 * A combination (prefix with COMB, e.g. RPA/COMB/FS) holds every listed type.
 */
/** CS: community service worker or approved foreshore club member (City of Port Phillip PKCC). */
export type PermitType = 'RPA' | 'RSP' | 'RP' | 'FS' | 'CS';

/* ───────────────────────────── Allow list ───────────────────────────── */

export interface AllowEntry {
  id: string;
  /** Plate as entered/displayed (uppercase, spacing removed). */
  plate: string;
  /** Strict canonical matching key — see plate.ts. */
  key: string;
  /** Free label, e.g. resident name or "Visitor permit". */
  label: string;
  /** Permit / authority reference number. */
  permitNo: string;
  /** Optional validity window, local date "YYYY-MM-DD" (inclusive). */
  validFrom: string;
  validTo: string;
  addedAt: number;
  /** Vehicle details held with the permit (licence plate is `plate`). */
  registrationType?: string;
  make?: string;
  bodyType?: string;
  colour?: string;
  registrationState?: string;
  /** Permit types from the permit number prefix (RPA, RSP, RP, FS; COMB for a combination). */
  permitTypes?: PermitType[];
  /** Issuing council: user-facing code (com) and, once onboarded, the CivicMAPS linking ID. */
  council?: { code: string; linkingId?: string };
  /**
   * Registered address the permit is tied to (RSP: its street segment; RP: in front of it).
   * `location`: the address point (WGS84), e.g. from Vicmap Address, for the live position match.
   */
  address?: { streetNumber: string; street: string; location?: { lat: number; lng: number } };
  /** Residential parking area the permit applies to, as the issuing council holds it (e.g. "12"). */
  rpa?: string;
  /** Streets a street-specific resident permit applies to. */
  streets?: string[];
}

export interface AllowList extends BaseList {
  type: 'allow';
  entries: AllowEntry[];
}

/* ───────────────────────────── Timed list ───────────────────────────── */

export type StreetSide = 'both' | 'north' | 'south' | 'east' | 'west' | 'centre' | 'odd' | 'even';

export interface StreetSegment {
  /** Street the segment is on, e.g. "Smith Street". */
  street: string;
  /** Cross street at one end. */
  fromStreet: string;
  /** Cross street at the other end. */
  toStreet: string;
  side: StreetSide;
  suburb: string;
  /**
   * Part of the side, where signs change part way along: from and to a bay ("Bay 58"), an
   * address ("234 Little Bourke Street") or a cross street. Absent when the list covers the side.
   */
  subFrom?: string;
  subTo?: string;
  /**
   * Where the segment is on the ground: its end points (the intersections with the cross streets),
   * published with the list so every handset can order kerbs nearest first without looking them up
   * (owner 18/12/2026). One point when only one end is known. Dropped when the street or a cross
   * street is changed, since the points would then be for another segment.
   */
  points?: SegmentPoint[];
}

export interface SegmentPoint { lat: number; lng: number }

/** 0 = Sunday … 6 = Saturday (matches Date#getDay). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** How a space is paid for (owner decision OQ30-7, 29/11/2026): time limit only, meter or ticket machine. */
export type SpaceType = 'timed' | 'meter' | 'ticket';

export interface TimedRestriction {
  /** Explicit space type (OQ30-7). Absent on lists saved before it existed: read with spaceTypeOf(). */
  spaceType?: SpaceType;
  /** A signed paid control with no time allowance. */
  paymentOnly?: boolean;
  /** Set on the restriction a red sign without a time limit puts in force (`restrictionInForce`); never on a stored row. */
  redSign?: RedSign;
  /** The section of the kerb it applies in (`sectionKey`), set by `kerbView`; never on a stored row. */
  sectionId?: string;
  id: string;
  /** Signage code, e.g. "2P", "1/2P", "P15". */
  code: string;
  /** Time allowance in minutes. */
  limitMinutes: number;
  /** Extra tolerance before a re-sighting is treated as an overstay. */
  graceMinutes: number;
  days: Weekday[];
  /** Local "HH:MM". If end <= start the period crosses midnight. */
  startTime: string;
  /** Local "HH:MM" or "24:00". */
  endTime: string;
  /** True = restriction applies at all times on the selected days. */
  allDay: boolean;
  /** Free description, e.g. "Permit zone 12 excepted". */
  description: string;
  /**
   * The segment's EasyPark areas and PayStay zones that pay for this restriction (values from the
   * list's payment). Absent or empty: not tied to a payment number.
   */
  paidBy?: PaidBy;
}

/** Payment numbers tied to a restriction or a meter. */
export interface PaidBy {
  easyPark: string[];
  payStay: string[];
}

/**
 * A parking meter. It pays for the whole segment (and its parking area) when it lists no numbers,
 * otherwise for the EasyPark areas and PayStay zones it lists; one meter can serve several.
 */
export interface Meter extends PaidBy {
  /** As printed on the meter, e.g. "GLP1". */
  id: string;
}

export interface PaymentAreas {
  /**
   * Parking area number (e.g. City of Melbourne): one per road segment, used to pay at the meter
   * or in EasyPark. A bay's kerb sign is this number followed by the bay number (637 + 58 = 63758).
   */
  parkingArea?: string;
  /** EasyPark area numbers; a segment can have several (e.g. one side changes restriction mid-day). */
  easyPark: string[];
  /**
   * PayStay zones; City of Port Phillip numbers are 3388 + segment number + four digits for the side.
   * `meter` is only on lists saved before meters were separate (one meter per zone entry);
   * normalisePayment moves it into `meters`.
   */
  payStay: { zone: string; meter?: string }[];
  /** Meters on this segment and what each pays for. */
  meters?: Meter[];
}

export interface BayPoint {
  bay: number;
  lat: number;
  lng: number;
  /** Kerb plate number, when the council does not number plates as parking area + bay. */
  sign?: string;
}

/** Red signs that stop a vehicle, shown on a scan (owner 27/12/2026). */
export type RedSign = 'clearway' | 'no_stopping' | 'no_parking';

/** One end of a sign's section on the kerb (design approved 27/12/2026, kerb sections). */
export interface SectionPoint {
  lat: number;
  lng: number;
  /** Metres, when it was measured. Absent: taken as `sectionAccuracy` says for its source. */
  accuracy?: number;
  /** Recorded standing there, placed on a map, or read from an Avenza or GeoCapture file. */
  source: 'site' | 'map' | 'avenza' | 'geocapture';
  /** When it was recorded (epoch ms). */
  at?: number;
  /** Who placed it, by number (never by name). */
  officer?: string;
}

/** The part of the kerb a sign covers, from A to B. With one end only, the sign does not act on a scan. */
export interface KerbSection {
  a?: SectionPoint;
  b?: SectionPoint;
  /** Address, bay or landmark. */
  label?: string;
}

/** A signed control without a time allowance; kept for reference and export. */
export interface UntimedControl {
  /** civicmaps.kerbside_release rule type: no_stopping, no_parking, permit_zone, loading_zone… */
  control: 'time_limit' | 'metered' | 'ticket' | 'loading_zone' | 'permit_zone' | 'no_stopping' | 'no_parking' | 'clearway' | 'bus_zone' | 'taxi_zone' | 'accessible' | 'works_zone' | 'other';
  /** As shown, e.g. "No stopping", "Loading zone (no time limit given)". */
  label: string;
  days: Weekday[];
  allDay: boolean;
  startTime: string;
  endTime: string;
  description: string;
  /** A paid sign without an allowance: the segment's payment numbers that pay for it, as on a restriction. */
  paidBy?: PaidBy;
  /**
   * How much of the kerb the sign covers. `whole` acts on a scan for red signs; `part` acts only with
   * both ends of its `section`. Absent on signs stored before it existed: shown on the kerb card only.
   */
  extent?: 'whole' | 'part';
  section?: KerbSection;
  /**
   * The sign's own time in minutes. No Parking: absent means the 2 minutes of road rule 168. Loading
   * zone and time limit: it applies inside `section` only. It is kept here, not as a restriction row, so
   * an app from before sections never times the whole kerb by it.
   */
  signMinutes?: number;
  /** A time limit's space type (ticket or meter); absent: time limit only. */
  spaceType?: SpaceType;
}

export interface TimedList extends BaseList {
  payment?: PaymentAreas;
  type: 'timed';
  /** State the kerb is in (an imported release's `state`): the inferred state of registration when OCR reads none. */
  areaState?: string;
  /** Internal patrol zone / enforcement area number, e.g. "9". Home groups and filters lists by it. */
  patrolZone?: string;
  /** Operational name of the patrol zone used day to day, e.g. "Flagstaff". */
  patrolZoneName?: string;
  /** Residential permit area, e.g. "12". */
  rpa?: string;
  /**
   * Other permit areas this kerb accepts besides `rpa` (WS7, owner 21/12/2026): a boundary street
   * signed for both areas and their border permits, e.g. rpa 23 with ["24", "23B", "24B"].
   */
  acceptedAreas?: string[];
  /** Council road segment ID (e.g. City of Melbourne road corridor 20055). */
  roadSegmentId?: string;
  /** Bay numbers in this list; with the parking area they make each bay's kerb sign (645 + 58). */
  bays?: number[];
  /** Bay positions (WGS84) where known, with the kerb plate number when it is not area + bay. */
  bayPoints?: BayPoint[];
  /** Historical road inventory values for search and review. They do not configure payment or signs. */
  roadReference?: { bayPlates: string[]; parkingZones: string[] };
  /** Signs on this stretch with no time allowance (No Stopping, No Parking, Permit Zone…). */
  untimedControls?: UntimedControl[];
  /**
   * The extent this list came from in a civicmaps.kerbside_release: "<segment_id>:<side>:<part>".
   * Re-imports match on it before street names; exports keep it.
   */
  externalId?: string;
  /** What users see for the segment: council code + asset ID (com-20567), or + asset name until it has one. */
  displayId?: string;
  segment: StreetSegment;
  restrictions: TimedRestriction[];
  /** Linked allow lists (e.g. residential permits) exempt on this segment. */
  allowListIds: string[];
  /**
   * Owner 11/12/2026: checked, not missing. The segment has no timed parking. It has no restrictions,
   * is not a "restrictions to enter" placeholder, and stays part of the patrol coverage (sightings,
   * history, map, zone).
   */
  noTimedRestrictions?: boolean;
  /** Owner 11/12/2026: no residential permit scheme here. No RPA or linked allow lists, and residential permits do not exempt. */
  noPermitRestrictions?: boolean;
}

/* ────────────────────────────── Hot list ────────────────────────────── */

export const RISK_TAGS = [
  'aggressive',
  'previous_assault',
  'spitting',
  'verbal_abuse',
  'threats',
  'weapon_sighted',
  'flees_evades',
  'other',
] as const;
export type RiskTag = (typeof RISK_TAGS)[number];

export const RISK_TAG_LABELS: Record<RiskTag, string> = {
  aggressive: 'Aggressive',
  previous_assault: 'Previous assault',
  spitting: 'Spitting',
  verbal_abuse: 'Verbal abuse',
  threats: 'Threats / intimidation',
  weapon_sighted: 'Weapon sighted',
  flees_evades: 'Flees / evades',
  other: 'Other',
};

export type RiskLevel = 'caution' | 'high' | 'extreme';

export const RISK_LEVEL_LABELS: Record<RiskLevel, string> = {
  caution: 'Caution',
  high: 'High risk',
  extreme: 'Extreme risk',
};

export interface HotEntry {
  id: string;
  plate: string;
  key: string;
  risks: RiskTag[];
  riskLevel: RiskLevel;
  /** Vehicle details (licence plate is `plate`). */
  registrationType: string;
  make: string;
  bodyType: string;
  colour: string;
  /** Not part of the vehicle-details structure: kept only on entries saved before it; shown in notes. */
  model?: string;
  notes: string;
  /**
   * Brief instruction with its cause, shown first on the hot-list pop-up (owner 25/11/2026), e.g.
   * "Do not approach — prior aggressive male driver interaction".
   */
  alertMessage?: string;
  /** Registered owner description where known (personal information). */
  ownerDescription?: string;
  addedAt: number;
}

export interface HotList extends BaseList {
  type: 'hot';
  /** Another council's hot list, shared with this handset (`lib/sharedHotLists.ts`): its council code. */
  sharedBy?: string;
  entries: HotEntry[];
}

/**
 * A kerb where only holders of the area's residential permit may park (PZ), at all times unless the
 * signs split it by time period (owner direction 30/11/2026; a split kerb is a timed list).
 */
export interface PermitZoneList extends BaseList {
  type: 'permit_zone';
  segment: StreetSegment;
  councilCode: string;
  rpa: string;
  /** Other permit areas this zone accepts besides `rpa` (WS7), as on a timed kerb. */
  acceptedAreas?: string[];
  /** Imported kerb: the dataset extent ID ("<segment_id>:<side>:<part>"), and its patrol zone. */
  externalId?: string;
  patrolZone?: string;
  patrolZoneName?: string;
  /** When the PZ is in force; absent means at all times. Outside it the kerb has no restriction. */
  schedule?: PermitZonePeriod[];
}

/** A period a permit zone is signed for (days and hours, as on an untimed control). */
export type PermitZonePeriod = Pick<UntimedControl, 'days' | 'allDay' | 'startTime' | 'endTime'>;

export type PlateList = AllowList | TimedList | HotList | PermitZoneList;

export interface PatrolAreaAssignment {
  type: 'patrol_zone' | 'rpa';
  value: string;
}

/* ─────────────────────────── Capture metadata ─────────────────────────── */

export interface GeoFix {
  latitude: number;
  longitude: number;
  /** Horizontal accuracy radius in metres (95% confidence per W3C spec). */
  accuracy: number;
  altitude: number | null;
  altitudeAccuracy: number | null;
  heading: number | null;
  speed: number | null;
  /** When the fix was produced (epoch ms). */
  timestamp: number;
}

export interface TimingLocation {
  segmentId: string;
  side: StreetSide;
  parkingAreaId: string | null;
  /** Distinguishes parts of the same road side. Null means the whole side. */
  extentId?: string | null;
  /**
   * The described segment (street and cross streets, see describedSegmentKey): the segment's
   * identity on lists without a council road segment ID. Absent on timings saved before 1.2.0.
   */
  segmentKey?: string;
}

export interface CaptureMeta {
  timeSource?: 'photo_exif' | 'file_selection' | 'typed';
  timingLocation?: TimingLocation;
  segment?: StreetSegment;
  restriction?: TimedRestriction | null;
  payment?: PaymentAreas;
  /** The kerb section the scan was placed against: in it (GPS or the officer), or outside it on the officer's word. */
  section?: { id?: string; name: string; inside: boolean; by: 'gps' | 'officer'; toEndM?: number };
  /**
   * The permit zone the scan was checked against: on a permit zone list (with its schedule, if
   * any), or on a timed kerb that was a permit zone at that moment ("PZ at all other times"; the
   * zone was in force, so no schedule). Signs and list types can change on re-import; a correction
   * re-checks the scan under what applied when it was taken.
   */
  permitZone?: {
    councilCode: string; rpa: string; segment: StreetSegment; schedule?: PermitZonePeriod[];
    /** The other areas the zone accepted at the scan (WS7); a permit added later is checked against these. */
    acceptedAreas?: string[];
    /**
     * Epoch ms: when the permit check this scan was taken in ends (its hours, the next time limit or
     * midnight, whichever is first), fixed at capture so a later sign change cannot extend it.
     * Absent on a permit zone list's scans (`schedule` says) and on older ones.
     */
    endsAt?: number;
  };
  /**
   * The officer signed in when the photo was taken (review R06): who captured it, whoever later sends
   * it. Absent on scans from before 1.6.7, and when no officer was set.
   */
  officerNumber?: string;
  /** Device clock at shutter (epoch ms). */
  capturedAt: number;
  /** Device local time with UTC offset, ISO 8601, e.g. 2026-11-20T09:14:03.120+11:00 */
  capturedAtLocal: string;
  /** IANA zone, e.g. Australia/Melbourne. */
  timeZone: string;
  location: GeoFix | null;
  /** Age of the fix relative to capture, ms. */
  locationAgeMs: number | null;
  userAgent: string;
}

/* ─────────────────────────────── Records ─────────────────────────────── */

export type ScanOutcome =
  | "reviewed"
  | 'recorded' // first sighting in segment — allowance clock started
  | 'within_allowance' // re-sighting, still inside allowance
  | 'overstay' // re-sighting, allowance (+grace) exceeded
  | 'hot_sighting' // hot list match evidence
  | 'permit_unconfirmed' // no applicable permit confirmed during this permit-zone check
  | 'permit_valid' // officer confirmed a permit exempts the vehicle here — sighting recorded, no allowance clock
  | 'flag_confirmed'; // known disability / emergency vehicle confirmed on check — recorded, no allowance clock

/** Where a look-alike candidate came from (WF-S28). */
export type LookalikeSource = 'timed' | 'hot' | 'allow';
/** The officer's choice on a look-alike candidate (WF-S28). */
export type LookalikeChoice = 'same' | 'different' | 'hot_confirmed' | 'not_hot' | 'permit_plate' | 'not_permit';

/**
 * A look-alike candidate shown to the officer and what they chose (WF-S28). Every candidate shown
 * is kept (OQ28-7); `readAs` is always the plate as read on this scan.
 */
export interface LookalikeLink {
  readAs: string;
  candidatePlate: string;
  source: LookalikeSource;
  /** Timed: observation id; hot: hot-list entry id; allow: allow entry id. */
  candidateId: string;
  choice: LookalikeChoice;
  decidedAt: number;
}

/** Requirements §11: what PlateWatch stores back after the EnforcementMAPS wizard. */
export interface InfringementRecord {
  status: 'allocated' | 'cancelled' | 'issued' | 'void_requested' | 'voided';
  /** 'pending' while statements wait in the handset queue; 'rejected' if the server refused them. */
  sync: 'pending' | 'synced' | 'rejected';
  pinSource: 'device';
  handoffId: string;
  /** Infringement number (I-N, 20 digits). */
  number: string;
  offenceCode: string;
  offenceOverridden: boolean;
  /** Epoch ms: first sighting (records before 15/12/2026: their own time from). */
  timeFrom: number;
  /** Epoch ms: offence time. Absent on records issued before 15/12/2026. */
  offenceAt?: number;
  /** Epoch ms: overstay (701) only, the same as the issue time. Older records: as entered. */
  timeTo?: number;
  issuedAt?: number;
  officerNumber: string;
  /** Derived internal 702 classification (702 / 702e, owner 25/11/2026); never shown as a code. */
  internalVariant?: 'no_payment' | 'expired_session' | 'unknown';
  /** This number replaced an earlier one on the same sighting (void + reissue, no approval). */
  reissueOf?: string;
  /** Void requested without a reissue: waits for supervisor approval in CommandMAPS (23/11/2026). */
  voidRequest?: { reason: VoidReason; note?: string; requestedAt: number; decidedAt?: number; decision?: 'approved' | 'rejected'; decidedBy?: string };
  /** Customer payment recorded by the infringement system (development backend: simulated). */
  paidAt?: number;
  /** Why the server refused the signed statements, when `sync` is 'rejected'. */
  syncError?: string;
}

/** Owner examples (23/11/2026). Incorrect details go through a reissue instead. */
export type VoidReason = 'officer_error' | 'permit_displayed' | 'incorrect_offence' | 'incorrect_vehicle_details' | 'non_conforming_signage' | 'other';

export interface SignedStatementJson {
  statement: Record<string, unknown>;
  signature: string;
  hash: string;
}

/** What the development host uploads for one infringement number. */
export interface IssueBundle {
  keyId: string;
  allocation: SignedStatementJson;
  /** Issue (or cancel) statement over the record. */
  closing?: SignedStatementJson;
  /** The issued record (absent for a cancelled number). */
  record?: IssuedRecord;
}

/** The infringement as issued in the wizard; its canonical SHA-256 is signed by the issue statement. */
/** What an issue-wizard photo shows. */
export type EvidencePhotoRole = 'vehicle' | 'plate' | 'signage' | 'tyre_valve' | 'context' | 'notice_affixed' | 'other';

/**
 * A photo added in the issue wizard. The bytes stay on the device (kv `infPhoto:<id>`) until the
 * backend has them; the record carries the hash, so the upload is checked against what was signed.
 */
export interface EvidencePhoto {
  id: string;
  role: EvidencePhotoRole;
  /**
   * ISO 8601. `timeSource` says what it is: 'shutter' = the camera file's own time, taken within
   * minutes of being handed to PlateWatch; 'added' = when the photo reached PlateWatch (an upload,
   * or a camera file without a usable time), not when it was taken.
   */
  capturedAt: string;
  /** Absent on photos added before 10/12/2026: read as 'added'. */
  timeSource?: 'shutter' | 'added';
  /** ISO 8601: when the photo reached PlateWatch (after the officer accepted it in the camera). */
  addedAt?: string;
  sha256: string;
  source: 'camera' | 'upload';
  /** An uploaded file's own modified time (ISO), as the file reports it: not verified. */
  fileTime?: string;
  /** GPS at `capturedAt` (camera only: an upload's place is not known). */
  location?: { lat: number; lng: number; accuracyM: number; fixAgeMs: number };
  mime: string;
  bytes: number;
  width?: number;
  height?: number;
}

/** How the notice reaches the driver: handed over, affixed to the vehicle, or posted by the office. */
export type ServiceMethod = 'hand' | 'affix' | 'post';

/**
 * What happened at service, after the issue (owner 09/12/2026). Kept on the device under kv
 * `service:<number>` and sent to the backend. Affix needs a photo of the notice on the vehicle; a
 * notice that could not be handed over or affixed (the driver left) is changed to post.
 */
export interface ServiceEvent {
  number: string;
  method: ServiceMethod;
  /** The method chosen in the wizard, when the officer had to change it here. */
  plannedMethod?: ServiceMethod;
  changeReason?: string;
  /** ISO 8601: when the officer finished service (for post: when it was queued). */
  servedAt: string;
  location?: { lat: number; lng: number; accuracyM: number };
  /** Notices printed on the street (reprints included). */
  prints: number;
  printedAt?: string;
  affixPhoto?: EvidencePhoto;
  driverDescription?: string;
}

export interface IssuedRecord {
  number: string;
  handoffId: string;
  handoff: Record<string, unknown>;
  offenceCode: '701' | '702' | '728' | '621';
  offenceOverridden: boolean;
  internalVariant?: 'no_payment' | 'expired_session' | 'unknown';
  /**
   * ISO 8601 with offset. Four times, never interchangeable (docs/INFRINGEMENT-TIMES.md):
   * time from = first sighting; offence time; time to = finalised and printed, 701 only;
   * issued = finalised and printed. Records without `offenceAt` were issued before 15/12/2026,
   * when time from could be the paid to and time to was entered by the officer.
   */
  timeFrom: string;
  offenceAt?: string;
  timeTo?: string;
  issuedAt: string;
  notes: string;
  evidenceOverride?: { reason: string };
  /** Photos taken or uploaded in the issue wizard (owner 09/12/2026), signed with the record. */
  photos?: EvidencePhoto[];
  /** How the officer chose to serve the notice (owner 09/12/2026). */
  service?: { method: ServiceMethod; driverDescription?: string };
  vehicle: Record<string, unknown>;
  officerNumber: string;
  reissueOf?: string;
  reissueReason?: VoidReason;
  /**
   * The penalty resolved at issue (owner 15/12/2026; src/lib/offenceCatalogue.ts), signed with the
   * record and printed as is: never recalculated for a reprint. Absent on records issued before it.
   */
  penalty?: { cents: number; units: number; register: string; council: string };
  /** yyyy-mm-dd: the issue date plus 28 days. */
  dueDate?: string;
  /**
   * A test notice (owner 15/12/2026): issued against a test server (loopback, or one whose
   * /api/health lists test-issues). Signed with the record, so every print and the evidence
   * package carry TEST - NOT A VALID NOTICE, reprints included.
   */
  test?: true;
}

/** Where the officer checked payment (WF-S30). */
export type PaymentSource = 'easypark' | 'paystay' | 'meter' | 'ticket' | 'other';

/** The officer's payment check on a first sighting in a paid space (WF-S30). */
export interface PaymentCheck {
  status: 'paid' | 'not_found';
  source: PaymentSource;
  /** The number checked, e.g. "7514" (EasyPark area) or a meter ID. */
  sourceRef?: string;
  /** Epoch ms; paidTo required when status is 'paid'. */
  paidFrom?: number;
  paidTo?: number;
  checkedAt: number;
  /** Officer number. */
  checkedBy: string;
  /** Earlier paid-to values when updated at a later scan (top-up, OQ30-1). */
  history?: { paidTo: number; checkedAt: number; checkedBy: string }[];
  /** How the result was obtained (WF-S30 rev B): the automatic provider lookup or the officer's own check. Absent = manual (older records). */
  method?: 'lookup' | 'manual';
  /** Only payments for another parking area, segment or side were found: the latest of them, as evidence (30i). */
  lastValidPayment?: PaymentElsewhere;
  /** Photo of the dashboard ticket (OQ30-3): required when a displayed ticket has expired; part of the evidence package. */
  ticketPhoto?: { image: Blob; sha256: string; capturedAt: number };
  /** The officer chose this result when a manual check and the lookup disagreed (30j). */
  approved?: { method: 'lookup' | 'manual'; by: string; at: number };
}

/** A paid session the provider holds for another parking area, segment or side (WF-S30 30i). */
export interface PaymentElsewhere {
  source: PaymentSource;
  sourceRef: string;
  segmentId?: string;
  side?: string;
  paidFrom: number;
  paidTo: number;
}

/**
 * The automatic payment lookup made for one scan (WF-S30 rev B). Kept on the record whatever
 * happens next. `unchecked` = no authoritative answer; the cause is recorded, never shown.
 */
export interface PaymentLookup {
  state: 'paid' | 'expired' | 'not_found' | 'no_valid_here' | 'unchecked';
  sessions?: PaymentSession[];
  reason?: 'offline' | 'provider_unavailable' | 'not_configured';
  /** When the provider answered, or the attempt ended. */
  at: number;
  /** The session for this parking area (paid / expired). */
  session?: { source: PaymentSource; sourceRef: string; paidFrom: number; paidTo: number };
  lastValidPayment?: PaymentElsewhere;
}

/** A sighting of a plate from the council's plate history (any officer), without images (WS3 4.2). */
export interface SharedSighting {
  id: string;
  plate: string;
  outcome: string;
  capturedAt: number;
  officerNumber: string | null;
  listId: string | null;
  location: { lat: number; lng: number; accuracyM: number | null } | null;
  /** Synced from this device. */
  mine: boolean;
}

export interface PaymentSession {
  source: PaymentSource;
  sourceRef: string;
  paidFrom: number;
  paidTo: number;
  parkingAreaId?: string;
  segmentId?: string | null;
  side?: string | null;
}

export interface ScanRecord {
  captureMethod?: 'typed';
  ocrPlate?: string;
  plateCorrections?: { from: string; to: string; at: number }[];
  revisions?: {at:number; plate:string; outcome:ScanOutcome}[];
  /** Payment result that drives 701 / 702 for this scan: the lookup's, the officer's, or the one approved (WF-S30). */
  payment?: PaymentCheck;
  /** Automatic payment lookup made at this scan (WF-S30 rev B). */
  paymentLookup?: PaymentLookup;
  /** The officer's manual check when it disagrees with the lookup and awaits approval, or the result not chosen (30j). */
  paymentAlt?: PaymentCheck;
  /** A manual check and the lookup disagree: no 702 and no infringement until one is approved (30j). */
  paymentConflict?: boolean;
  /** Infringement issued (or started and cancelled) from this scan, stored back from EnforcementMAPS (WF-S31). */
  infringement?: InfringementRecord;
  /** Earlier infringements on this sighting, newest last (voided by a reissue, or cancelled reissues). */
  infringementHistory?: InfringementRecord[];
  /** Look-alike candidates shown before this scan was recorded, with the officer's choices (WF-S28). */
  lookalikes?: LookalikeLink[];
  /**
   * A first sighting kept without a timing: the officer has not chosen Proceed (Single mode or the
   * camera, no payment required). A correction never starts a timing for it; Proceed (or a ticket /
   * disability dismissal) replaces the record with a timed one.
   */
  timingHeld?: true;
  /** Overstay alert dismissed by the officer after checking the vehicle. */
  /** `offenceCode`: the offence alert dismissed (DRTV or a warning, owner 15/12/2026). */
  /**
   * Field report 22/12/2026: a permit-zone flag dismissed for a displayed visitor permit or a physical
   * RPA also keeps the officer who dismissed it and, for an RPA, the permit as entered. The scan's
   * outcome stays as read (`permit_unconfirmed`): the dismissal records why no 728 followed.
   */
  alertDismissal?: { reason: DismissReason; at: number; offenceCode?: '701' | '702' | '728' | '621'; officerNumber?: string; permit?: DisplayedPermit };
  /** Owner 15/12/2026: an official warning recorded instead of an infringement. */
  warning?: OfficialWarning;
  /**
   * Field test 2026-12-07 1.4: on an overstay, "Same position? (tyre/valve)" answered before the
   * infringement wizard. Only `same` continues to it.
   */
  positionCheck?: { answer: 'same' | 'moved'; at: number };
  /** A dismissed payment alert applies to this sighting. The parking timing continues. */
  paymentAlertDismissedAt?: number;
  /** Known-vehicle check on this scan: confirmed (tag kept) or not confirmed (tag removed). */
  flagCheck?: { kind: PlateFlagKind; result: 'confirmed' | 'removed' };
  /** WS3 4.1 (OQ35-4): an expired permit held for the plate was shown at this scan. */
  expiredPermit?: { permitNo?: string; listName: string; validTo?: string };
  /** Why the scan started no clock: the permit the officer accepted, or an earlier dismissal. */
  exemption?: { by: 'permit'; permitNo: string; listName: string; status: string } | { by: 'dismissed_earlier'; reason: DismissReason };
  /**
   * Owner 15/12/2026: the permit displayed in the vehicle was added at this scan (src/lib/fieldPermit.ts).
   * `photo`: the officer's photo of it (bytes kept on the device under kv `infPhoto:<id>`, hash here);
   * `read`: what text recognition filled in and what the officer changed; `plateOnPermit`: whether
   * the scanned plate was read on the permit.
   */
  fieldPermit?: {
    permitNo: string;
    addedAt: number;
    /** Officer signed in when it was added (field report 22/12/2026); absent on earlier records. */
    officerNumber?: string;
    /** Added from the record after the scan, not at the read (field report 22/12/2026). */
    afterScan?: true;
    /**
     * The permit as entered (Codex review on #144): kept on the scan whether or not it became the
     * plate's permit tag, so the scan shows why it covered (or did not cover) the zone at the time.
     */
    details?: { council: string; types: PermitType[]; area?: string; street?: string; validFrom?: string; validTo: string };
    photo?: EvidencePhoto;
    read: { filled: string[]; changed: string[] };
    plateOnPermit: 'match' | 'similar' | 'other' | 'not_found' | 'not_read';
  };
  /** Owner 15/12/2026: a valid permit that applies here was recorded at the read, with no review screen. */
  recordedAtRead?: true;
  /**
   * Field test 15/12/2026: accepted without a review screen because the read scored at or above the
   * officer's threshold (src/lib/reviewConfidence.ts). `superseded`: a permit recorded at the read
   * that went back to review when later frames read the plate differently (the review's record replaces it).
   */
  reviewAuto?: { confidence: number; threshold: number; at: number; reasons: string[] };
  supersededAtReview?: true;
  amendmentResult?: string;
  amendmentMatches?: string[];
  id: string;
  listId: string;
  /** Observation this scan belongs to (timed lists only). */
  observationId: string | null;
  plate: string;
  key: string;
  /** Raw OCR text before officer correction. */
  ocrText: string;
  /**
   * Make (from badge or model text), paint colour and state of registration (from the state
   * printed on the plate) read from the capture, kept apart from the plate; they pre-fill the infringement hand-off for the officer to confirm (vehicleRead.ts).
   */
  vehicleRead?: { make?: string; makeSource?: 'logo' | 'officer' | 'unclear'; colour?: string; registrationState?: string; stateSource?: 'ocr' | 'inferred' | 'officer' };
  /**
   * Field test 2026-12-08 item 3: where `vehicleRead`'s make and colour came from. `inherited`: a
   * re-sighting takes them from the first sighting; `officer`: set or confirmed in the pickers.
   * Absent: the automatic read (a first sighting, or a record saved before 1.3.0).
   */
  vehicleSource?: 'inherited' | 'officer';
  /**
   * The parts of `vehicleRead` that came from another sighting of the timing, with that sighting's ID
   * (both, for one confirmed on a comparison of two); a part not named is this record's own. A plate correction takes back what crossed over (review of #201).
   */
  vehicleFrom?: { make?: string[]; colour?: string[]; state?: string[] };
  /** 8 Dec item 3: what this record had of its own where `vehicleRead` holds another sighting's. Never shown as its value; a plate correction goes back to it. */
  autoVehicleRead?: ScanRecord['vehicleRead'];
  /** Patrol capture with other readings: the readings offered and the one the officer kept (field test item 8). */
  variantCheck?: { shown: string[]; kept: string; choice: 'primary' | 'variant' | 'typed' };
  /** Tesseract mean confidence 0–100 (null for ML Kit and patrol readings, and manual entry). */
  ocrConfidence: number | null;
  /** Engine that read the plate; null when typed. Absent on records saved before 21 Nov 2026. */
  ocrEngine?: 'tesseract' | 'mlkit' | 'patrol' | null;
  /** True when the officer changed the OCR result before checking. */
  corrected: boolean;
  outcome: ScanOutcome;
  meta: CaptureMeta;
  /** JPEG with EXIF GPS + DateTimeOriginal embedded. */
  image: Blob;
  thumb: Blob;
  /** Hex SHA-256 of `image` bytes, computed at capture. */
  sha256: string;
  createdAt: number;
}

/**
 * A patrol capture the officer dismissed at review (sign text, a misread, a vehicle not of
 * interest). Kept in one global list, apart from every plate list: it starts no timing and
 * matches nothing, but the frame and its metadata stay available until deleted or purged.
 */
export interface DismissedCapture {
  id: string;
  /** Plate field as it stood when dismissed (the reading, or the officer's edit). */
  plate: string;
  ocrText: string;
  ocrEngine: ScanRecord['ocrEngine'];
  /** List the capture was being reviewed for; the list may since have been deleted. */
  intendedListId: string;
  intendedListName: string;
  meta: CaptureMeta;
  image: Blob;
  thumb: Blob;
  sha256: string;
  /** When it was dismissed. */
  createdAt: number;
}

/** `dismissed`: an overstay alert the officer dismissed with a reason (see DismissReason). */
/** `issued`: closed by an infringement issued from this sighting (WF-S31 31f.2). */
export type ObservationStatus = 'active' | 'expired' | 'reset' | 'dismissed' | 'issued';

/** Why an officer dismissed an overstay alert after checking the vehicle. */
export type DismissReason = 'ticket_displayed' | 'disability_permit' | 'permit_displayed' | 'emergency_vehicle' | 'driver_returned' | 'warning'
  /** Field report 22/12/2026: a permit-zone (728) flag dismissed at the vehicle. */
  | 'visitor_permit' | 'rpa_displayed'
  /** Owner 27/12/2026: a red sign, and the vehicle is allowed to stop (a taxi or bus setting down). */
  | 'allowed_to_stop';

/** The permit the officer saw displayed when dismissing a permit-zone flag (field report 22/12/2026). */
export interface DisplayedPermit {
  permitNo?: string;
  /** Residential parking area on the permit (RPA). */
  area?: string;
  validFrom?: string;
  validTo?: string;
}

/**
 * Owner 15/12/2026: an official warning recorded for an offence instead of an infringement. Kept on
 * the scan (vehicle record history, synced with it) and listed for the plate (kv `warnings:<key>`),
 * so later scans of the vehicle show it.
 */
export interface OfficialWarning {
  offenceCode: '701' | '702' | '728' | '621';
  /** When the offence applied from (the offer's time from). */
  timeFrom: number;
  at: number;
  officerNumber: string;
}

/** A warning listed for a plate: the scan it is recorded on. */
export interface PlateWarning extends OfficialWarning {
  scanId: string;
  plate: string;
  listId: string;
}

/**
 * A plate tagged after a disability-permit or emergency-services dismissal, or a disability / PX2
 * permit an officer added to the permit list (interstate permits the council's data does not hold).
 * PX2 (owner direction 09/12/2026): double time in all green signed (timed) spaces, paid and not
 * paid; no access to disability-only spaces.
 */
/** `visitor` (owner 29/12/2026): seen with a visitor permit; prompts in that parking area's permit zones only. */
export type PlateFlagKind = 'disability' | 'px2' | 'permit' | 'emergency' | 'visitor';

/** Permit kinds an officer can add to the permit list by hand. */
export type ManualPermitKind = Extract<PlateFlagKind, 'disability' | 'px2'>;

/** A disability / PX2 permit's details, as the officer entered them (all optional but the plate). */
export interface FlagPermit {
  /** Permit number as printed on the permit. */
  number?: string;
  /** Issuing state or territory (VIC, NSW, …). */
  state?: string;
  /** Last day the permit is valid ("YYYY-MM-DD"); after it the permit no longer applies. */
  expires?: string;
  /** Permit added at the vehicle (src/lib/fieldPermit.ts): first day it is valid ("YYYY-MM-DD"). */
  validFrom?: string;
  /** Permit added at the vehicle: its types (from the number when it follows a council format). */
  types?: PermitType[];
  /**
   * A date came with the tag (a restore, an import or the backend) that is not a real calendar date,
   * such as 2027-02-31 (review R04). The date is not kept and the tag does not apply until the permit
   * is entered again; a tag that came with no date at all is not marked.
   */
  invalidDate?: true;
}

/**
 * Plate record tag: from the next day on, every scan of this plate on a timed list asks the
 * officer to check the vehicle (Confirmed keeps the tag, no timer; Dismiss removes it, timer runs).
 */
export interface PlateFlag {
  /** plateKey(plate). */
  key: string;
  plate: string;
  kind: PlateFlagKind;
  createdAt: number;
  /** Scan whose dismissal created the tag. */
  sourceScanId: string;
  /** Local day ("YYYY-MM-DD") the vehicle was last confirmed; scans that day need no check. */
  confirmedDay: string;
  /**
   * Permit displayed: where that permit applies (owner direction 30/11/2026). The tag only asks for
   * a check on a kerb in the same parking area (or, without one, on the same street).
   */
  where?: { council?: string; rpa?: string; street?: string };
  /** Disability / PX2 permit details (added to the permit list by an officer). */
  permit?: FlagPermit;
  /** `manual`: added from the permit list, not after a dismissal (`sourceScanId` is empty). */
  source?: 'manual';
}

/**
 * An observation is the "chalk" for one vehicle in one timed segment: it
 * starts at the first sighting and lasts until the restriction period that
 * was in force at that moment ends (or the officer resets it).
 */
/** A timing's payment state. `checkedAt` is set when no payment was found: when that was observed. */
export type TimingPayment = { status: 'paid' | 'not_found'; paidTo?: number; checkedAt?: number };

export interface Observation {
  paymentOnly?: boolean;
  /**
   * A No Parking timing (owner 27/12/2026). `limitMinutes` is how long a vehicle may stop; the
   * infringement (621) can be prepared from there. `graceMinutes` runs from there to when it, or an
   * official warning, can be issued.
   */
  redSign?: 'no_parking';
  /** The section of the kerb it was started in: a timing continues only in the same section. */
  sectionId?: string;
  timingLocation?: TimingLocation;
  id: string;
  listId: string;
  plate: string;
  key: string;
  firstScanId: string;
  lastScanId: string;
  startedAt: number;
  restrictionId: string;
  restrictionCode: string;
  limitMinutes: number;
  graceMinutes: number;
  /** startedAt + limit. */
  allowanceEndsAt: number;
  /** End of the restriction period instance the observation started in. */
  windowEndsAt: number;
  status: ObservationStatus;
  overstayFlaggedAt: number | null;
  closedAt: number | null;
  /** Closed automatically because the plate was scanned in another location (WF-S27 27h, owner 29/11/2026). */
  closedReason?: 'seen_elsewhere';
  /** The scan in the other location that closed it. */
  closedByScanId?: string;
  scanCount: number;
  /** Set when status is `dismissed`. */
  dismissReason?: DismissReason;
  /** Scans that joined this timing through a look-alike link ("Same vehicle", WF-S28). */
  linkedScanIds?: string[];
  /** A valid FS permit in a paid foreshore space: no payment required (no payment check, never 702); time limits apply. */
  paymentWaived?: 'foreshore' | 'ticket';
  /** Payment check result carried forward from the first scan so a re-scan can compare (WF-S30). */
  /** `checkedAt`: when no payment was found (epoch ms), the minute non-payment was observed. */
  payment?: TimingPayment;
  /**
   * Disability permit displayed: the allowance is twice the signed time (timed and paid + timed
   * spaces). `limitMinutes` / `allowanceEndsAt` hold the doubled values; this keeps the signed one.
   */
  concession?: { kind: 'disability'; baseLimitMinutes: number };
}

export interface Settings {
  /** Auto-delete scan records older than N days (0 = never). */
  retentionDays: number;
  /** Require a GPS fix before a scan can be checked. */
  requireLocation: boolean;
  /**
   * Field test 15/12/2026: patrol reads scoring at or above this read confidence (percent) skip the
   * end-of-patrol review (0 = every read is reviewed). See src/lib/reviewConfidence.ts.
   */
  autoReviewThreshold: number;
  /** Warn when the GPS accuracy radius exceeds this many metres. */
  accuracyWarnMetres: number;
  vibrate: boolean;
  sound: boolean;
  /** 1.6.0: alert sound volume, 0–100, set by the officer apart from vibration (owner 12/12/2026). */
  alertVolume: number;
  /** Last camera zoom the officer chose; reused by the scan and patrol cameras. */
  cameraZoom: number;
  /** Record field diagnostics on this device (see src/lib/diagnostics.ts). */
  diagnostics: boolean;
  /** Phone test (design 24/12/2026, step 3): read the make from the vehicle's logo too. Android app only. */
  logoReader: boolean;
  /** CivicMAPS display theme: light civic surfaces, or the design system's low-light dark theme. */
  theme: 'light' | 'dark';
  /**
   * Officer number for hot-list acknowledgements and payment checks (WF-S29 OQ29-4). Development
   * build only: EnforcementMAPS supplies it from the operating context. Empty until set.
   */
  officerNumber: string;
  /**
   * PlateWatch backend (development and field testing, `docs/BACKEND.md`): base URL and device
   * token. Empty = standalone. Inside EnforcementMAPS the host connection is used instead.
   */
  backendUrl: string;
  backendToken: string;
  /**
   * WS3 4.2 (OQ35-5): show the council's plate history from every officer on the plate screen.
   * Off by default: field test history is this device only; switch on once the backend serves it.
   */
  sharedHistory: boolean;
  /** State of registration assumed when OCR reads none and the list has no release state (field test item 3). */
  defaultState: string;
  /** Field test 2026-12-07 item 4: minutes before a segment's timings expire that its alarm rings (5–30). */
  alarmLeadMinutes: number;
  /**
   * Field reliability workplan 17/12/2026 package 5: a silent heads-up the lead time before a
   * side's return (never a sound). The return itself always rings once.
   */
  alarmHeadsUp: boolean;
  /** Field test 2026-12-07 item 5: council in use ('' = Automatic, from GPS); what it narrows is in councilFilter.ts. */
  council: string;
}

export const DEFAULT_SETTINGS: Settings = {
  retentionDays: 0,
  requireLocation: false,
  autoReviewThreshold: 90,
  accuracyWarnMetres: 25,
  vibrate: true,
  sound: true,
  alertVolume: 80,
  cameraZoom: 1,
  // On during the development field-test stage; turn the default off before production.
  diagnostics: true,
  logoReader: false,
  theme: 'light',
  officerNumber: '',
  backendUrl: '',
  backendToken: '',
  sharedHistory: false,
  defaultState: 'VIC',
  alarmLeadMinutes: 15,
  alarmHeadsUp: true,
  council: '',
};

/* ─────────────────────────── Hot-list entry log (WF-S29) ─────────────────────────── */

/**
 * The officer's safety acknowledgement on the hot-list pop-up (owner 25/11/2026):
 * - `safe_clear` — SAFE & CLEAR: the officer is safe and has left the road segment where the vehicle is.
 * - `code1` — CODE 1: duress; the whole branch is alerted.
 * - `interaction` — Confirmed (owner 12/12/2026): the sighting led to an interaction. `safe_clear` is
 *   also what Dismiss sends: a cautionary hit logged quietly with time and location.
 */
export type HotHitResponse = 'safe_clear' | 'code1' | 'interaction';

/** Kept for events saved before 25/11/2026. */
export type HotAlertRecipient = 'dispatch' | 'compliance_coordinator';

/** A hot-list hit as reported to the backend (opens the officer-safety pop-up). */
export interface HotHitPayload {
  id: string;
  plate: string;
  hotListEntryId: string;
  scanId: string | null;
  at: number;
  /** When a soft Code 1 is raised if the officer has not acknowledged. */
  ackDeadline: number;
  officerNumber: string;
  location: { lat: number; lng: number; accuracyM: number } | null;
  entry: { make: string; type: string; colour: string; riskLevel: string; risks: string[]; alertMessage?: string; ownerDescription?: string; /** The council that listed the vehicle, when another one. */ reportedBy?: string };
  where?: { listId: string; listName: string; displayId?: string };
}

/**
 * One event on a hot-list entry's log, saved on the device (sightings are the `hot_sighting`
 * scan records themselves):
 * - `hit`: the pop-up opened for this plate (time, location, officer); `hit` holds what the backend logs.
 * - `acknowledged`: the officer answered the pop-up — SAFE & CLEAR or CODE 1 — with an optional note.
 * - `lookalike_not_matched`: the officer decided a look-alike was not the hot-list vehicle (WF-S28 28e.5).
 */
export interface HotListEvent {
  id: string;
  kind: 'hit' | 'acknowledged' | 'lookalike_not_matched';
  /** Hot-list entry plate. */
  plate: string;
  key: string;
  hotListId: string;
  hotListEntryId: string;
  /** The scan this event belongs to (the hot_sighting record). */
  scanId: string | null;
  /** Epoch ms (device clock). */
  at: number;
  /** ISO 8601 with offset, e.g. 2026-11-21T10:41:07.402+11:00. */
  atLocal: string;
  officerNumber: string;
  location: { lat: number; lng: number; accuracyM: number } | null;
  device: string;
  /** Plate as read, for a look-alike decision. */
  readAs?: string;
  /** The hit this event belongs to (acknowledged). */
  hitId?: string;
  hit?: HotHitPayload;
  response?: HotHitResponse;
  /** Optional free text from the officer, kept on the plate's history. */
  note?: string;
  /** The deadline passed before the officer answered (a soft Code 1 was raised). */
  late?: boolean;
  /** Events saved before 25/11/2026. */
  notification?: { severity: 'soft_code1'; recipients: HotAlertRecipient[]; status: 'queued' | 'sent'; attempts: number; lastAttemptAt?: number; sentAt?: number };
}
