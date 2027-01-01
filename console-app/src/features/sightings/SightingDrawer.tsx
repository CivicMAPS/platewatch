import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ExternalLink, Maximize2, Minimize2, X, ZoomIn } from 'lucide';
import { Drawer } from '../../components/Drawer';
import { Icon } from '../../components/Icon';
import { MapTile, type MapPin } from '../../components/MapTile';
import { Pill, Plate } from '../../components/ui';
import { api, imageUrl } from '../../lib/api';
import { useAuth } from '../auth/auth-context';
import {
  betweenLine, correctedTo, dayMonth, resultOf, gpsText, imagePath, noLocationNote, onSegment, paymentText, pinsOf, restrictionText, segmentLine, stamp, clock,
  type Detail, type SetScan,
} from './drawerLogic';
import { Officer } from './Officer';
import { outcomeTag } from './sightingsLogic';

/** The sighting row that was opened: its scan, its branch (governance, another branch) and plate. */
export type Opened = { id: string; plate: string; branch?: string };

/**
 * WS3: a sighting in a drawer from the right (ws3/designs, approved 21/12/2026): the map of the
 * set's scans on this segment, the most recent scan with the two latest crops, and the earlier scans.
 * Read-only; the only action is opening the infringement issued from it.
 *
 * Nothing is shown once the scan's plate is no longer the one opened (corrected since the list was
 * loaded, or while this is open): the record is another vehicle's. `onCorrected` takes over if given.
 */
