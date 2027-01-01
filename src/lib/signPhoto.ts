/**
 * Finds the panels of a parking sign in a photo and turns each into clean black-on-white lines for the
 * text reader (reported signs, NOTIFICATIONS-AND-CONSOLE-BRIEF C). Read whole, a street photo gives
 * the reader almost nothing: trees, buildings, tilt and coloured lettering. Each panel has an arrow,
 * so arrows are found first, and the lettering around an arrow is its panel.
 *
 * Pure: pixels in, pixels out. What is found is only ever a suggestion for a person to check.
 */
export interface Raster { width: number; height: number; data: Uint8ClampedArray }
export type Ink = 'red' | 'green' | 'blue' | 'dark';
export type ArrowTo = 'left' | 'right' | 'both';
/** One line of lettering, black on white, straightened and scaled for the reader. */
export interface SignLine { image: Raster; ink: Ink; /** Letter height against the panel's tallest line. */ size: number; /** White words in a filled block, maybe two rows. */ heading: boolean; /** How many separate marks it holds. */ marks: number; /** Starts with a small digit before a full letter: the ½ of ½P. */ fraction: boolean }
export interface SignPanel {
  arrow: ArrowTo; ink: Ink; lines: SignLine[];
  /** The struck-through S or P, when its letter is clear. 'unclear': a struck ring whose letter is not. */
  symbol?: 'no_stopping' | 'no_parking' | 'unclear'; wheelchair?: boolean;
  /** Where the panel is in the photo. */
  box: { x: number; y: number; w: number; h: number };
}

interface Blob { id: number; x0: number; y0: number; x1: number; y1: number; area: number; ink: Ink; px: Int32Array }
interface Arrow { blob: Blob; angle: number; length: number; to: ArrowTo; cx: number; cy: number }

const LETTER = 44;
const PAD = 14;

/** Integral image of a byte plane. */
function integral(p: Uint8Array, w: number, h: number): Float64Array {
  const t = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) { row += p[y * w + x]!; t[(y + 1) * (w + 1) + x + 1] = t[y * (w + 1) + x + 1]! + row; }
  }
  return t;
}

