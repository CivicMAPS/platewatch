/**
 * A photo of a parking sign to what it says (reported signs, NOTIFICATIONS-AND-CONSOLE-BRIEF C): finds
 * the panels, has each line read at two sizes and keeps only what both readings make plain. The text
 * reader is passed in, so the browser and the tests share everything else.
 */
import { findPanels, type Raster } from './signPhoto';
import { readPanelText, readingOf, type ReadLine, type SignReading } from './signText';

/** Reads one picture of lettering (a PGM file). `block`: maybe two rows, as in a filled heading. */
export type Recognise = (pgm: Uint8Array<ArrayBuffer>, block: boolean) => Promise<{ text: string; confidence: number }>;

/** The photo is reduced to this on its long side: the size the reader was tuned at. */
export const SIGN_PHOTO_SIZE = 2000;
const AGAIN = 0.72;

/** A black and white picture as a PGM file, which the text reader takes as it is. */
export function pgmOf(im: Raster, scale = 1): Uint8Array<ArrayBuffer> {
  const w = Math.max(1, Math.round(im.width * scale)), h = Math.max(1, Math.round(im.height * scale));
  const head = new TextEncoder().encode(`P5 ${w} ${h} 255\n`);
  const out = new Uint8Array(head.length + w * h);
  out.set(head);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (const a of [0.25, 0.75]) for (const b of [0.25, 0.75]) {
        sum += im.data[(Math.min(im.height - 1, Math.floor((y + a) / scale)) * im.width + Math.min(im.width - 1, Math.floor((x + b) / scale))) * 4]!;
      }
      out[head.length + y * w + x] = sum / 4;
    }
  }
  return out;
}

/** What the sign says, a reading for each panel that says anything. Empty: nothing could be read. */
export async function readSign(img: Raster, recognise: Recognise): Promise<SignReading[]> {
  const out: SignReading[] = [];
  for (const p of findPanels(img)) {
    const lines: ReadLine[] = [];
    for (const l of p.lines) {
      if (l.marks < 2 && !l.heading) continue;
      const a = await recognise(pgmOf(l.image), l.heading), b = await recognise(pgmOf(l.image, AGAIN), l.heading);
      lines.push({ text: a.text.trim(), again: b.text.trim(), confidence: a.confidence, fraction: l.fraction, heading: l.heading });
    }
    const r = readingOf(p, readPanelText(lines));
    if (r) out.push(r);
  }
  return out;
}
