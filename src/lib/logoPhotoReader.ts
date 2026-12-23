/** Opens a saved evidence photo for the logo photo export: canvas and ML Kit (Android app only). */
import { dataBarHeight } from './capture';
import { canvasToBlob, cropCanvas, resizeCanvas } from './image';
import type { OpenPhoto } from './logoPhotos';
import { patrol } from './patrol';
import { paymentLines } from './payment';

/** Longest edge of a crop: enough for the emblem, and small enough to keep hundreds in memory. */
const MAX_EDGE = 800;

/** True when the pixels (RGBA) are the data bar's black edge, allowing for JPEG noise. */
export function barIsBlack(pixels: Uint8ClampedArray): boolean {
  for (let i = 0; i < pixels.length; i += 4) if (Math.max(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) > 48) return false;
  return true;
}

export const openEvidencePhoto: OpenPhoto = async (scan) => {
  const bitmap = await createImageBitmap(scan.image);
  const full = document.createElement('canvas');
  full.width = bitmap.width;
  full.height = bitmap.height;
  const c = full.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(bitmap, 0, 0);
  bitmap.close();
  // The bar holds the plate, place and time: off before anything is read. Not where it should be: skip the photo.
  const bar = dataBarHeight(full.width, 3 + paymentLines(scan.meta?.payment).length);
  const height = full.height - bar;
  if (height <= 0 || !barIsBlack(c.getImageData(1, height + 2, 2, bar - 4).data)) return null;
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
