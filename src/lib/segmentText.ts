/**
 * Bays and kerb segments as text: shared by the lists, the scan screen and the importer. Kept apart
 * from importer.ts so that the importer loads only when files are imported.
 */
import type { StreetSegment, StreetSide } from './types';

/** "54-62;70", "54, 55, 56" → sorted bay numbers. */
export function parseBays(input: string): number[] | null {
  const out = new Set<number>();
  for (const part of input.split(/[;,\s]+/).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (b < a || b - a > 500) return null;
    for (let n = a; n <= b; n++) out.add(n);
  }
  return [...out].sort((x, y) => x - y);
}

/** [54, 55, 56, 61] → "54–56, 61" (display); "54-56;61" with ascii = true (CSV). */
export function formatBays(bays: readonly number[] | undefined, ascii = false): string {
  const sorted = [...new Set(bays ?? [])].sort((x, y) => x - y);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    parts.push(j > i ? `${sorted[i]}${ascii ? '-' : '–'}${sorted[j]}` : `${sorted[i]}`);
    i = j;
  }
  return parts.join(ascii ? ';' : ', ');
}

/* ───────────────────────────── Segments and names ───────────────────────────── */

const SUFFIX: Record<string, string> = { st: 'street', rd: 'road', ave: 'avenue', av: 'avenue', pde: 'parade', pl: 'place', hwy: 'highway', cres: 'crescent', ct: 'court', dr: 'drive', tce: 'terrace', bvd: 'boulevard', blvd: 'boulevard', cl: 'close', sq: 'square' };
const SHORT: Record<string, string> = { street: 'St', road: 'Rd', avenue: 'Ave', parade: 'Pde', place: 'Pl', highway: 'Hwy', crescent: 'Cres', court: 'Ct', drive: 'Dr', terrace: 'Tce', boulevard: 'Bvd', lane: 'Lane' };

/** Lower case, single spaces, a trailing St/Rd/Ave… spelled out ("Smith St" = "smith street"). */
export function normName(s: string | undefined | null): string {
  const words = (s ?? '').toLowerCase().replace(/[.']/g, '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length > 1) words[words.length - 1] = SUFFIX[words[words.length - 1]!] ?? words[words.length - 1]!;
  return words.join(' ');
}

/** Short display name: "Little Bourke Street" → "Little Bourke St". */
export function shortName(s: string): string {
  const words = s.trim().split(/\s+/);
  const last = words[words.length - 1]?.toLowerCase() ?? '';
  if (words.length > 1 && SHORT[last]) words[words.length - 1] = SHORT[last];
  return words.join(' ');
}

/**
 * Identity of a timed list for matching on re-import: street, the unordered pair of cross
 * streets, the side, and the sub-segment bounds.
 */
export function segmentKey(seg: StreetSegment): string {
  const a = normName(seg.fromStreet);
  const b = normName(seg.toStreet);
  const sub = [normName(seg.subFrom), normName(seg.subTo)].filter(Boolean).join('>');
  return [normName(seg.street), a < b ? `${a}|${b}` : `${b}|${a}`, seg.side, sub].join('::');
}

const SIDE_LETTER: Record<StreetSide, string> = { both: '', north: 'N', south: 'S', east: 'E', west: 'W', centre: 'C', odd: 'odd', even: 'even' };

/** "Little Bourke St, Swanston St – Elizabeth St (S) · Bay 58 – Bay 72". */
export function defaultListName(seg: StreetSegment): string {
  const side = SIDE_LETTER[seg.side] ? ` (${SIDE_LETTER[seg.side]})` : '';
  const sub = seg.subFrom ? ` · ${shortName(seg.subFrom)}${seg.subTo ? ` – ${shortName(seg.subTo)}` : ''}` : '';
  return `${shortName(seg.street)}, ${shortName(seg.fromStreet)} – ${shortName(seg.toStreet)}${side}${sub}`;
}

export function describeSegment(seg: StreetSegment): string {
  const sub = seg.subFrom ? `, ${seg.subFrom}${seg.subTo ? ` – ${seg.subTo}` : ''}` : '';
  return `${seg.street} ${seg.fromStreet} – ${seg.toStreet}, ${seg.side === 'both' ? 'both sides' : `${seg.side} side`}${sub}`;
}
