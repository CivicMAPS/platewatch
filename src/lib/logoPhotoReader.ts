/** Opens a saved evidence photo for the logo photo export: canvas and ML Kit (Android app only). */
import { dataBarHeight } from './capture';
import { canvasToBlob, cropCanvas, resizeCanvas } from './image';
import type { OpenPhoto } from './logoPhotos';
import { patrol } from './patrol';

/** Longest edge of a crop: enough for the emblem, and small enough to keep hundreds in memory. */
const MAX_EDGE = 800;

/** True when the pixels (RGBA) are the data bar's black edge, allowing for JPEG noise. */
export function barIsBlack(pixels: Uint8ClampedArray): boolean {
  for (let i = 0; i < pixels.length; i += 4) if (Math.max(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) > 48) return false;
  return true;
}

/** Every bar has three lines (plate, time, place) and one for each payment number. */
const MIN_LINES = 3, MAX_LINES = 20;

/**
 * Height of the photo above its data bar, or null when that cannot be told. Measured from the bar
 * itself: the record's payment numbers may have changed since the photo was saved, and a bar taken
 * as shorter than it is would leave the plate and time in (review PW03). `black(from, to)` says
 * whether the left edge is black between two rows. On a black road a little more is cut off.
 */
export function photoHeight(width: number, height: number, black: (from: number, to: number) => boolean): number | null {
  let photo: number | null = null;
  for (let lines = MIN_LINES; lines <= MAX_LINES; lines++) {
    const top = height - dataBarHeight(width, lines);
    if (top <= 0) return null;
    if (!black(top + 2, height - 2)) return photo;
    photo = top;
  }
  return null;
}

export const openEvidencePhoto: OpenPhoto = async (scan) => {
  const bitmap = await createImageBitmap(scan.image);
  const full = document.createElement('canvas');
  full.width = bitmap.width;
  full.height = bitmap.height;
  const c = full.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(bitmap, 0, 0);
  bitmap.close();
  // The bar holds the plate, place and time: off before anything is read. Not found: skip the photo.
  const height = photoHeight(full.width, full.height, (from, to) => barIsBlack(c.getImageData(1, from, 2, to - from).data));
  if (height === null) return null;
  const photo = cropCanvas(full, { x: 0, y: 0, width: full.width, height });
  const read = await patrol.readText({ image: photo.toDataURL('image/jpeg', 0.92) });
  const sx = read.width ? photo.width / read.width : 1, sy = read.height ? photo.height / read.height : 1;
  return {
    lines: read.lines.map((l) => ({ text: l.text, x: l.x * sx, y: l.y * sy, width: l.width * sx, height: l.height * sy })),
    width: photo.width,
    height: photo.height,
    crop: async (area, cover) => {
      const p = photo.getContext('2d')!;
      p.fillStyle = '#808080';
      for (const r of cover) p.fillRect(r.x, r.y, r.width, r.height);
      return canvasToBlob(resizeCanvas(cropCanvas(photo, area), MAX_EDGE), 'image/jpeg', 0.92);
    },
  };
};