/** Joined ink pixels with a bright, nearly colourless edge around them: lettering on a white sign. */
function blobsOf(img: Raster): { blobs: Blob[]; reds: Blob[]; ink: Uint8Array } {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const low = new Uint8Array(n);
  const strong = new Uint8Array(n);
  const red = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = data[j]!, g = data[j + 1]!, b = data[j + 2]!;
    low[i] = Math.min(r, g, b);
    // Solid red, green or blue: a filled heading is darker than its surroundings only at its edge.
    const mx = Math.max(r, g, b);
    red[i] = mx > 50 && r === mx && r > 1.7 * g && r > 1.15 * b ? 1 : 0;
    strong[i] = red[i] || mx > 50 && ((g === mx && g > 1.4 * r && g > 1.05 * b) || (b === mx && b > 1.8 * r && b > 1.35 * g)) ? 1 : 0;
  }
  const sum = integral(low, w, h);
  const rad = Math.max(12, Math.round(Math.max(w, h) / 36));
  const ink = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const ya = Math.max(0, y - rad), yb = Math.min(h, y + rad + 1);
    for (let x = 0; x < w; x++) {
      const xa = Math.max(0, x - rad), xb = Math.min(w, x + rad + 1);
      const mean = (sum[yb * (w + 1) + xb]! - sum[ya * (w + 1) + xb]! - sum[yb * (w + 1) + xa]! + sum[ya * (w + 1) + xa]!) / ((yb - ya) * (xb - xa));
      const i = y * w + x;
      if (strong[i] || low[i]! < mean * 0.82) ink[i] = 1;
    }
  }
  // A heading may touch the dark line beside it, a screw or the sign's edge: on its own it is the solid red.
  return { blobs: joined(ink, 14), reds: joined(red, 1500), ink };

  function joined(mask: Uint8Array, least: number): Blob[] {
    const seen = new Int32Array(n);
    const stack = new Int32Array(n);
    const out: Blob[] = [];
    let id = 0;
    for (let s = 0; s < n; s++) {
      if (!mask[s] || seen[s]) continue;
      id++;
      let top = 0, count = 0;
      stack[top++] = s; seen[s] = id;
      let x0 = w, y0 = h, x1 = 0, y1 = 0;
      const px: number[] = [];
      while (top) {
        const i = stack[--top]!;
        const x = i % w, y = (i - x) / w;
        count++;
        if (count <= 400_000) px.push(i);
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const a = x + dx, b = y + dy;
          if (a < 0 || b < 0 || a >= w || b >= h) continue;
          const k = b * w + a;
          if (mask[k] && !seen[k]) { seen[k] = id; stack[top++] = k; }
        }
      }
      if (count < least || Math.max(x1 - x0, y1 - y0) < 6 || x1 - x0 > w * 0.7 || y1 - y0 > h * 0.5) continue;
      const blob = { id, x0, y0, x1: x1 + 1, y1: y1 + 1, area: count, ink: 'dark' as Ink, px: Int32Array.from(px) };
      // Further out for big lettering, whose edge is soft in a close photo. A filled heading runs nearly to
      // the sign's edge, so further out may already be a tree: then close to it.
      const far = Math.round(Math.min(10, Math.max(3, Math.min(blob.x1 - blob.x0, blob.y1 - blob.y0) * 0.12)));
      if (edge(blob, far) || (far > 5 && edge(blob, 4))) out.push(blob);
    }
    return out;
  }

  /** The pixels just outside the ink: bright and nearly colourless on a sign. Sets the ink's colour against them. */
  function edge(b: Blob, d: number): boolean {
    let m = 0, white = 0, er = 0, eg = 0, eb = 0, ir = 0, ig = 0, ib = 0;
    for (const i of b.px) {
      const x = i % w, y = (i - x) / w;
      ir += data[i * 4]!; ig += data[i * 4 + 1]!; ib += data[i * 4 + 2]!;
      for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d]] as const) {
        const a = x + dx, c = y + dy;
        if (a < 0 || c < 0 || a >= w || c >= h) continue;
        const k = c * w + a;
        if (ink[k]) continue;
        const r = data[k * 4]!, g = data[k * 4 + 1]!, bl = data[k * 4 + 2]!;
        const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
        m++; er += r; eg += g; eb += bl;
        // Shaded or dusk signs are bluish: allow more colour towards blue than any other way.
        if (mx > 70 && mx - mn < mx * (bl === mx ? 0.42 : 0.24)) white++;
      }
    }
    if (!m || white < m * 0.6) return false;
    const c = b.px.length;
    const r = ir / c / (er / m), g = ig / c / (eg / m), bl = ib / c / (eb / m);
    b.ink = r > g + 0.16 && r > bl + 0.08 ? 'red' : bl > r + 0.2 && bl > g + 0.06 ? 'blue' : g > r + 0.05 ? 'green' : 'dark';
    return true;
  }
}

/** A level-ish bar with a head at one end (or both). */
function arrowOf(b: Blob, w: number): Arrow | null {
  const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
  if (bw < 22 || bw < bh * 1.3) return null;
  let sx = 0, sy = 0;
  for (const i of b.px) { sx += i % w; sy += Math.floor(i / w); }
  const n = b.px.length, cx = sx / n, cy = sy / n;
  let xx = 0, yy = 0, xy = 0;
  for (const i of b.px) { const x = (i % w) - cx, y = Math.floor(i / w) - cy; xx += x * x; yy += y * y; xy += x * y; }
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  if (Math.abs(angle) > 0.6) return null;
  const c = Math.cos(angle), s = Math.sin(angle);
  let lo = Infinity, hi = -Infinity;
  for (const i of b.px) { const u = ((i % w) - cx) * c + (Math.floor(i / w) - cy) * s; if (u < lo) lo = u; if (u > hi) hi = u; }
  const length = hi - lo + 1;
  const N = 12;
  const count = new Array<number>(N).fill(0), min = new Array<number>(N).fill(Infinity), max = new Array<number>(N).fill(-Infinity);
  for (const i of b.px) {
    const x = (i % w) - cx, y = Math.floor(i / w) - cy;
    const k = Math.min(N - 1, Math.floor(((x * c + y * s - lo) / length) * N)), v = -x * s + y * c;
    count[k]!++; if (v < min[k]!) min[k] = v; if (v > max[k]!) max[k] = v;
  }
  const span = max.map((v, i) => (count[i] ? v - min[i]! + 1 : 0));
  const head = (from: number, to: number) => Math.max(...span.slice(from, to));
  const left = head(0, 5), right = head(7, 12), mid = (span[5]! + span[6]!) / 2;
  const tall = Math.max(left, right);
  if (length < tall * 1.7 || length > tall * 9 || !mid || mid > tall * 0.62) return null;
  // The shaft is one solid bar of even thickness.
  const shaft = left > right ? [5, 6, 7, 8, 9, 10] : [1, 2, 3, 4, 5, 6];
  const both = Math.min(left, right) > tall * 0.72;
  const run = both ? [5, 6] : shaft;
  // A screw through the shaft makes it thicker at one place.
  const t = run.map((k) => span[k]!).sort((a, z) => a - z).slice(0, both ? 2 : 4);
  if (t[t.length - 1]! > Math.max(3, t[0]! * 1.9) + 2 || run.some((k) => count[k]! < span[k]! * (length / N) * 0.6)) return null;
  return { blob: b, angle, length, to: both ? 'both' : left > right ? 'left' : 'right', cx, cy };
}

