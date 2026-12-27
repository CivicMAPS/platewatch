/**
 * A section of the kerb on the street map (design approved by the owner 27/12/2026): red from A to B,
 * green for the rest of the kerb, each end and the scan with their accuracy around them.
 */
import { html, nothing, type TemplateResult } from 'lit-html';
import { sectionAccuracy, sectionLength } from '../lib/kerbSection';
import type { LatLng } from '../lib/segmentPosition';
import type { GeoFix, KerbSection } from '../lib/types';
import { locationMap, type LocationLine, type LocationPin } from './locationMap';

const M_PER_DEG = 111_320;
const shift = (p: LatLng, east: number, north: number): LatLng => ({ lat: p.lat + north / M_PER_DEG, lng: p.lng + east / (M_PER_DEG * Math.cos((p.lat * Math.PI) / 180)) });

export function sectionMap(update: () => void) {
  // Made when first drawn: most scans never show it.
  let map: ReturnType<typeof locationMap> | null = null;
  return {
    close: () => map?.close(),
    render(o: {
      section: KerbSection;
      line: readonly LatLng[] | null;
      fix?: Pick<GeoFix, 'latitude' | 'longitude' | 'accuracy'> | null;
      /** "bus zone", in the caption. */
      name: string;
      testId: string;
      move?: (end: 'a' | 'b', point: LatLng) => void;
    }): TemplateResult {
      const { a, b } = o.section;
      const line = o.line && o.line.length > 1 ? o.line : null;
      const lines: LocationLine[] = [
        ...(line ? [{ id: 'rest', points: line, color: 'var(--pw-sign-green)', weight: 5, label: 'Rest of the kerb' }] : []),
        ...(a && b ? [{ id: 'section', points: [a, b], color: 'var(--pw-sign-red)', weight: 7, label: o.name }] : []),
      ];
      const pins: LocationPin[] = [
        ...(o.fix ? [{ id: 'scan', fix: o.fix, radiusM: o.fix.accuracy, marker: html`<span class="block h-4 w-4 rounded-full border-2 border-white bg-pending shadow" aria-hidden="true"></span>` }] : []),
        ...(['a', 'b'] as const).flatMap((k): LocationPin[] => {
          const p = o.section[k];
          if (!p) return [];
          const letter = k.toUpperCase();
          const face = html`<span class="grid h-7 w-7 place-items-center rounded-full border-2 border-white bg-primary text-xs font-bold text-white shadow">${letter}</span>`;
          const by = (east: number, north: number) => (e: KeyboardEvent) => { e.preventDefault(); o.move!(k, shift(p, east, north)); };
          const keys: Record<string, (e: KeyboardEvent) => void> = { ArrowLeft: by(-1, 0), ArrowRight: by(1, 0), ArrowUp: by(0, 1), ArrowDown: by(0, -1) };
          return [{
            id: k, fix: { latitude: p.lat, longitude: p.lng }, radiusM: sectionAccuracy(p), selected: true,
            marker: o.move
              ? html`<button type="button" class="grid h-11 w-11 place-items-center rounded-full focus-visible:ring-2" data-testid=${`section-pin-${k}`} aria-label=${`Pin ${letter}: drag, or move with the arrow keys`} @keydown=${(e: KeyboardEvent) => keys[e.key]?.(e)}>${face}</button>`
              : face,
            ...(o.move ? { move: (to: LatLng) => o.move!(k, to) } : {}),
          }];
        }),
      ];
      // About 40 m around the section, so the rest of the kerb and the pins' room to move are in view.
      const centre = a ?? b ?? (o.fix ? { lat: o.fix.latitude, lng: o.fix.longitude } : null);
      const frame = [...(centre ? [shift(centre, -30, -20), shift(centre, 30, 20)] : []), ...(line && !a && !b ? line : [])];
      const length = sectionLength(o.section, o.line);
      return (map ??= locationMap(update)).render({
        title: 'Where it is', testId: o.testId, label: `Map: ${o.name}${o.fix ? ' and your position' : ''}, north up`, pins, lines, frame, interactive: !!o.move,
        summary: length === null ? undefined : html`<p>Red: the ${o.name}, ${Math.round(length)} m.${line ? ' Green: the rest of the kerb.' : nothing}</p>`,
      });
    },
  };
}
