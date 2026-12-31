/** JSON backup / restore. Images are embedded as base64 data URLs when included. */
import { readSection } from './kerbSection';
import { getAllHotEvents, getAllObservations, getAllScans, getDismissed, getFlags, getLists, getRestrictionReportBackup, migrateVehicleDetails, replaceAll, type RestrictionReportBackup } from './db';
import { dataUrlToBlob } from './exif';
import { blobText, JsonSyntaxError, streamJsonObject } from './jsonStream';
import { plateKey } from './plate';
import { normalisePayment, prunePaidBy } from './payment';
import { SIDES } from './kerbsideRelease';
import { segmentPoints } from './segmentPosition';
import { PERMIT_TYPE_LABEL } from './permit';
import { flagPermit } from './permitList';
import type { RestrictionReport } from './restrictionReport';
import type { DismissedCapture, HotListEvent, Observation, PaidBy, PaymentAreas, PaymentCheck, PlateFlag, PlateList, ScanRecord, StreetSide } from './types';

export const BACKUP_SCHEMA = 'platewatch.backup';
export const BACKUP_VERSION = 2;

type SerialJpeg = Omit<RestrictionReport['photo'], 'image'> & { image: string };
type SerialPayment = Omit<PaymentCheck, 'ticketPhoto'> & { ticketPhoto?: SerialJpeg };
type SerialScan = Omit<ScanRecord, 'image' | 'thumb' | 'payment' | 'paymentAlt'> & {
  image: string | null; thumb: string | null; payment?: SerialPayment; paymentAlt?: SerialPayment;
};
type SerialDismissed = Omit<DismissedCapture, 'image' | 'thumb'> & { image: string; thumb: string };
type SerialReport = Omit<RestrictionReport, 'photo'> & { photo: SerialJpeg };

export interface BackupFile {
  schema: typeof BACKUP_SCHEMA;
  version: number;
  exportedAt: string;
  appVersion: string;
  includesScans: boolean;
  lists: PlateList[];
  observations: Observation[];
  scans: SerialScan[];
  /** Optional: patrol captures dismissed at review (absent in backups made before 21 Nov 2026). */
  includesDismissed?: boolean;
  dismissed?: SerialDismissed[];
  /** Plate record tags (known disability / emergency vehicles); exported with scan records. */
  flags?: PlateFlag[];
  /** Hot-list entry log events (acknowledgements, look-alike decisions); exported with scan records. */
  hotEvents?: HotListEvent[];
  /** Sign reports with the evidence and delivery state saved on this handset. */
  restrictionReports?: { report: SerialReport; pending: boolean }[];
}

export interface BackupOptions {
  /** Add the global Dismissed list, with its evidence images. Off by default. */
  includeDismissed?: boolean;
}