export function SightingDrawer({ opened, onClose, onCorrected }: { opened: Opened; onClose: () => void; onCorrected?: () => void }) {
  const { auth } = useAuth();
  const tz = auth?.timeZone ?? 'Australia/Melbourne';
  const q = (id: string) => `/api/console/scans/${encodeURIComponent(id)}/detail${opened.branch ? `?branch=${encodeURIComponent(opened.branch)}` : ''}`;
  const first = useQuery({ queryKey: ['sighting', opened.branch ?? '', opened.id], queryFn: () => api<Detail>('GET', q(opened.id)) });
  // The cards are the set's most recent scan: an earlier row opens the same sighting at its newest.
  const moved = correctedTo(opened.plate, first.data);
  const newest = moved ? undefined : first.data?.set[0]?.id;
  const later = useQuery({ queryKey: ['sighting', opened.branch ?? '', newest], enabled: !!newest && newest !== opened.id, queryFn: () => api<Detail>('GET', q(newest!)) });
  const at = newest && newest !== opened.id ? later.data : first.data;
  const corrected = moved ?? correctedTo(opened.plate, at);
  const d = corrected ? undefined : at;
  const told = useRef(onCorrected);
  told.current = onCorrected;
  useEffect(() => { if (corrected) told.current?.(); }, [corrected]);
  const error = (first.error ?? later.error) as Error | null;
  const [big, setBig] = useState(false);
  const [viewing, setViewing] = useState<SetScan | null>(null);

  let body: ReactNode;
  if (error) body = <p className="text-sm text-status-emergency" data-testid="sighting-error">{error.message}</p>;
  else if (corrected && !onCorrected) body = <p data-testid="sighting-corrected">This scan’s plate was corrected to <span className="font-plate font-semibold">{corrected}</span>, so it is not a sighting of {opened.plate}. Refresh the list.</p>;
  else if (!d) body = <p className="text-civic-neutral-600" data-testid="sighting-loading">Loading…</p>;
  else {
    const pins: MapPin[] = pinsOf(d.set, tz).map((p) => ({ ...p, title: `Scan ${p.n} at ${p.time}` }));
    const note = noLocationNote(d.set, d.setTotal);
    const latest = d.set[0]!;
    const prev = d.set[1];
    const span = onSegment(d.set, tz, d.setFirstAt);
    const earlier = d.set.slice(2);
    const t = resultOf(d);
    body = (
      <div className="grid gap-3">
        <section className="overflow-hidden rounded-xl border border-civic-neutral-200" data-testid="sighting-map-card">
          <div className="relative h-56">
            {big ? <div className="flex h-full items-center justify-center text-[13px] text-civic-neutral-600">Map enlarged</div>
              : <MapTile pins={pins} path={d.segment?.points} label={`Map of ${pins.length} scan${pins.length === 1 ? '' : 's'} on this segment`} testId="sighting-map" />}
            <button type="button" onClick={() => setBig(true)} aria-label="Enlarge map" title="Enlarge map" data-testid="map-enlarge"
              className="absolute right-2 top-2 z-10 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-civic-neutral-200 bg-civic-surface text-civic-neutral-700 shadow hover:bg-civic-neutral-100">
              <Icon node={Maximize2} size={16} />
            </button>
            {note ? <span className="absolute bottom-2 left-2 z-10 rounded-md bg-civic-surface/95 px-2 py-1 text-[12px] font-semibold text-civic-neutral-700 shadow" data-testid="map-no-location">{note}</span> : null}
          </div>
        </section>

        <section className="rounded-xl border border-civic-neutral-200" data-testid="sighting-recent">
          <h3 className="border-b border-civic-neutral-200 px-3 py-2 text-[13px] font-bold uppercase tracking-wide text-civic-neutral-600">Most recent scan</h3>
          <div className="grid gap-3 p-3">
            <div className="grid grid-cols-2 gap-2">
              <Crop s={latest} label="Most recent" branch={opened.branch} onOpen={setViewing} testId="crop-latest" />
              {prev ? <Crop s={prev} label={`Last seen for segment · ${clock(prev.capturedAt, tz)}`} branch={opened.branch} onOpen={setViewing} testId="crop-previous" />
                : <div className="flex aspect-[240/92] items-center justify-center rounded-lg border border-dashed border-civic-neutral-300 p-2 text-center text-[13px] text-civic-neutral-600" data-testid="crop-none">
                  Last seen for segment:<br />Not available
                </div>}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm" data-testid="sighting-fields">
              <Field k="Captured"><span className="font-mono font-semibold">{stamp(latest.capturedAt, tz)}</span></Field>
              <Field k="Result"><Pill tone={t.tone}>{t.text}</Pill></Field>
              <Field k="Officer"><span className="font-mono"><Officer s={latest} /></span></Field>
              <Field k="Segment">{segmentLine(d.segment)}</Field>
              <Field k="Between">{betweenLine(d.segment)}</Field>
              <Field k="Restriction">{restrictionText(d.restriction)}</Field>
              {span ? <Field k="On segment">{span}</Field> : null}
              <Field k="GPS">{latest.location ? gpsText(latest.location) : <NoLocation />}</Field>
              <Field k="Payment">{paymentText(d.scan.payment, tz)}</Field>
              {d.branch ? <Field k="Branch">{d.branch.name}</Field> : null}
            </dl>
          </div>
        </section>

        {earlier.length ? (
          <section className="rounded-xl border border-civic-neutral-200" data-testid="sighting-earlier">
            <h3 className="border-b border-civic-neutral-200 px-3 py-2 text-[13px] font-bold uppercase tracking-wide text-civic-neutral-600">Earlier on this segment · {earlier.length}</h3>
            <ul>
              {earlier.map((s, j) => {
                const e = outcomeTag(s);
                return (
                  <li key={s.id} className="grid grid-cols-[96px_1fr_auto] items-center gap-x-3 gap-y-1 border-b border-civic-neutral-200 px-3 py-2 last:border-b-0" data-earlier={s.id}>
                    <div className="row-span-2"><Crop s={s} branch={opened.branch} onOpen={setViewing} small /></div>
                    <span className="font-mono text-[13px] font-semibold">{clock(s.capturedAt, tz)} · {dayMonth(s.capturedAt, tz)}</span>
                    <span className="justify-self-end"><Pill tone={e.tone}>{e.text}</Pill></span>
                    <span className="col-span-2 text-[13px] text-civic-neutral-600">
                      <span className="font-mono font-semibold"><Officer s={s} /></span> · {s.location ? `pin ${j + 3}` : <NoLocation />}
                    </span>
                  </li>
                );
              })}
            </ul>
            {d.setTotal > d.set.length ? <p className="px-3 py-2 text-[12px] text-civic-neutral-600">The latest {d.set.length} of {d.setTotal} are shown.</p> : null}
          </section>
        ) : null}
      </div>
    );
  }

  const footer = d?.infringement ? (
    d.branch
      ? <span className="text-sm text-civic-neutral-600">Infringement <span className="font-mono font-semibold">{d.infringement.number}</span> · {d.branch.name}</span>
      : <>
        <Link to={`/infringements/${encodeURIComponent(d.infringement.number)}`} data-testid="open-infringement"
          className="inline-flex items-center gap-1.5 rounded-lg bg-civic-primary px-3.5 py-2 font-semibold text-white hover:bg-civic-primary-light">
          <Icon node={ExternalLink} size={16} />Open infringement
        </Link>
        <span className="font-mono text-sm font-semibold text-civic-neutral-600">{d.infringement.number}</span>
        {d.infringement.status === 'voided' ? <Pill tone="inactive">Voided</Pill> : null}
      </>
  ) : null;

  return (
    <>
      <Drawer title={<span className="flex items-center gap-2"><Plate plate={opened.plate} /><span className="text-[15px] font-medium text-civic-neutral-600">Sighting</span></span>}
        label={`Sighting ${opened.plate}`} onClose={onClose} footer={footer} testId="sighting-drawer" width="sm:max-w-[520px]">
        {body}
      </Drawer>
      {big && d ? <BigMap d={d} plate={opened.plate} tz={tz} onClose={() => setBig(false)} /> : null}
      {viewing && d ? <Viewer s={viewing} plate={opened.plate} tz={tz} branch={opened.branch} onClose={() => setViewing(null)} /> : null}
    </>
  );
}

