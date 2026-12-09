/**
 * Photos taken or uploaded in the issue wizard (owner 09/12/2026: "there must be a point in the
 * issuance workflow for image capture or upload"). The bytes are kept on the device, unchanged, under
 * kv `infPhoto:<id>`; the hash is taken from those bytes before anything else touches them and goes
 * into the signed record, so the backend can check the upload against what the officer signed.
 */
import { getKv, putKv, deleteKv } from './db';
import { geo } from './geo';
import { sha256Hex } from './hash';
import { toLocalIso } from './time';
import type { EvidencePhoto, EvidencePhotoRole } from './types';

export const PHOTO_ROLE_LABEL: Record<EvidencePhotoRole, string> = {
  vehicle: 'Vehicle',
  plate: 'Number plate',
  signage: 'Signage',
  tyre_valve: 'Tyre valve',
  context: 'Position in the space',
  notice_affixed: 'Notice on the windscreen',
  other: 'Other',
};

/** Roles the officer picks in the evidence step (the affixed notice is taken at service). */
export const EVIDENCE_ROLES: readonly EvidencePhotoRole[] = ['vehicle', 'plate', 'signage', 'context', 'tyre_valve', 'other'];

/** Largest photo kept: a full-resolution phone photo is well under this. */
export const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

const key = (id: string) => `infPhoto:${id}`;

interface StoredPhoto {
  id: string;
  blob: Blob;
}

async function dimensions(blob: Blob): Promise<{ width: number; height: number } | undefined> {
  if (typeof createImageBitmap !== 'function') return undefined;
  try {
    const bmp = await createImageBitmap(blob);
    const out = { width: bmp.width, height: bmp.height };
    bmp.close();
    return out;
  } catch {
    return undefined;
  }
}

/** A camera file's own time is taken as the shutter only if it falls this long before it was handed over. */
export const SHUTTER_WINDOW_MS = 10 * 60_000;

/**
 * Keep a photo and describe it. The photo reaches PlateWatch only after the officer accepts it in the
 * camera, so the time it arrives is not the shutter (Codex review, PR 27). A camera file's own time
 * is used as the shutter when it falls within the last few minutes, and the GPS fix is chosen for
 * that moment; otherwise the photo records only when it was added and its time is marked so. An
 * upload carries the file's own modified time and no place, since neither can be verified.
 */
export async function addEvidencePhoto(file: Blob & { lastModified?: number }, role: EvidencePhotoRole, source: 'camera' | 'upload', now = Date.now()): Promise<EvidencePhoto> {
  if (!file.type.startsWith('image/')) throw new Error('Choose a photo (an image file).');
  if (file.size > MAX_PHOTO_BYTES) throw new Error('That photo is too large (over 20 MB).');
  if (!file.size) throw new Error('That photo is empty.');
  const sha256 = await sha256Hex(file);
  const id = crypto.randomUUID();
  const lm = file.lastModified;
  const shutter = source === 'camera' && typeof lm === 'number' && Number.isFinite(lm) && lm <= now + 5_000 && now - lm <= SHUTTER_WINDOW_MS ? Math.min(lm, now) : undefined;
  const at = shutter ?? now;
  const fix = source === 'camera' ? await geo.fixForCapture(at).catch(() => null) : null;
  const dims = await dimensions(file);
  await putKv(key(id), { id, blob: file } satisfies StoredPhoto);
  return {
    id,
    role,
    capturedAt: toLocalIso(at),
    timeSource: shutter !== undefined ? 'shutter' : 'added',
    addedAt: toLocalIso(now),
    sha256,
    source,
    ...(source === 'upload' && file.lastModified ? { fileTime: toLocalIso(file.lastModified) } : {}),
    ...(fix ? { location: { lat: fix.latitude, lng: fix.longitude, accuracyM: Math.round(fix.accuracy), fixAgeMs: Math.max(0, at - fix.timestamp) } } : {}),
    mime: file.type,
    bytes: file.size,
    ...(dims ?? {}),
  };
}

export async function evidencePhotoBlob(id: string): Promise<Blob | undefined> {
  return (await getKv<StoredPhoto>(key(id)))?.blob;
}

/** Drop photos that never made it onto an issued record (removed, or the wizard was cancelled). */
export async function discardEvidencePhotos(ids: readonly string[]): Promise<void> {
  for (const id of ids) await deleteKv(key(id));
}