async function blobToDataUrl(b: Blob, fallbackType = 'application/octet-stream'): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${b.type || fallbackType};base64,${btoa(binary)}`;
}

async function exportPayment(check: PaymentCheck | undefined): Promise<SerialPayment | undefined> {
  if (!check) return undefined;
  const { ticketPhoto, ...rest } = check;
  if (ticketPhoto?.image instanceof Blob && ticketPhoto.image.size) {
    return { ...rest, ticketPhoto: { ...ticketPhoto, image: await blobToDataUrl(ticketPhoto.image, 'image/jpeg') } };
  }
  return rest;
}

/**
 * The backup file, built a record at a time: each scan (with its images as data URLs) becomes
 * its own Blob part as soon as it is serialised, so the whole file never exists as one string.
 * A full export of a large scan history used to build one huge JSON string, and the Android
 * WebView ran out of memory and crashed (lists-only exports were small enough).
 */
export async function createBackup(includeScans: boolean, appVersion: string, options: BackupOptions = {}): Promise<Blob> {
  const lists = await getLists();
  const observations = includeScans ? await getAllObservations() : [];
  const restrictionReports: BackupFile['restrictionReports'] = [];
  if (includeScans) {
    for (const { report, pending } of await getRestrictionReportBackup()) {
      const photo = { ...report.photo, image: await blobToDataUrl(report.photo.image, 'image/jpeg') };
      restrictionReports.push({ report: { ...report, photo }, pending });
    }
  }
  const head: Omit<BackupFile, 'scans' | 'dismissed'> = {
    schema: BACKUP_SCHEMA,
    // Older builds silently discard unknown list types. Keep v1 compatibility for other backups.
    version: lists.some(l => l.type === 'permit_zone') ? BACKUP_VERSION : 1,
    exportedAt: new Date().toISOString(),
    appVersion,
    includesScans: includeScans,
    lists,
    observations,
    includesDismissed: !!options.includeDismissed,
    ...(includeScans ? { flags: await getFlags(), hotEvents: await getAllHotEvents(), restrictionReports } : {}),
  };
  const parts: BlobPart[] = [JSON.stringify(head).slice(0, -1), ',"scans":['];
  if (includeScans) {
    let first = true;
    for (const s of await getAllScans()) {
      const [image, thumb, payment, paymentAlt] = await Promise.all([
        blobToDataUrl(s.image), blobToDataUrl(s.thumb), exportPayment(s.payment), exportPayment(s.paymentAlt),
      ]);
      const scan: SerialScan = { ...s, image, thumb, payment, paymentAlt };
      parts.push(new Blob([first ? '' : ',', JSON.stringify(scan)]));
      first = false;
    }
  }
  parts.push('],"dismissed":[');
  if (options.includeDismissed) {
    let first = true;
    for (const d of await getDismissed()) {
      const item: SerialDismissed = { ...d, image: await blobToDataUrl(d.image), thumb: await blobToDataUrl(d.thumb) };
      parts.push(new Blob([first ? '' : ',', JSON.stringify(item)]));
      first = false;
    }
  }
  parts.push(']}');
  return new Blob(parts, { type: 'application/json' });
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isSide = (value: unknown): value is StreetSide => typeof value === 'string' && SIDES.some((side) => side === value);

function importJpeg(value: unknown): RestrictionReport['photo'] | undefined {
  if (!isObj(value) || typeof value.image !== 'string' || !/^data:image\/jpeg;base64,[a-z0-9+/]+=*$/i.test(value.image)
    || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(value.sha256) || !finite(value.capturedAt)) return undefined;
  try {
    const image = dataUrlToBlob(value.image);
    if (image.size) return { image, sha256: value.sha256, capturedAt: value.capturedAt };
  } catch {
    // Retain the other records when one photo is corrupt.
  }
}

/** Older backups stored a Blob as {}, so retain the check but discard that missing photo. */
function importPayment(value: unknown): PaymentCheck | undefined {
  if (!isObj(value)) return undefined;
  const { ticketPhoto, ...rest } = value;
  const photo = importJpeg(ticketPhoto);
  return { ...rest, ...(photo ? { ticketPhoto: photo } : {}) } as PaymentCheck;
}

function importReport(value: unknown): RestrictionReportBackup | undefined {
  if (!isObj(value) || !isObj(value.report)) return undefined;
  const r = value.report;
  const missing = r.kind === 'missing_list';
  if (typeof r.id !== 'string' || !/^[a-z0-9-]{1,64}$/i.test(r.id) || typeof r.listId !== 'string' || (!r.listId && !missing)
    || typeof r.street !== 'string' || typeof r.fromStreet !== 'string' || typeof r.toStreet !== 'string'
    || !isSide(r.listedSide) || !isSide(r.side) || !finite(r.reportedAt)) return undefined;
  const photo = importJpeg(r.photo);
  if (!photo || photo.image.size > 12 * 1024 ** 2) return undefined;
  const loc = r.location;
  const location = isObj(loc) && finite(loc.latitude) && Math.abs(loc.latitude) <= 90
    && finite(loc.longitude) && Math.abs(loc.longitude) <= 180 && finite(loc.accuracy) && finite(loc.timestamp)
    ? { latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy, timestamp: loc.timestamp,
        altitude: finite(loc.altitude) ? loc.altitude : null, altitudeAccuracy: finite(loc.altitudeAccuracy) ? loc.altitudeAccuracy : null,
        heading: finite(loc.heading) ? loc.heading : null, speed: finite(loc.speed) ? loc.speed : null }
    : null;
  return { pending: value.pending === true, report: {
    ...(missing ? { kind: 'missing_list' as const } : {}),
    id: r.id, listId: r.listId, listName: str(r.listName), street: r.street, fromStreet: r.fromStreet, toStreet: r.toStreet,
    suburb: str(r.suburb), listedSide: r.listedSide, side: r.side, officerNumber: str(r.officerNumber), reportedAt: r.reportedAt,
    ...(typeof r.displayId === 'string' ? { displayId: r.displayId } : {}), ...(typeof r.roadSegmentId === 'string' ? { roadSegmentId: r.roadSegmentId } : {}),
    ...(typeof r.note === 'string' ? { note: r.note } : {}), location, photo,
  } };
}

/** Keep only well-formed paid-parking entries; anything else would crash rendering. */
export function sanitisePayment(v: unknown): PaymentAreas | undefined {
  if (!isObj(v)) return undefined;
  const easyPark = (Array.isArray(v.easyPark) ? v.easyPark : []).filter(
    (a): a is string => typeof a === 'string' && a.trim() !== '',
  );
  const payStay = (Array.isArray(v.payStay) ? v.payStay : [])
    .filter((p): p is Record<string, unknown> => isObj(p) && typeof p.zone === 'string' && p.zone.trim() !== '')
    .map((p) => ({ zone: str(p.zone), meter: str(p.meter) }));
  const parkingArea = typeof v.parkingArea === 'string' && v.parkingArea.trim() ? v.parkingArea.trim() : undefined;
  const meters = (Array.isArray(v.meters) ? v.meters : [])
    .filter((m): m is Record<string, unknown> => isObj(m) && typeof m.id === 'string' && m.id.trim() !== '')
    .map((m) => ({ id: str(m.id), ...sanitisePaidBy(m) }));
  return normalisePayment({ ...(parkingArea ? { parkingArea } : {}), easyPark, payStay, ...(meters.length ? { meters } : {}) });
}

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : []);

/** EasyPark areas and PayStay zones a restriction or meter is tied to. */
export function sanitisePaidBy(v: unknown): PaidBy {
  return isObj(v) ? { easyPark: strings(v.easyPark), payStay: strings(v.payStay) } : { easyPark: [], payStay: [] };
}

/** Validate and sanitise lists from an untrusted file. Throws with a readable message. */
/** A permit tag's place (parking area and council, or street), kept as text fields only. */
function flagWhere(v: unknown): Pick<PlateFlag, 'where'> {
  if (!isObj(v)) return {};
  const where: NonNullable<PlateFlag['where']> = {};
  for (const k of ['council', 'rpa', 'street'] as const) {
    const x = v[k];
    if (typeof x === 'string' && x.trim()) where[k] = x.trim().slice(0, 120);
  }
  return Object.keys(where).length ? { where } : {};
}

export function parseBackup(text: string): {
  lists: PlateList[];
  observations: Observation[];
  scans: ScanRecord[];
  /** Undefined when the backup does not include the Dismissed list. */
  dismissed?: DismissedCapture[];
  flags?: PlateFlag[];
  hotEvents?: HotListEvent[];
  restrictionReports?: RestrictionReportBackup[];
} {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('File is not valid JSON.');
  }
  return backupFromObject(raw);
}

type ParsedBackup = ReturnType<typeof parseBackup>;

/** One scan from a backup, its images back as Blobs; undefined when malformed. */
function importScan(s: unknown): ScanRecord | undefined {
  if (!isObj(s) || typeof s.id !== 'string' || typeof s.image !== 'string' || typeof s.thumb !== 'string') return undefined;
  if (!s.image.startsWith('data:image/') || !s.thumb.startsWith('data:image/')) return undefined;
  if (!isObj(s.meta) || typeof s.meta.capturedAt !== 'number') return undefined;
  if (typeof s.paymentAlertDismissedAt !== 'number' || !Number.isFinite(s.paymentAlertDismissedAt)) delete s.paymentAlertDismissedAt;
  const meta = { ...s.meta, payment: sanitisePayment(s.meta.payment) };
  return {
    ...(s as unknown as ScanRecord), meta: meta as unknown as ScanRecord['meta'],
    image: dataUrlToBlob(s.image), thumb: dataUrlToBlob(s.thumb),
    payment: importPayment(s.payment), paymentAlt: importPayment(s.paymentAlt),
  };
}

/** One dismissed capture from a backup; undefined when malformed. */
function importDismissed(d: unknown): DismissedCapture | undefined {
  if (!isObj(d) || typeof d.id !== 'string' || typeof d.image !== 'string' || typeof d.thumb !== 'string') return undefined;
  if (!d.image.startsWith('data:image/') || !d.thumb.startsWith('data:image/')) return undefined;
  if (!isObj(d.meta) || typeof d.meta.capturedAt !== 'number') return undefined;
  return {
    ...(d as unknown as DismissedCapture),
    plate: str(d.plate),
    ocrText: str(d.ocrText),
    intendedListId: str(d.intendedListId),
    intendedListName: str(d.intendedListName),
    createdAt: typeof d.createdAt === 'number' ? d.createdAt : d.meta.capturedAt,
    image: dataUrlToBlob(d.image),
    thumb: dataUrlToBlob(d.thumb),
  };
}

/**
 * A parsed backup object. `scans` and `dismissed` may be given already imported (the streamed
 * restore imports them one at a time as they are read).
 */
function backupFromObject(raw: unknown, streamed?: { scans: ScanRecord[]; dismissed: DismissedCapture[] }): ParsedBackup {
  if (!isObj(raw) || raw.schema !== BACKUP_SCHEMA) throw new Error('Not a PlateWatch backup file.');
  if (typeof raw.version !== 'number' || raw.version > BACKUP_VERSION)
    throw new Error('Backup was created by a newer version of PlateWatch.');
  if (!Array.isArray(raw.lists)) throw new Error('Backup has no lists.');

  const lists: PlateList[] = [];
  for (const l of raw.lists) {
    if (!isObj(l) || typeof l.id !== 'string' || typeof l.name !== 'string') continue;
    if (l.type !== 'allow' && l.type !== 'timed' && l.type !== 'hot' && l.type !== 'permit_zone') continue;
    if (l.type === 'permit_zone') {
      const seg = l.segment;
      if (!isObj(seg) || ![seg.street, seg.fromStreet, seg.toStreet].every(v => typeof v === 'string' && v.trim())
        || typeof seg.suburb !== 'string' || !['both', 'north', 'south', 'east', 'west', 'centre', 'odd', 'even'].includes(str(seg.side))
        || typeof l.councilCode !== 'string' || !/^[a-z]{2,8}$/.test(l.councilCode)
        || typeof l.rpa !== 'string' || !/^\d{1,2}[A-Z]?$/.test(l.rpa)) continue;
      const pts = segmentPoints(seg);
      if (pts) seg.points = pts;
      else delete seg.points;
    }
    // Other accepted permit areas (WS7): area codes only, the kerb's own area left out.
    if (l.type === 'timed' || l.type === 'permit_zone') {
      const own = typeof l.rpa === 'string' ? l.rpa.trim().toUpperCase() : '';
      const areas = Array.isArray(l.acceptedAreas)
        ? [...new Set((l.acceptedAreas as unknown[]).filter((x): x is string => typeof x === 'string').map((x) => x.trim().toUpperCase()))]
          .filter((x) => /^\d{1,2}[A-Z]?$/.test(x) && x !== own)
        : [];
      if (areas.length) l.acceptedAreas = areas;
      else delete l.acceptedAreas;
    }
    // Re-derive keys so tampered/old keys cannot cause false matches.
    if ((l.type === 'allow' || l.type === 'hot') && Array.isArray(l.entries)) {
      l.entries = (l.entries as Record<string, unknown>[])
        .filter((e) => isObj(e) && typeof e.plate === 'string')
        .map((e) => {
          const out: Record<string, unknown> = { ...e, key: plateKey(str(e.plate)) };
          // Permit details: strings only; streets a list of strings.
          for (const k of ['vehicle', 'rpa', 'registrationType', 'make', 'bodyType', 'colour', 'registrationState'] as const) if (typeof out[k] !== 'string' || !out[k]) delete out[k];
          // Permit details (schemas/civicmaps-parking-permit.v1.schema.json).
          if (Array.isArray(out.permitTypes)) out.permitTypes = (out.permitTypes as unknown[]).filter((t) => typeof t === 'string' && Object.hasOwn(PERMIT_TYPE_LABEL, t));
          if (!Array.isArray(out.permitTypes) || !(out.permitTypes as unknown[]).length) delete out.permitTypes;
          const c = out.council as Record<string, unknown> | undefined;
          if (isObj(c) && typeof c.code === 'string' && c.code) out.council = { code: c.code, ...(typeof c.linkingId === 'string' && c.linkingId ? { linkingId: c.linkingId } : {}) };
          else delete out.council;
          const ad = out.address as Record<string, unknown> | undefined;
          const loc = isObj(ad) && isObj(ad.location) ? (ad.location as Record<string, unknown>) : undefined;
          const point = loc && typeof loc.lat === 'number' && typeof loc.lng === 'number' && Math.abs(loc.lat) <= 90 && Math.abs(loc.lng) <= 180 ? { location: { lat: loc.lat, lng: loc.lng } } : {};
          if (isObj(ad) && typeof ad.street === 'string' && ad.street) out.address = { streetNumber: typeof ad.streetNumber === 'string' ? ad.streetNumber : '', street: ad.street, ...point };
          else delete out.address;
          if (Array.isArray(out.streets)) out.streets = (out.streets as unknown[]).filter((x): x is string => typeof x === 'string' && !!x.trim());
          if (!Array.isArray(out.streets) || !(out.streets as string[]).length) delete out.streets;
          return out;
        });
    }
    if (l.type === 'timed' && (!isObj(l.segment) || !Array.isArray(l.restrictions))) continue;
    if (l.type === 'timed') {
      if (!Array.isArray(l.allowListIds)) l.allowListIds = [];
      l.allowListIds = (l.allowListIds as unknown[]).filter((x): x is string => typeof x === 'string');
      l.payment = sanitisePayment(l.payment);
      // A restriction may only be tied to payment numbers the list has.
      for (const r of [...(l.restrictions as Record<string, unknown>[]), ...(Array.isArray(l.untimedControls) ? (l.untimedControls as Record<string, unknown>[]) : [])]) {
        if (!isObj(r)) continue;
        const paidBy = 'paidBy' in r ? prunePaidBy(sanitisePaidBy(r.paidBy), l.payment as PaymentAreas | undefined) : undefined;
        if (paidBy) r.paidBy = paidBy;
        else delete r.paidBy;
      }
      for (const k of ['patrolZone', 'patrolZoneName', 'rpa', 'roadSegmentId', 'displayId'] as const) if (typeof l[k] !== 'string') delete l[k];
      const seg = l.segment as Record<string, unknown>;
      for (const k of ['subFrom', 'subTo'] as const) if (typeof seg[k] !== 'string') delete seg[k];
      const pts = segmentPoints(seg);
      if (pts) seg.points = pts;
      else delete seg.points;
      if (Array.isArray(l.bays)) l.bays = (l.bays as unknown[]).filter((b): b is number => typeof b === 'number' && Number.isInteger(b) && b >= 0);
      else delete l.bays;
      if (typeof l.externalId !== 'string') delete l.externalId;
      if (Array.isArray(l.bayPoints))
        l.bayPoints = (l.bayPoints as unknown[]).filter(
          (p) => isObj(p) && Number.isInteger(p.bay) && typeof p.lat === 'number' && typeof p.lng === 'number' && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180,
        );
      else delete l.bayPoints;
      if (Array.isArray(l.untimedControls))
        l.untimedControls = (l.untimedControls as unknown[]).filter(
          (u) => isObj(u) && typeof u.control === 'string' && typeof u.label === 'string' && Array.isArray(u.days) && typeof u.allDay === 'boolean',
        ).map((u) => {
          const { extent, signMinutes, section: raw, ...rest } = u as Record<string, unknown>;
          const section = extent === 'part' ? readSection(raw) : undefined;
          return {
            ...rest, ...(extent === 'whole' || extent === 'part' ? { extent } : {}),
            ...(Number.isInteger(signMinutes) && (signMinutes as number) >= 1 && (signMinutes as number) <= 1440 ? { signMinutes } : {}),
            ...(section && Object.keys(section).length ? { section } : {}),
          };
        });
      else delete l.untimedControls;
    }
    // Provenance (OQ26-5): keep only a well-formed source; anything else counts as an officer list.
    if (isObj(l.source) && (l.source.origin === 'system' || l.source.origin === 'officer')) {
      const src = l.source;
      l.source = {
        origin: src.origin,
        ...(typeof src.importedFrom === 'string' ? { importedFrom: src.importedFrom } : {}),
        ...(typeof src.importedAt === 'number' && Number.isFinite(src.importedAt) ? { importedAt: src.importedAt } : {}),
        ...(typeof src.serviceDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(src.serviceDay) ? { serviceDay: src.serviceDay } : {}),
      };
    } else delete l.source;
    lists.push(migrateVehicleDetails(l as unknown as PlateList));
  }

  const observations = (Array.isArray(raw.observations) ? raw.observations : []).filter(
    (o): o is Observation => isObj(o) && typeof o.id === 'string' && typeof o.listId === 'string',
  );

  const scans: ScanRecord[] = streamed?.scans
    ?? (Array.isArray(raw.scans) ? raw.scans : []).map(importScan).filter((x): x is ScanRecord => !!x);
  const dismissed: DismissedCapture[] | undefined = raw.includesDismissed !== true ? undefined
    : streamed?.dismissed ?? (Array.isArray(raw.dismissed) ? raw.dismissed : []).map(importDismissed).filter((x): x is DismissedCapture => !!x);
  const flags = Array.isArray(raw.flags)
    ? (raw.flags as unknown[])
        .filter((f): f is Record<string, unknown> => isObj(f) && typeof f.plate === 'string' && (f.kind === 'disability' || f.kind === 'px2' || f.kind === 'permit' || f.kind === 'emergency' || f.kind === 'visitor'))
        .map((f): PlateFlag => ({
          key: plateKey(str(f.plate)),
          plate: str(f.plate),
          kind: f.kind as PlateFlag['kind'],
          createdAt: typeof f.createdAt === 'number' ? f.createdAt : 0,
          sourceScanId: str(f.sourceScanId),
          confirmedDay: typeof f.confirmedDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.confirmedDay) ? f.confirmedDay : '',
          ...flagWhere(f.where),
          ...flagPermit(f.permit),
          ...(f.source === 'manual' ? { source: 'manual' as const } : {}),
        }))
    : undefined;
  const hotEvents = Array.isArray(raw.hotEvents)
    ? (raw.hotEvents as unknown[]).filter(
        (e): e is HotListEvent =>
          isObj(e) && typeof e.id === 'string' && (e.kind === 'acknowledged' || e.kind === 'lookalike_not_matched') && typeof e.hotListEntryId === 'string' && typeof e.at === 'number',
      )
    : undefined;
  const restrictionReports = Array.isArray(raw.restrictionReports)
    ? raw.restrictionReports.map(importReport).filter((r) => r !== undefined) : undefined;
  return { lists, observations, scans, dismissed, ...(flags ? { flags } : {}), ...(hotEvents ? { hotEvents } : {}), ...(restrictionReports ? { restrictionReports } : {}) };
}

/**
 * Read a backup file a piece at a time: everything but the scans and dismissed captures is
 * parsed as before; those are read one at a time, their images turned into Blobs as they come,
 * so neither the file nor its images exist as one string (a large full backup crashed the
 * WebView when read whole). Restored in one transaction, as before.
 */
export async function readBackup(file: Blob): Promise<ParsedBackup> {
  const head: Record<string, unknown> = {};
  const scans: ScanRecord[] = [];
  const dismissed: DismissedCapture[] = [];
  try {
    await streamJsonObject(blobText(file), new Set(['scans', 'dismissed']), (key, value) => {
      // Stop at once on a file that is not a backup, before reading the rest of it.
      if (key === 'schema' && value !== BACKUP_SCHEMA) throw new Error('Not a PlateWatch backup file.');
      head[key] = value;
    }, (key, element) => {
      const item = key === 'scans' ? importScan(element) : importDismissed(element);
      if (item) (key === 'scans' ? scans : dismissed).push(item as ScanRecord & DismissedCapture);
    });
  } catch (e) {
    if (e instanceof JsonSyntaxError) throw new Error('File is not valid JSON.');
    throw e;
  }
  return backupFromObject(head, { scans, dismissed });
}

export interface RestoreCounts { lists: number; scans: number; dismissed: number; tags: number }

export async function restoreBackup(file: Blob | string, merge: boolean): Promise<RestoreCounts> {
  const data = await readBackup(typeof file === 'string' ? new Blob([file]) : file);
  return restoreParsed(data, merge);
}

export async function restoreParsed(data: ParsedBackup, merge: boolean): Promise<RestoreCounts> {
  await replaceAll({ ...data, merge });
  return { lists: data.lists.length, scans: data.scans.length, dismissed: data.dismissed?.length ?? 0, tags: data.flags?.length ?? 0 };
}

/** What a restore brought in, for the toast: tagged vehicles count too (a tags-only backup is not "nothing"). */
export function restoreSummary(r: RestoreCounts): string {
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const parts = [n(r.lists, 'list', 'lists'), n(r.scans, 'scan record', 'scan records')];
  if (r.tags) parts.push(n(r.tags, 'tagged vehicle', 'tagged vehicles'));
  if (r.dismissed) parts.push(n(r.dismissed, 'dismissed capture', 'dismissed captures'));
  return `Imported ${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}.`;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