const Field = ({ k, children }: { k: string; children: ReactNode }) => (
  <><dt className="text-civic-neutral-600">{k}</dt><dd className="min-w-0">{children}</dd></>
);
const NoLocation = () => <span className="font-semibold text-amber-700 dark:text-amber-400">No location</span>;

/** An authenticated image as an object URL, released when it goes. */
function useImage(path: string | null): string | null | undefined {
  const [src, setSrc] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!path) { setSrc(null); return; }
    let url: string | null = null, off = false;
    setSrc(undefined);
    void imageUrl(path).then((u) => { url = u; if (off) { if (u) URL.revokeObjectURL(u); } else setSrc(u); });
    return () => { off = true; if (url) URL.revokeObjectURL(url); };
  }, [path]);
  return src;
}

/** A scan's crop (the handset's thumbnail): opens the stored original. */
function Crop({ s, label, branch, onOpen, small = false, testId }: { s: SetScan; label?: string; branch?: string; onOpen: (s: SetScan) => void; small?: boolean; testId?: string }) {
  const src = useImage(s.hasThumb ? imagePath('thumb', s.id, branch) : null);
  return (
    <button type="button" onClick={() => onOpen(s)} data-testid={testId} data-crop={s.id} aria-label={`Open the original image${label ? ` (${label})` : ''}`}
      className={`group relative block w-full overflow-hidden rounded-lg bg-civic-neutral-800 aspect-[240/92] focus-visible:ring-2 focus-visible:ring-civic-accent`}>
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-[12px] text-civic-neutral-300">{src === undefined ? 'Loading…' : 'No crop'}</span>}
      {label ? <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold text-white">{label}</span> : null}
      {!s.hasEvidence && !small ? <span className="absolute bottom-1.5 left-1.5 rounded bg-amber-600/90 px-1.5 py-0.5 text-[11px] font-semibold text-white" data-testid="crop-pending">Original not uploaded yet</span> : null}
      <span className="absolute bottom-1.5 right-1.5 rounded bg-black/60 p-1 text-white opacity-80 group-hover:opacity-100"><Icon node={ZoomIn} size={small ? 12 : 14} /></span>
    </button>
  );
}

/**
 * A panel over the drawer: Escape closes it (and only it), focus moves to its close button and back.
 * Escape is taken before the drawer hears it.
 */
function useOverlay(onClose: () => void) {
  const close = useRef<HTMLButtonElement>(null);
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); closeNow.current(); } };
    window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('keydown', esc, true); before?.focus?.(); };
  }, []);
  return close;
}

