/**
 * Plate reading with Google ML Kit on the Android app.
 *
 * Tesseract (ocr.ts) is a document engine: it needs a clean, tightly cropped line of text and
 * fails on a plate surrounded by bumper, frame, slogan and dealer text. ML Kit is built for
 * text in photos: it finds each line and its box, and this module picks the plate from them.
 * Tesseract stays as the fallback for the browser build, which has no ML Kit.
 */
import { logDiag } from './diagnostics';
import { extractPlateCandidates } from './plate';
import { makeNearPlate, readMakeNear, stateNearPlate, type MakeRead } from './vehicleRead';
import { hasPatrol, patrol } from './patrol';
import type { PlateOcrResult } from './ocr';

export interface TextLine {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Plate characters are 2–8 letters/digits; Australian plates are mostly 5–7 and mix both. */
function plausibility(c: string): number {
  return (/\d/.test(c) ? 5 : 0) + (/[A-Z]/.test(c) ? 3 : 0) - Math.abs(c.length - 6) * 2;
}

/**
 * Rank recognised lines and pick the plate. The plate is usually the largest text in the
 * capture and near the centre of the guide; slogans and dealer names are small and off-centre.
 */
export function plateFromLines(lines: readonly TextLine[], image: { width: number; height: number }): PlateOcrResult {
  const cx = image.width / 2;
  const cy = image.height / 2;
  const maxDist = Math.hypot(cx, cy) || 1;
  const scores = new Map<string, number>();
  /** The line each candidate's best score came from (where the plate is, for the state read). */
  const lineOf = new Map<string, TextLine>();
  for (const l of lines) {
    const dist = Math.hypot(l.x + l.width / 2 - cx, l.y + l.height / 2 - cy) / maxDist;
    const whole = l.text.toUpperCase().replace(/[\s-]/g, '');
    const lineScore = (l.height / Math.max(1, image.height)) * 100 + (1 - dist) * 20 + (/^[A-Z0-9]{2,8}$/.test(whole) ? 15 : 0);
    extractPlateCandidates(l.text).forEach((c, i) => {
      const s = lineScore + plausibility(c) - i * 3;
      if (s > (scores.get(c) ?? Number.NEGATIVE_INFINITY)) {
        scores.set(c, s);
        lineOf.set(c, l);
      }
    });
  }
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const plateLine = ranked[0] ? lineOf.get(ranked[0]) : undefined;
  // Only badges on the same vehicle as the plate: a photo can hold several vehicles.
  const make = plateLine ? makeNearPlate(lines, plateLine, ranked[0]) : '';
  const registrationState = plateLine ? stateNearPlate(lines, plateLine) : '';
  return {
    plate: ranked[0] ?? '',
    ...(make ? { make } : {}),
    ...(registrationState ? { registrationState } : {}),
    ...(plateLine ? { box: { x: plateLine.x, y: plateLine.y, width: plateLine.width, height: plateLine.height } } : {}),
    candidates: ranked.slice(0, 5),
    confidence: 0,
    rawText: lines.map((l) => l.text.trim()).filter(Boolean).join(' | '),
    durationMs: 0,
    engine: 'mlkit',
  };
}

export const hasNativeOcr = hasPatrol;

/**
 * Field test item 7: the make from badge words anywhere on a saved frame (not only the OCR guide),
 * tied to this vehicle by makeNearPlate. `plateBox` is in the frame's pixels; `image` is the size
 * ML Kit decoded, which the lines are in.
 */
export function makeFromFrameLines(
  lines: readonly TextLine[],
  image: { width: number; height: number },
  frame: { width: number; height: number },
  plateBox: { x: number; y: number; width: number; height: number },
  plate: string,
): MakeRead {
  const sx = frame.width ? image.width / frame.width : 1, sy = frame.height ? image.height / frame.height : 1;
  return readMakeNear(lines, { x: plateBox.x * sx, y: plateBox.y * sy, width: plateBox.width * sx, height: plateBox.height * sy }, plate);
}

/** Read the make from a whole saved frame with ML Kit. Throws when ML Kit is unavailable or fails. */
export async function readMakeNative(frame: HTMLCanvasElement, plateBox: { x: number; y: number; width: number; height: number }, plate: string): Promise<MakeRead> {
  const { lines, width, height } = await patrol.readText({ image: frame.toDataURL('image/jpeg', 0.92) });
  return makeFromFrameLines(lines, { width, height }, frame, plateBox, plate);
}

/** Read a plate from a capture with ML Kit. Throws when ML Kit is unavailable or fails. */
export async function recognisePlateNative(capture: HTMLCanvasElement): Promise<PlateOcrResult> {
  const t0 = performance.now();
  const { lines, width, height } = await patrol.readText({ image: capture.toDataURL('image/jpeg', 0.92) });
  const r = plateFromLines(lines, { width, height });
  // Lines are in the pixels ML Kit decoded; give the plate box in the capture's own pixels.
  const sx = width ? capture.width / width : 1, sy = height ? capture.height / height : 1;
  const box = r.box && { x: r.box.x * sx, y: r.box.y * sy, width: r.box.width * sx, height: r.box.height * sy };
  return { ...r, ...(box ? { box } : {}), durationMs: Math.round(performance.now() - t0) };
}

/**
 * readMakeNative for a patrol frame: '' when there is none or it fails, with why in the diagnostics log.
 * No time limit here: the caller sets it (PhotoQueue in the background, `within` when a capture is
 * opened), so a stalled reader is seen by the queue and not taken for a finished read (review of #155).
 */
export async function readFrameMake(frame: HTMLCanvasElement, plateBox: { x: number; y: number; width: number; height: number; plate: string }): Promise<string> {
  try {
    const { make, ...how } = await readMakeNative(frame, plateBox, plateBox.plate);
    void logDiag('badge_frame', { plate: plateBox.plate, make, ...how });
    return make;
  } catch (e) {
    void logDiag('badge_frame', { plate: plateBox.plate, make: '', why: 'failed', error: (e as Error).message });
    return '';
  }
}
