/**
 * Changes to an issued infringement's evidence after the issue (owner, 15/12/2026).
 *
 * The legally required details (street segment, between streets, offence, vehicle, times) are locked
 * in the signed record; correcting them is a reissue (void + new number, linked). What the officer
 * may still change is the evidence around it:
 *  - add a photo, or remove one as long as at least MIN_EVIDENCE_IMAGES remain;
 *  - add a note.
 *
 * A removed photo is never deleted: it stays on the backend, marked removed with who, when and why,
 * and is left out of the evidence package photos and anything the customer sees. Notes (at issue and
 * later) are for the council's prosecutions and review teams only: never on the notice, never in
 * customer correspondence.
 *
 * Each change is one signed amendment, chained per infringement: the first signs over the issue
 * statement's hash, each later one over the amendment before it. Pure: no storage, no network.
 */
import { MIN_EVIDENCE_IMAGES } from './issuance';
import type { EvidencePhoto, EvidencePhotoRole, IssuedRecord } from './types';

export const NOTE_MAX = 2000;
export const REASON_MAX = 500;

export type AmendmentChange =
  | { kind: 'photo_added'; photo: EvidencePhoto }
  | { kind: 'photo_removed'; photoId: string; reason: string }
  | { kind: 'note'; text: string };

export type Amendment = AmendmentChange & {
  /** UUID; the backend accepts each once. */
  id: string;
  number: string;
  officerNumber: string;
  /** ISO 8601 with offset. */
  at: string;
};

/** One photo in the package, whichever way it arrived. */
export interface PackagePhoto {
  /** Stable within the infringement: `scan:<scanId>:<role>` for scan evidence, else the photo's id. */
  id: string;
  role: string;
  sha256: string;
  capturedAt?: string;
  origin: 'scan' | 'issue' | 'added';
  /** For photos the wizard or an amendment added: the stored photo. */
  photo?: EvidencePhoto;
  /** For scan evidence: the scan that holds the image. */
  scanId?: string;
  removed?: { at: string; by: string; reason: string };
  addedAt?: string;
}

interface ScanEvidence {
  scanId?: string;
  role?: string;
  sha256?: string;
  capturedAt?: string;
}

export const scanPhotoId = (scanId: string, role: string) => `scan:${scanId}:${role}`;

/** Photos signed with the record: scan evidence, then those taken in the wizard (not the affixed notice). */
export function issuedPhotos(record: Pick<IssuedRecord, 'handoff' | 'photos'>): PackagePhoto[] {
  const evidence = Array.isArray((record.handoff as { evidence?: unknown }).evidence) ? (record.handoff as { evidence: ScanEvidence[] }).evidence : [];
  return [
    ...evidence.filter((e) => e.scanId).map((e): PackagePhoto => ({
      id: scanPhotoId(e.scanId!, e.role ?? 'scan'), role: e.role ?? 'scan', sha256: e.sha256 ?? '', capturedAt: e.capturedAt, origin: 'scan', scanId: e.scanId,
    })),
    ...(record.photos ?? []).filter((p) => p.role !== 'notice_affixed').map((p): PackagePhoto => ({
      id: p.id, role: p.role, sha256: p.sha256, capturedAt: p.capturedAt, origin: 'issue', photo: p,
    })),
  ];
}

export interface PackageState {
  /** Every photo ever on the infringement, in order; removed ones are marked. */
  photos: PackagePhoto[];
  /** Notes added after the issue, oldest first (the issue's own note is on the record). */
  notes: { id: string; at: string; by: string; text: string }[];
}