interface Placed { b: Blob; u0: number; u1: number; v0: number; v1: number }

/** The panels found, left to right then down. None when no arrow on a white sign is found. */
export function findPanels(img: Raster): SignPanel[] {
  const w = img.width;
  const { blobs, reds, ink } = blobsOf(img);
  for (const r of reds) if (r.x1 - r.x0 > (r.y1 - r.y0) * 1.1 && filled(r) && !blobs.some((b) => b.x0 < r.x0 + 8 && b.y0 < r.y0 + 8 && b.x1 > r.x1 - 8 && b.y1 > r.y1 - 8 && b.x1 - b.x0 < (r.x1 - r.x0) * 1.15 && b.y1 - b.y0 < (r.y1 - r.y0) * 1.15)) blobs.push({ ...r, ink: 'red' });
  const arrows = blobs.map((b) => arrowOf(b, w)).filter((a): a is Arrow => !!a);
  const out: { p: SignPanel; a: Arrow }[] = [];
  for (const a of arrows) {
    const p = panelOf(a);
    if (p) out.push({ p, a });
  }
  return out.sort((x, y) => (Math.abs(x.a.cy - y.a.cy) > Math.max(x.a.length, y.a.length) ? x.a.cy - y.a.cy : x.a.cx - y.a.cx)).map((x) => x.p);

  function panelOf(a: Arrow): SignPanel | null {
    const c = Math.cos(a.angle), s = Math.sin(a.angle), L = a.length;
    const place = (b: Blob): Placed => {
      // The box's corners are enough to decide what belongs; letters are turned pixel by pixel later.
      const mx = (b.x0 + b.x1) / 2 - a.cx, my = (b.y0 + b.y1) / 2 - a.cy;
      const u = mx * c + my * s, v = -mx * s + my * c;
      const hw = (b.x1 - b.x0) / 2, hh = (b.y1 - b.y0) / 2;
      return { b, u0: u - hw, u1: u + hw, v0: v - hh, v1: v + hh };
    };
    let left = -3.4 * L, right = 3.4 * L, up = -5 * L;
    for (const o of arrows) {
      if (o === a) continue;
      const q = place(o.blob), u = (q.u0 + q.u1) / 2, v = (q.v0 + q.v1) / 2;
      // A mark in the lettering may look like a small arrow: a panel beside or above has one about as long as this.
      if (o.length < L * 0.55) continue;
      if (Math.abs(v) < L * 0.6) { if (u > 0) right = Math.min(right, u / 2); else left = Math.max(left, u / 2); }
      else if (v < 0 && Math.abs(u) < L * 2.2) up = Math.max(up, v + L * 0.12);
    }
    const board = boardOf(a);
    const near = blobs.filter((b) => b !== a.blob && !arrows.some((o) => o.blob === b) && onBoard(b, board)).map(place)
      .filter((q) => q.v1 < L * 0.35 && q.v0 > up && (q.u0 + q.u1) / 2 > left && (q.u0 + q.u1) / 2 < right && q.v1 - q.v0 < 2.2 * L);
    // Grow from the arrow through lettering close to what is already in the panel.
    const inside: Placed[] = [];
    let box = { u0: -L / 2, u1: L / 2, v0: -L * 0.15, v1: L * 0.15 };
    for (let more = true; more;) {
      more = false;
      for (let i = near.length - 1; i >= 0; i--) {
        const q = near[i]!;
        const tall = q.v1 - q.v0;
        const du = Math.max(0, q.u0 - box.u1, box.u0 - q.u1), dv = Math.max(0, box.v0 - q.v1, q.v0 - box.v1);
        // The gap above an arrow can be longer than the arrow; sideways the lettering is close together.
        if (du > Math.max(0.3 * L, tall * 0.8) || dv > 2.6 * L) continue;
        inside.push(q); near.splice(i, 1); more = true;
        box = { u0: Math.min(box.u0, q.u0), u1: Math.max(box.u1, q.u1), v0: Math.min(box.v0, q.v0), v1: Math.max(box.v1, q.v1) };
      }
    }
    // Specks, screws and the line between two panels are not lettering.
    const all = inside.filter((q) => { const h = q.v1 - q.v0, ww = q.u1 - q.u0; return (Math.max(h, ww) > L * 0.07 || (ww > h * 1.4 && ww > L * 0.035)) && h < ww * 9; });
    // A panel is roughly centred on its arrow and little wider than it. What reaches much further to one side is the panel beside it,
    // whose own arrow was not found: two panels read as one would be a wrong restriction.
    const reach = all.reduce((m, q) => { const u = (q.u0 + q.u1) / 2; return u < 0 ? { ...m, l: Math.max(m.l, -q.u0) } : { ...m, r: Math.max(m.r, q.u1) }; }, { l: L / 2, r: L / 2 });
    const half = Math.max(reach.l, reach.r) > L * 1.45 ? Math.max(Math.min(reach.l, reach.r) * 1.5, L * 0.95) : Infinity;
    const letters = all.filter((q) => Math.abs(q.u0 + q.u1) / 2 < half);
    if (!letters.length) return null;
    const panel: SignPanel = { arrow: a.to, ink: a.blob.ink, lines: [], box: { x: 0, y: 0, w: 0, h: 0 } };
    const xs = [a.blob, ...letters.map((q) => q.b)];
    const x0 = Math.min(...xs.map((b) => b.x0)), y0 = Math.min(...xs.map((b) => b.y0));
    panel.box = { x: x0, y: y0, w: Math.max(...xs.map((b) => b.x1)) - x0, h: Math.max(...xs.map((b) => b.y1)) - y0 };
    const words: Placed[] = [];
    for (const q of letters) {
      const bw = q.u1 - q.u0, bh = q.v1 - q.v0, fill = q.b.area / (bw * bh);
      const big = Math.min(bw, bh) > L * 0.42;
      if (big && q.b.ink === 'blue' && fill > 0.35) { panel.wheelchair = true; continue; }
      if (big && bw / bh > 0.72 && bw / bh < 1.75 && fill < 0.66 && q.b.ink === 'red' && ring(q.b)) { panel.symbol = struckLetter(q.b); continue; }
      // A solid block wider than it is tall is a grille or a brick, not a letter; a dash is thin.
      if (bw > bh && bh > L * 0.09 && fill > 0.78) continue;
      words.push(q);
    }
    // What is inside the struck ring is part of it, not lettering.
    panel.lines = linesOf(words, a, c, s);
    return panel.lines.length || panel.symbol || panel.wheelchair ? panel : null;
  }

  /** The white of the sign the arrow is on: what can be reached from the arrow without crossing ink or leaving the sign's shade. */
  function boardOf(a: Arrow): Uint8Array {
    const h = img.height, d = img.data, on = new Uint8Array(w * h);
    const light = (i: number) => Math.min(d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!);
    const ring: number[] = [];
    for (const i of a.blob.px) for (const k of [i - 4 * w, i + 4 * w]) if (k >= 0 && k < w * h && !ink[k]) ring.push(k);
    if (!ring.length) return on;
    const mid = ring.map(light).sort((x, y) => x - y)[ring.length >> 1]!;
    const x0 = Math.max(0, Math.floor(a.cx - 3.6 * a.length)), x1 = Math.min(w, Math.ceil(a.cx + 3.6 * a.length));
    const y0 = Math.max(0, Math.floor(a.cy - 5.2 * a.length)), y1 = Math.min(h, Math.ceil(a.cy + 1.5 * a.length));
    const stack: number[] = [];
    const add = (x: number, y: number, from: number) => {
      if (x < x0 || y < y0 || x >= x1 || y >= y1) return;
      const k = y * w + x;
      if (on[k] || ink[k]) return;
      const l = light(k), r = d[k * 4]!, g = d[k * 4 + 1]!, b = d[k * 4 + 2]!, mx = Math.max(r, g, b);
      if (l < mid * 0.5 || Math.abs(l - from) > mid * 0.16 || mx - l > mx * (b === mx ? 0.42 : 0.24)) return;
      on[k] = 1; stack.push(k);
    };
    for (const k of ring) add(k % w, Math.floor(k / w), light(k));
    while (stack.length) {
      const k = stack.pop()!, x = k % w, y = (k - x) / w, l = light(k);
      add(x + 1, y, l); add(x - 1, y, l); add(x, y + 1, l); add(x, y - 1, l);
    }
    return on;
  }

  /** Lettering has the board on every side of it. */
  function onBoard(b: Blob, board: Uint8Array): boolean {
    const g = Math.round(Math.min(12, Math.max(4, Math.min(b.x1 - b.x0, b.y1 - b.y0) * 0.14)));
    const x0 = b.x0 - g, x1 = b.x1 - 1 + g, y0 = b.y0 - g, y1 = b.y1 - 1 + g;
    if (x0 < 0 || y0 < 0 || x1 >= w || y1 >= img.height) return false;
    const side = (n: number, at: (i: number) => number) => { let c = 0, off = 0; for (let i = 0; i <= n; i++) { const k = at(i); if (board[k]) c++; else if (!ink[k]) off++; } return c < (n + 1) * 0.15 ? 0 : c / (c + off); };
    const sides = [side(x1 - x0, (i) => y0 * w + x0 + i), side(x1 - x0, (i) => y1 * w + x0 + i), side(y1 - y0, (i) => (y0 + i) * w + x0), side(y1 - y0, (i) => (y0 + i) * w + x1)].sort((x, y) => x - y);
    // A filled heading runs nearly to the sign's edge, so only its lower side is sure to have board beside it.
    if (b.ink !== 'dark' && filled(b) && side(x1 - x0, (i) => y1 * w + x0 + i) > 0.3) return true;
    // One side may be close to a screw, a neighbour or the sign's edge.
    return sides[0]! > 0.15 && sides[1]! > 0.45;
  }

  /** Ink along all four edges: a filled heading with its words left white. */
  function filled(b: Blob): boolean {
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0, N = 24;
    const top = new Uint8Array(N), low = new Uint8Array(N), left = new Uint8Array(N), right = new Uint8Array(N);
    for (const i of b.px) {
      const x = ((i % w) - b.x0) / bw, y = (Math.floor(i / w) - b.y0) / bh, cx = Math.min(N - 1, Math.floor(x * N)), cy = Math.min(N - 1, Math.floor(y * N));
      // Wide enough for a heading seen at an angle.
      if (y < 0.24) top[cx] = 1; if (y > 0.76) low[cx] = 1; if (x < 0.16) left[cy] = 1; if (x > 0.84) right[cy] = 1;
    }
    const full = (e: Uint8Array) => e.reduce((n, v) => n + v, 0) >= N * 0.8;
    return b.area > bw * bh * 0.38 && [top, low, left, right].filter(full).length >= 3; // a screw may join on at one side
  }

  /** Ink all the way round, none in the corners. */
  function ring(b: Blob): boolean {
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, rx = (b.x1 - b.x0) / 2, ry = (b.y1 - b.y0) / 2;
    const hit = new Set<number>();
    let corner = 0;
    for (const i of b.px) {
      const x = ((i % w) - cx) / rx, y = (Math.floor(i / w) - cy) / ry, d = Math.hypot(x, y);
      if (d > 0.7 && d < 1.2) hit.add(Math.floor(((Math.atan2(y, x) + Math.PI) / (2 * Math.PI)) * 24) % 24);
      if (d > 1.12) corner++;
    }
    return hit.size >= 22 && corner < b.px.length * 0.05;
  }

  /** S or P behind the stroke, from where the dark (not red) ink is. */
  function struckLetter(b: Blob): SignPanel['symbol'] {
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, rx = (b.x1 - b.x0) / 2, ry = (b.y1 - b.y0) / 2;
    const q = { ul: 0, ur: 0, ll: 0, lr: 0 };
    let all = 0;
    for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) {
      const nx = (x - cx) / rx, ny = (y - cy) / ry;
      if (Math.hypot(nx, ny) > 0.68) continue;
      const j = (y * w + x) * 4, r = img.data[j]!, g = img.data[j + 1]!, bl = img.data[j + 2]!;
      if (Math.max(r, g, bl) > 125 || r > 1.5 * g) continue;
      all++;
      if (Math.abs(ny) < 0.1 || Math.abs(nx) < 0.04) continue;
      q[`${ny < 0 ? 'u' : 'l'}${nx < 0 ? 'l' : 'r'}`]++;
    }
    if (all < (b.x1 - b.x0) * (b.y1 - b.y0) * 0.03) return 'unclear';
    // The stroke hides part of two quarters. A P has nothing at its lower right; an S does.
    if (q.lr > all * 0.16) return 'no_stopping';
    if (q.lr < all * 0.04 && q.ll > all * 0.12 && q.ur > all * 0.12) return 'no_parking';
    return 'unclear';
  }

  function linesOf(words: Placed[], a: Arrow, c: number, s: number): SignLine[] {
    // Turn each letter for its true top and bottom, so a tilted line is still one line.
    const t = words.map((q) => {
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const i of q.b.px) {
        const x = (i % w) - a.cx, y = Math.floor(i / w) - a.cy, u = x * c + y * s, v = -x * s + y * c;
        if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
      }
      return { b: q.b, u0, u1: u1 + 1, v0, v1: v1 + 1 };
    });
    const rows: { v0: number; v1: number; of: Placed[] }[] = [];
    let rest = [...t].sort((x, y) => (y.v1 - y.v0) - (x.v1 - x.v0));
    while (rest.length) {
      const first = rest[0]!, h = first.v1 - first.v0;
      const row = { v0: first.v0, v1: first.v1, of: [first] };
      rest = rest.slice(1);
      for (let more = true; more;) {
        more = false;
        rest = rest.filter((q) => {
          const tall = q.v1 - q.v0, gap = Math.min(...row.of.map((o) => Math.max(0, q.u0 - o.u1, o.u0 - q.u1)));
          const level = Math.min(row.v1, q.v1) - Math.max(row.v0, q.v0) > tall * 0.6;
          // The rest of the line is as tall. Small marks belong only right beside it: AM, a dash, half of a ½.
          const near = tall > h * 0.72 ? h * 1.9 : tall < h * 0.3 ? h * 1.1 : h * 0.42;
          if (!level || gap > near) return true;
          row.of.push(q); more = true;
          return false;
        });
      }
      rows.push(row);
    }
    const tallest = Math.max(...rows.map((r) => r.v1 - r.v0));
    return rows.sort((x, y) => x.v0 - y.v0).flatMap((r) => { const l = lineOf(r, a, c, s, tallest); return l ? [l] : []; });
  }

  function lineOf(r: { v0: number; v1: number; of: Placed[] }, a: Arrow, c: number, s: number, tallest: number): SignLine | null {
    const of = r.of.sort((x, y) => x.u0 - y.u0);
    const h = r.v1 - r.v0;
    const u0 = of[0]!.u0, u1 = Math.max(...of.map((q) => q.u1));
    // A filled heading holds its words in white: read what is not ink inside it.
    const solid = of.find((q) => q.b.ink !== 'dark' && q.u1 - q.u0 > a.length * 0.6 && h > a.length * 0.25 && q.u1 - q.u0 > (u1 - u0) * 0.7 && filled(q.b));
    const big = (q: Placed) => q.v1 - q.v0 > h * 0.66;
    const scale = solid ? Math.min(4, (LETTER * 2.9) / h) : Math.min(6, LETTER / h);
    // AM and PM are set small beside their hour. Drawn at the height of the rest, the reader gets them right.
    const runs: { u0: number; u1: number; v0: number; k: number; x: number; of: Placed[] }[] = [];
    if (solid) runs.push({ u0, u1, v0: r.v0, k: scale, x: PAD, of });
    else for (const q of of) {
      const small = !big(q) && q.v1 - q.v0 > h * 0.25 && (q.v0 + q.v1) / 2 > r.v0 + h * 0.55;
      const last = runs[runs.length - 1];
      const k = small ? 1 : 0;
      if (last && (last.k === 1) === (k === 1)) { last.of.push(q); last.u1 = Math.max(last.u1, q.u1); } else runs.push({ u0: q.u0, u1: q.u1, v0: 0, k, x: 0, of: [q] });
    }
    let at = PAD;
    if (!solid) for (const [i, run] of runs.entries()) {
      const tall = Math.max(...run.of.map((q) => q.v1 - q.v0));
      const small = run.k === 1;
      run.v0 = small ? Math.min(...run.of.map((q) => q.v0)) : r.v0;
      run.k = small ? Math.min(8, LETTER / tall) : scale;
      if (i) at += Math.max(10, (run.u0 - runs[i - 1]!.u1) * scale);
      run.x = at; at += (run.u1 - run.u0) * run.k;
    }
    const W = Math.ceil(solid ? (u1 - u0) * scale + PAD * 2 : at + PAD), H = Math.ceil(h * scale) + PAD * 2;
    if (W > 4000 || H > 1200) return null;
    const data = new Uint8ClampedArray(W * H * 4).fill(255);
    for (const run of runs) {
      const ids = idsOf(run.of);
      const from = Math.max(0, Math.floor(run.x)), to = Math.min(W, Math.ceil(run.x + (run.u1 - run.u0) * run.k));
      for (let y = 0; y < H; y++) for (let x = from; x < to; x++) {
        let sum = 0;
        // Four samples a pixel: smooth edges read better than steps.
        for (const ox of [0.25, 0.75]) for (const oy of [0.25, 0.75]) {
          const u = (x + ox - run.x) / run.k + run.u0, v = (y + oy - PAD) / run.k + run.v0;
          const px = Math.round(u * c - v * s + a.cx), py = Math.round(u * s + v * c + a.cy);
          if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
          if (ids.has(py * img.width + px)) sum++;
        }
        const v = 255 - sum * 63.75, j = (y * W + x) * 4;
        data[j] = data[j + 1] = data[j + 2] = v;
      }
    }
    if (solid) whiteLetters(data, W, H);
    const ink = of.reduce((m, q) => m.set(q.b.ink, (m.get(q.b.ink) ?? 0) + q.b.area), new Map<Ink, number>());
    return { image: { width: W, height: H, data }, ink: [...ink].sort((x, y) => y[1] - x[1])[0]![0], size: h / tallest, heading: !!solid, marks: of.length, fraction: !solid && fractionFirst(of, h) };
  }

  /** A filled block drawn in black becomes its enclosed white letters, in black. */
  function whiteLetters(d: Uint8ClampedArray, W: number, H: number): void {
    const out = new Uint8Array(W * H), stack = [0];
    out[0] = 1;
    while (stack.length) {
      const k = stack.pop()!, x = k % W;
      for (const [n, ok] of [[k + 1, x < W - 1], [k - 1, x > 0], [k + W, k + W < W * H], [k - W, k >= W]] as const) {
        if (ok && !out[n] && d[n * 4]! > 127) { out[n] = 1; stack.push(n); }
      }
    }
    for (let k = 0; k < W * H; k++) { const v = out[k] ? 255 : 255 - d[k * 4]!; d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = v; }
  }

  function fractionFirst(of: Placed[], h: number): boolean {
    const full = of.findIndex((q) => q.v1 - q.v0 > h * 0.72);
    return of.slice(0, Math.max(0, full)).some((q) => q.v1 - q.v0 > h * 0.25);
  }

  function idsOf(of: Placed[]): Set<number> {
    const set = new Set<number>();
    for (const q of of) for (const i of q.b.px) set.add(i);
    return set;
  }
}