/** The enlarged map: in the middle of the screen on a desktop, the whole screen on a phone, with a key. */
function BigMap({ d, plate, tz, onClose }: { d: Detail; plate: string; tz: string; onClose: () => void }) {
  const close = useOverlay(onClose);
  const pins: MapPin[] = pinsOf(d.set, tz).map((p) => ({ ...p, title: `Scan ${p.n} at ${p.time}` }));
  const where = [d.segment?.street, betweenLine(d.segment) === '—' ? '' : betweenLine(d.segment)].filter(Boolean).join(', ');
  return (
    <div className="fixed inset-0 z-40" data-testid="map-big">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-label={`Map of sighting ${plate}`}
        className="absolute inset-0 flex flex-col bg-civic-surface shadow-2xl sm:inset-auto sm:left-1/2 sm:top-1/2 sm:h-[min(680px,86vh)] sm:w-[min(960px,92vw)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:overflow-hidden sm:rounded-xl">
        <header className="flex items-center justify-between gap-2 border-b border-civic-neutral-200 px-4 py-2.5">
          <span className="flex min-w-0 items-center gap-2"><Plate plate={plate} />{where ? <span className="truncate text-civic-neutral-600">· {where}</span> : null}</span>
          <button ref={close} type="button" onClick={onClose} aria-label="Back to the card" title="Back to the card" data-testid="map-restore"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-civic-neutral-200 hover:bg-civic-neutral-100"><Icon node={Minimize2} size={16} /></button>
        </header>
        <div className="relative min-h-0 flex-1"><MapTile pins={pins} path={d.segment?.points} label={`Map of ${pins.length} scans on this segment`} interactive testId="map-big-tile" /></div>
        <ol className="flex flex-wrap gap-x-4 gap-y-1 border-t border-civic-neutral-200 px-4 py-2 text-[13px]" aria-label="Key" data-testid="map-key">
          {d.set.map((s, i) => (
            <li key={s.id}><b className="font-mono">{i + 1}</b> {clock(s.capturedAt, tz)}{s.location ? '' : ' · no location'}</li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** The stored original, unaltered; until the handset uploads it, says that the handset holds it. */
function Viewer({ s, plate, tz, branch, onClose }: { s: SetScan; plate: string; tz: string; branch?: string; onClose: () => void }) {
  const close = useOverlay(onClose);
  const src = useImage(s.hasEvidence ? imagePath('original', s.id, branch) : null);
  const pending = !s.hasEvidence || src === null;
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white" role="dialog" aria-modal="true" aria-label={`Original image, ${plate}`} data-testid="image-viewer">
      <header className="flex items-center justify-between gap-2 px-4 py-2.5">
        <span className="flex min-w-0 items-center gap-2.5"><Plate plate={plate} /><span className="truncate">{stamp(s.capturedAt, tz)} · Original image</span></span>
        <button ref={close} type="button" onClick={onClose} aria-label="Close" data-testid="image-close"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg hover:bg-white/10"><Icon node={X} size={18} /></button>
      </header>
      <div className="flex min-h-0 flex-1 items-center justify-center p-3" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        {pending ? (
          <div className="max-w-sm rounded-xl border border-white/20 p-5 text-center" data-testid="image-pending">
            <b className="mb-1 block text-base">Original not uploaded yet</b>
            The handset still holds this image. It appears here once the handset uploads it.
          </div>
        ) : src ? <img src={src} alt={`Original image of ${plate}`} className="max-h-full max-w-full object-contain" data-testid="image-original" />
          : <span className="text-white/70">Loading…</span>}
      </div>
      <footer className="flex items-center justify-between px-4 py-2 text-[13px] text-white/70">
        <span>{pending ? '' : 'Shown as stored: not filtered or re-cropped.'}</span><span className="hidden sm:inline">Esc to close</span>
      </footer>
    </div>
  );
}