/** The package as it stands after these amendments (applied in the order given). */
export function applyAmendments(record: Pick<IssuedRecord, 'handoff' | 'photos'>, amendments: readonly Amendment[]): PackageState {
  const photos = issuedPhotos(record);
  const notes: PackageState['notes'] = [];
  for (const a of amendments) {
    if (a.kind === 'photo_added') {
      if (!photos.some((p) => p.id === a.photo.id)) photos.push({ id: a.photo.id, role: a.photo.role, sha256: a.photo.sha256, capturedAt: a.photo.capturedAt, origin: 'added', photo: a.photo, addedAt: a.at });
    } else if (a.kind === 'photo_removed') {
      const p = photos.find((x) => x.id === a.photoId);
      if (p && !p.removed) p.removed = { at: a.at, by: a.officerNumber, reason: a.reason };
    } else {
      notes.push({ id: a.id, at: a.at, by: a.officerNumber, text: a.text });
    }
  }
  return { photos, notes };
}

export const keptPhotos = (state: PackageState) => state.photos.filter((p) => !p.removed);

/**
 * The evidence a reissue starts from (Codex review, PR 79): the original's scan evidence and wizard
 * photos as amended. Photos removed after the issue stay out, photos added since come in. Pass only
 * the amendments that were not refused. The affixed-notice photo belongs to the original's service
 * and is not carried.
 */
export function reissueEvidence(record: Pick<IssuedRecord, 'handoff' | 'photos'>, amendments: readonly Amendment[]): { evidence: ScanEvidence[]; photos: EvidencePhoto[] } {
  const state = applyAmendments(record, amendments);
  const removed = new Set(state.photos.filter((p) => p.removed).map((p) => p.id));
  const evidence = Array.isArray((record.handoff as { evidence?: unknown }).evidence) ? (record.handoff as { evidence: ScanEvidence[] }).evidence : [];
  return {
    evidence: evidence.filter((e) => !e.scanId || !removed.has(scanPhotoId(e.scanId, e.role ?? 'scan'))),
    photos: keptPhotos(state).filter((p) => p.origin !== 'scan' && p.photo).map((p) => p.photo!),
  };
}

/** Roles an officer may give a photo added after the issue. */
export const AMEND_ROLES: readonly EvidencePhotoRole[] = ['vehicle', 'plate', 'signage', 'context', 'tyre_valve', 'other'];

/**
 * Why this change cannot be made (null when it can). Only an issued infringement, not voided or
 * replaced, takes changes; a removal must leave at least MIN_EVIDENCE_IMAGES photos.
 */
export function amendmentProblem(status: string, state: PackageState, change: AmendmentChange): string | null {
  if (status !== 'issued' && status !== 'void_requested' && status !== 'paid') return status === 'voided' ? 'This infringement was voided; change the one that replaced it.' : 'Only an issued infringement can be changed.';
  if (change.kind === 'note') {
    const t = change.text.trim();
    if (!t) return 'Write the note first.';
    if (t.length > NOTE_MAX) return `Keep the note under ${NOTE_MAX} characters.`;
    return null;
  }
  if (change.kind === 'photo_added') {
    if (state.photos.some((p) => p.id === change.photo.id)) return 'That photo is already on this infringement.';
    if (!AMEND_ROLES.includes(change.photo.role)) return 'Choose what the photo shows.';
    return null;
  }
  const p = state.photos.find((x) => x.id === change.photoId);
  if (!p) return 'That photo is not on this infringement.';
  if (p.removed) return 'That photo was already removed.';
  if (!change.reason.trim()) return 'Give the reason for removing it.';
  if (change.reason.trim().length > REASON_MAX) return `Keep the reason under ${REASON_MAX} characters.`;
  if (keptPhotos(state).length - 1 < MIN_EVIDENCE_IMAGES) return `At least ${MIN_EVIDENCE_IMAGES} photos must stay.`;
  return null;
}

/** Normalise a change before it is signed: trimmed text, nothing else carried. */
export function cleanChange(change: AmendmentChange): AmendmentChange {
  if (change.kind === 'note') return { kind: 'note', text: change.text.trim() };
  if (change.kind === 'photo_removed') return { kind: 'photo_removed', photoId: change.photoId, reason: change.reason.trim() };
  return { kind: 'photo_added', photo: { ...change.photo } };
}
