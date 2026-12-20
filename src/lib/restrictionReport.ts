/**
 * Placeholder segments (WS3 3.2, owner decision OQ26-14, 29/11/2026). A timed segment imported
 * without its parking restrictions cannot be scanned. The officer reports the missing restrictions
 * instead: a photo of the sign (mandatory) and the side of the street, confirmed or corrected. The
 * report goes to the backend (and on to CommandMAPS) through the outbox; the officer can then
 * create their own list for the shift from the same segment.
 */
import { getKv, getKvsByPrefix, putKvsAndQueue, RESTRICTION_REPORT_PREFIX, uid } from './db';
import type { CaptureMeta, PlateList, StreetSide, TimedList } from './types';

export interface RestrictionReport {
  id: string;
  /**
   * Decision 3c (owner 19/12/2026): 'missing_list' reports a list that is not on the handset at
   * all. It names no list: `listId` and `listName` are empty and `listedSide` repeats `side`.
   */
  kind?: 'missing_list';
  listId: string;
  listName: string;
  displayId?: string;
  roadSegmentId?: string;
  street: string;
  fromStreet: string;
  toStreet: string;
  suburb: string;
  /** Side as listed, and as the officer confirmed or corrected it. */
  listedSide: StreetSide;
  side: StreetSide;
  note?: string;
  photo: { image: Blob; sha256: string; capturedAt: number };
  location: CaptureMeta['location'];
  officerNumber: string;
  reportedAt: number;
}

/** A timed segment with no restrictions or untimed controls entered yet (WF-S26 26a.8), and not marked as having none. */
export function isPlaceholderList(l: PlateList | null | undefined): l is TimedList {
  return !!l && l.type === 'timed' && !l.noTimedRestrictions && !l.restrictions.length && !l.untimedControls?.length;
}

export function buildReport(args: {
  list: TimedList;
  side: StreetSide;
  note: string;
  photo: RestrictionReport['photo'] | undefined;
  location: CaptureMeta['location'];
  officerNumber: string;
  now?: number;
}): RestrictionReport | { error: string } {
  if (!args.photo) return { error: 'Photo of the parking sign required.' };
  const l = args.list;
  return {
    id: uid(),
    listId: l.id,
    listName: l.name,
    ...(l.displayId ? { displayId: l.displayId } : {}),
    ...(l.roadSegmentId ? { roadSegmentId: l.roadSegmentId } : {}),
    street: l.segment.street,
    fromStreet: l.segment.fromStreet,
    toStreet: l.segment.toStreet,
    suburb: l.segment.suburb,
    listedSide: l.segment.side,
    side: args.side,
    ...(args.note.trim() ? { note: args.note.trim().slice(0, 500) } : {}),
    photo: args.photo,
    location: args.location,
    officerNumber: args.officerNumber,
    reportedAt: args.now ?? Date.now(),
  };
}

/** Decision 3c: report a list that is missing altogether, for the console to publish. */
export function buildMissingListReport(args: {
  street: string;
  fromStreet: string;
  toStreet: string;
  suburb: string;
  side: StreetSide;
  note: string;
  photo: RestrictionReport['photo'] | undefined;
  location: CaptureMeta['location'];
  officerNumber: string;
  now?: number;
}): RestrictionReport | { error: string } {
  const street = args.street.trim().slice(0, 200);
  const fromStreet = args.fromStreet.trim().slice(0, 200);
  const toStreet = args.toStreet.trim().slice(0, 200);
  if (!street) return { error: 'Street required.' };
  if (!fromStreet || !toStreet) return { error: 'Both cross streets required.' };
  if (!args.photo) return { error: 'Photo of the parking sign required.' };
  return {
    id: uid(),
    kind: 'missing_list',
    listId: '',
    listName: '',
    street,
    fromStreet,
    toStreet,
    suburb: args.suburb.trim().slice(0, 120),
    listedSide: args.side,
    side: args.side,
    ...(args.note.trim() ? { note: args.note.trim().slice(0, 500) } : {}),
    photo: args.photo,
    location: args.location,
    officerNumber: args.officerNumber,
    reportedAt: args.now ?? Date.now(),
  };
}

/** Missing-list reports made on this device, newest first. */
export async function missingListReports(): Promise<RestrictionReport[]> {
  return (await getKvsByPrefix<RestrictionReport>(RESTRICTION_REPORT_PREFIX)).filter((r) => r.kind === 'missing_list').sort((a, b) => b.reportedAt - a.reportedAt);
}

/** Saved on the device and queued for the backend together. */
export async function saveRestrictionReport(r: RestrictionReport): Promise<void> {
  await putKvsAndQueue([[RESTRICTION_REPORT_PREFIX + r.id, r]], { kind: 'restrictionReport', id: r.id });
}

export const getRestrictionReport = (id: string) => getKv<RestrictionReport>(RESTRICTION_REPORT_PREFIX + id);

export async function reportsForList(listId: string): Promise<RestrictionReport[]> {
  return (await getKvsByPrefix<RestrictionReport>(RESTRICTION_REPORT_PREFIX)).filter((r) => r.listId === listId).sort((a, b) => b.reportedAt - a.reportedAt);
}

async function base64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** What the backend receives (PUT /api/restriction-reports/:id). */
export async function reportJson(r: RestrictionReport): Promise<Record<string, unknown>> {
  const { photo, location, ...rest } = r;
  if (r.kind === 'missing_list') {
    // Names no list: the server stores no list id, listed side or list name.
    const { listId: _id, listName: _name, listedSide: _listed, displayId: _display, roadSegmentId: _segment, ...named } = rest;
    return {
      ...named,
      location: location ? { lat: location.latitude, lng: location.longitude, accuracyM: location.accuracy } : null,
      photo: { sha256: photo.sha256, capturedAt: photo.capturedAt, jpegBase64: await base64(photo.image) },
    };
  }
  return {
    ...rest,
    location: location ? { lat: location.latitude, lng: location.longitude, accuracyM: location.accuracy } : null,
    photo: { sha256: photo.sha256, capturedAt: photo.capturedAt, jpegBase64: await base64(photo.image) },
  };
}
