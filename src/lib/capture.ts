/** Capture pipeline: shutter metadata → evidence JPEG (data bar + EXIF) → thumbnail → SHA-256. */
import { isNoList } from './noList';
import { paymentLines } from './payment';
import { embedExif, readExifSummary } from './exif';
import { geo } from './geo';
import { sha256Hex } from './hash';
import { currentOfficer } from './safety';
import { canvasToJpegDataUrl, makeThumbnail, resizeCanvas } from './image';
import { deviceTimeZone, toLocalIso } from './time';
import type { CaptureMeta, PlateList } from './types';

export interface PendingCapture {
  /** Full frame as captured. */
  frame: HTMLCanvasElement | null;
  /** Plate region used for OCR. */
  crop: HTMLCanvasElement | null;
  meta: CaptureMeta;
  /** Where the plate is in `frame` (the guide on the default camera), for the paint colour read. */
  plateBox?: { x: number; y: number; width: number; height: number };
}

export interface Evidence {
  image: Blob;
  thumb: Blob;
  sha256: string;
}

/**
 * Stamp device time at the shutter, then attach the best location fix.
 * The clock is read *before* awaiting location so a slow fix never shifts
 * the recorded capture time.
 */
export async function captureMeta(capturedAt = Date.now()): Promise<CaptureMeta> {
  // The officer at the shutter, before anything is awaited (a handover cannot slip in between).
  const officer = currentOfficer();
  const location = await geo.fixForCapture(capturedAt);
  return {
    ...(officer ? { officerNumber: officer } : {}),
    capturedAt,
    capturedAtLocal: toLocalIso(capturedAt),
    timeZone: deviceTimeZone(),
    location,
    locationAgeMs: location ? capturedAt - location.timestamp : null,
    userAgent: navigator.userAgent,
  };
}

/** Camera file inputs expose shutter time only when the photo includes a capture timestamp. */
export async function cameraFileMeta(file: File, selectedAt = Date.now()): Promise<CaptureMeta> {
  let shutter: number | undefined;
  if (/jpe?g/i.test(file.type) || /\.jpe?g$/i.test(file.name)) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (let from = 0; from < bytes.length; from += 0x8000) binary += String.fromCharCode(...bytes.subarray(from, from + 0x8000));
      const { dateTimeOriginal, offset } = readExifSummary(binary);
      const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(dateTimeOriginal ?? '');
      if (match) {
        const parsed = Date.parse(`${match[1]}-${match[2]}-${match[3]}T${match[4]}${offset ?? ''}`);
        if (Number.isFinite(parsed) && parsed <= selectedAt) shutter = parsed;
      }
    } catch {
      // File selection time is recorded explicitly when capture metadata is unavailable.
    }
  }
  return { ...await captureMeta(shutter ?? selectedAt), timeSource: shutter === undefined ? 'file_selection' : 'photo_exif' };
}

const dataBarFont = (width: number) => Math.max(16, Math.round(width / 70));

/** Height of the data bar under an evidence photo of this width, for its number of text lines. */
export function dataBarHeight(width: number, lines: number): number {
  const fontPx = dataBarFont(width);
  return lines * Math.round(fontPx * 1.35) + Math.round(fontPx * 0.6) * 2;
}

function drawDataBar(src: HTMLCanvasElement, lines: string[]): HTMLCanvasElement {
  const fontPx = dataBarFont(src.width);
  const pad = Math.round(fontPx * 0.6);
  const barH = dataBarHeight(src.width, lines.length);
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height + barH;
  const c = out.getContext('2d')!;
  c.drawImage(src, 0, 0);
  c.fillStyle = '#000';
  c.fillRect(0, src.height, out.width, barH);
  c.fillStyle = '#fff';
  c.font = `600 ${fontPx}px ui-monospace, "DejaVu Sans Mono", monospace`;
  c.textBaseline = 'top';
  lines.forEach((line, i) => c.fillText(line, pad, src.height + pad + i * Math.round(fontPx * 1.35)));
  return out;
}

export async function buildEvidence(p: PendingCapture, plate: string, list: PlateList, appVersion: string): Promise<Evidence> {
  if (!p.frame) {
    const empty = new Blob();
    return { image: empty, thumb: empty, sha256: await sha256Hex(empty) };
  }
  // A no-list scan runs on a built-in hot list: the photo must not say the vehicle is on one.
  const listKind = isNoList(list.id) ? 'check only' : list.type;
  const base = resizeCanvas(p.frame, 2560);
  const loc = p.meta.location;
  const lines = [
    `${plate}  |  ${list.name} (${listKind})`,
    `${p.meta.capturedAtLocal}  ${p.meta.timeZone}`,
    loc
      ? `${loc.latitude.toFixed(6)}, ${loc.longitude.toFixed(6)}  ±${Math.round(loc.accuracy)} m`
      : 'LOCATION UNAVAILABLE',
  ];
  lines.push(...paymentLines(p.meta.payment));
  const stamped = drawDataBar(base, lines);
  const image = embedExif(canvasToJpegDataUrl(stamped, 0.88), p.meta, {
    plate,
    listName: list.name,
    listType: listKind,
    appVersion,
  });
  const [thumb, sha256] = await Promise.all([makeThumbnail(base), sha256Hex(image)]);
  return { image, thumb, sha256 };
}

export function evidenceFileName(plate: string, capturedAt: number): string {
  const iso = new Date(capturedAt).toISOString().replace(/[:.]/g, '-');
  return `${iso}_${plate}.jpg`;
}
