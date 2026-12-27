import { useEffect, useRef, useState } from 'react';
import { Button, inputClass } from '../../components/form';
import { MapTile } from '../../components/MapTile';
import { endsToPlace, parsePoint, pointOrigin, pointText, sectionLength, sectionPlaceName } from '../../../../src/lib/kerbSection';
import type { KerbSection, SectionPoint, UntimedControl } from '../../../../src/lib/types';

type LatLng = { lat: number; lng: number };
const RED = '#ba2a26', GREEN = '#305441';

/** Where a sign for part of the kerb starts and ends (design approved 27/12/2026): map, coordinates and label. */
export function SectionPanel({ sign, section, line, onChange, onInvalid }: {
  sign: Pick<UntimedControl, 'control' | 'label' | 'signMinutes'>;
  section: KerbSection;
  /** The kerb's line, when the list has a map position. */
  line: LatLng[] | null;
  onChange: (s: KerbSection) => void;
  /** An end's text is not a coordinate: the form must not publish the end it had before. */
  onInvalid: (end: 'a' | 'b', invalid: boolean) => void;
}) {
  const name = sectionPlaceName(sign);
  const { a, b } = section;
  const place = (p: LatLng): SectionPoint => ({ lat: p.lat, lng: p.lng, source: 'map', at: Date.now() });
  const start = endsToPlace(section, line, null, { at: Date.now() });
  const length = sectionLength(section, line);
  return (
    <section className="rounded-lg border border-civic-neutral-200 bg-civic-surface p-4 shadow-sm" data-testid="kerb-section">
      <h3 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wide text-civic-neutral-500">Where the {name} is</h3>
      <div className="grid gap-4 md:grid-cols-[1fr_16rem]">
        <div className="grid content-start gap-1.5">
          <div className="h-64">
            {a || b
              ? <MapTile label={`Map: ${name}`} testId="kerb-section-map" interactive onMove={(id, p) => onChange({ ...section, [id]: place(p) })}
                  pins={[...(a ? [{ id: 'a', n: 'A', lat: a.lat, lng: a.lng, hi: false, title: 'A: starts' }] : []), ...(b ? [{ id: 'b', n: 'B', lat: b.lat, lng: b.lng, hi: false, title: 'B: ends' }] : [])]}
                  parts={[...(line ? [{ path: line, color: GREEN }] : []), ...(a && b ? [{ path: [a, b], color: RED }] : [])]} />
              : <div className="flex h-full items-center justify-center rounded border border-dashed border-civic-neutral-200 p-4 text-center text-sm text-civic-neutral-600">
                  {start ? 'Not set yet.' : 'This kerb has no map position. Type the coordinates of A and B.'}
                </div>}
          </div>
          {length !== null ? <p className="text-xs text-civic-neutral-600">Red: the {name}, {Math.round(length)} m.{line ? ' Green: the rest of the kerb.' : ''} Drag A or B.</p> : null}
          {start && !(a && b) ? <div><Button data-testid="kerb-section-place" onClick={() => onChange(start)}>{a || b ? 'Place the other end on the map' : 'Place both on the map'}</Button></div> : null}
        </div>
        <div className="grid content-start gap-2.5">
          <End letter="A" name="Starts" p={a} onInvalid={(x) => onInvalid('a', x)} onChange={(p) => { const { a: _a, ...rest } = section; onChange(p ? { ...rest, a: place(p) } : rest); }} />
          <End letter="B" name="Ends" p={b} onInvalid={(x) => onInvalid('b', x)} onChange={(p) => { const { b: _b, ...rest } = section; onChange(p ? { ...rest, b: place(p) } : rest); }} />
          <label className="grid gap-1 text-xs font-semibold text-civic-neutral-600">Label (optional)
            <input className={`${inputClass} py-1.5 text-sm font-normal normal-case`} data-testid="kerb-section-label" maxLength={80} placeholder="Address, bay or landmark" value={section.label ?? ''} onChange={(e) => onChange({ ...section, label: e.target.value })} />
          </label>
        </div>
      </div>
    </section>
  );
}

function End({ letter, name, p, onChange, onInvalid }: { letter: string; name: string; p: SectionPoint | undefined; onChange: (p: LatLng | null) => void; onInvalid: (invalid: boolean) => void }) {
  const saved = p ? pointText(p) : '';
  const [typed, setTyped] = useState(saved);
  const isBad = (text: string) => !!text.trim() && !parsePoint(text);
  const bad = isBad(typed);
  const tell = useRef(onInvalid);
  tell.current = onInvalid;
  // Moved on the map, or the sign taken away: what was typed is gone.
  useEffect(() => { setTyped(saved); return () => tell.current(false); }, [saved]);
  // Taken when the field is left: half a coordinate is another place.
  const take = () => {
    if (typed.trim() === saved) return;
    if (!typed.trim()) onChange(null);
    else { const to = parsePoint(typed); if (to) onChange(to); }
  };
  return (
    <div className="grid gap-1 rounded border border-civic-neutral-200 p-2.5">
      <label className="grid gap-1 text-sm font-semibold">{letter} · {name}
        <input className={`${inputClass} py-1.5 font-mono text-[13px] font-normal ${bad ? 'border-status-emergency' : ''}`} data-testid={`kerb-section-${letter.toLowerCase()}`} aria-invalid={bad} placeholder="-37.870000, 144.980000"
          value={typed} onChange={(e) => { setTyped(e.target.value); onInvalid(isBad(e.target.value)); }} onBlur={take} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); take(); } }} />
      </label>
      <p className={`text-xs ${bad ? 'text-status-emergency' : 'text-civic-neutral-600'}`}>{bad ? 'Enter latitude, longitude.' : p ? pointOrigin(p) : 'Not set'}</p>
    </div>
  );
}
