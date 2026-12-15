/**
 * Heights from terrarium elevation tiles (AWS Terrain Tiles): PNG tiles in Web Mercator where each
 * pixel's height is R × 256 + G + B / 256 − 32768 metres. Used only by build-route-graph.ts.
 */
import { inflateSync } from 'node:zlib';

export const TERRARIUM_ZOOM = 15;
const SIZE = 256;

/** Fractional tile coordinates of a point at the terrarium zoom. */
export function tileOf(lat: number, lng: number, zoom = TERRARIUM_ZOOM) {
  const n = 2 ** zoom;
  const r = lat * Math.PI / 180;
  return { x: (lng + 180) / 360 * n, y: (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n };
}

/** Decode an 8-bit, non-interlaced RGB or RGBA PNG (what terrarium tiles are). */
export function decodePng(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x89504e47) throw new Error('Not a PNG');
  let width = 0, height = 0, channels = 0;
  const idat: Uint8Array[] = [];
  for (let at = 8; at < bytes.length;) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const data = bytes.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      width = view.getUint32(at + 8); height = view.getUint32(at + 12);
      const depth = data[8], colour = data[9], interlace = data[12];
      if (depth !== 8 || interlace !== 0 || (colour !== 2 && colour !== 6)) throw new Error('Unsupported PNG');
      channels = colour === 2 ? 3 : 4;
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? out[y * stride + i - channels]! : 0;
      const b = y ? out[(y - 1) * stride + i]! : 0;
      const c = y && i >= channels ? out[(y - 1) * stride + i - channels]! : 0;
      let v = line[i]!;
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[y * stride + i] = v & 255;
    }
  }
  return { width, height, rgb: (x: number, y: number): [number, number, number] => { const k = (y * width + x) * channels; return [out[k]!, out[k + 1]!, out[k + 2]!]; } };
}

type Tile = { width: number; height: number; rgb: (x: number, y: number) => [number, number, number] };

/** Height at a point, bilinear between the four nearest pixel centres; null where a tile is missing. */
export function terrariumHeight(lat: number, lng: number, tileAt: (x: number, y: number) => Tile | null): number | null {
  const t = tileOf(lat, lng);
  const px = t.x * SIZE - 0.5, py = t.y * SIZE - 0.5;
  const x0 = Math.floor(px), y0 = Math.floor(py);
  const fx = px - x0, fy = py - y0;
  const sample = (gx: number, gy: number) => {
    const tile = tileAt(Math.floor(gx / SIZE), Math.floor(gy / SIZE));
    if (!tile) return null;
    const [r, g, b] = tile.rgb(((gx % SIZE) + SIZE) % SIZE, ((gy % SIZE) + SIZE) % SIZE);
    return r * 256 + g + b / 256 - 32768;
  };
  const h = [sample(x0, y0), sample(x0 + 1, y0), sample(x0, y0 + 1), sample(x0 + 1, y0 + 1)];
  if (h.some(v => v === null)) return null;
  const [a, b, c, d] = h as number[];
  return (a! * (1 - fx) + b! * fx) * (1 - fy) + (c! * (1 - fx) + d! * fx) * fy;
}
