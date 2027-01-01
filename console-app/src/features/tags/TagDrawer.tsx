import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Drawer } from '../../components/Drawer';
import { Muted, Pill, Plate, stamp } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../auth/auth-context';
import { rowTime } from '../sightings/drawerLogic';
import type { Opened } from '../sightings/SightingDrawer';
import { outcomeTag } from '../sightings/sightingsLogic';
import type { Scan } from '../sightings/SightingsPage';
import { kindLabel, tagDetails, withoutSighting, type Tag } from './tagLogic';

const Field = ({ k, children }: { k: string; children: ReactNode }) => (
  <><dt className="text-civic-neutral-600">{k}</dt><dd className="min-w-0">{children}</dd></>
);

/** A tag with no sighting behind it: how it was added, its permit, and the plate's other sightings. */
export function TagDrawer({ tag, onSighting, onClose }: { tag: Tag; onSighting: (s: Opened) => void; onClose: () => void }) {
  const { auth } = useAuth();
  const tz = auth?.timeZone ?? 'Australia/Melbourne';
  const q = useQuery({
    queryKey: ['tag-sightings', tag.key],
    queryFn: () => api<{ scans: Scan[]; total: number }>('GET', `/api/console/scans?page=1&size=50&plate=${encodeURIComponent(tag.key)}`),
  });
  const details = tagDetails(tag);
  const scans = q.data?.scans ?? [];
  return (
    <Drawer title={<span className="flex items-center gap-2"><Plate plate={tag.plate} /><span className="text-[15px] font-medium text-civic-neutral-600">Tag</span></span>}
      label={`Tag ${tag.plate}`} onClose={onClose} testId="tag-drawer" width="sm:max-w-[520px]">
      <div className="grid gap-4">
        <p data-testid="tag-no-sighting">{withoutSighting(tag)}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm" data-testid="tag-fields">
          <Field k="Tag">{kindLabel(tag.kind)}</Field>
          {details ? <Field k="Details">{details}</Field> : null}
          <Field k="Tagged"><span className="font-mono">{stamp(tag.createdAt)}</span></Field>
          <Field k="Officer"><span className="font-mono">{tag.officerNumber || '—'}</span></Field>
        </dl>
        <section className="rounded-xl border border-civic-neutral-200" data-testid="tag-sightings">
          <h3 className="border-b border-civic-neutral-200 px-3 py-2 text-[13px] font-bold uppercase tracking-wide text-civic-neutral-600">Other sightings of this plate{q.data ? ` · ${q.data.total}` : ''}</h3>
          {q.error ? <p className="px-3 py-2 text-sm text-status-emergency">{(q.error as Error).message}</p>
            : !q.data ? <p className="px-3 py-2"><Muted>Loading…</Muted></p>
            : !scans.length ? <p className="px-3 py-2"><Muted>None.</Muted></p> : (
              <ul>
                {scans.map((s) => {
                  const t = outcomeTag(s);
                  return (
                    <li key={s.id} className="border-b border-civic-neutral-200 last:border-b-0">
                      <button type="button" data-tag-sighting={s.id} onClick={() => onSighting({ id: s.id, plate: s.plate })}
                        className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-civic-neutral-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-civic-accent">
                        <span className="whitespace-nowrap font-mono text-[13px] font-semibold">{rowTime(s.capturedAt, false, tz)}</span>
                        <span className="min-w-0 flex-1 truncate text-civic-neutral-600">{s.place?.street ?? ''}</span>
                        <Pill tone={t.tone}>{t.text}</Pill>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          {q.data && q.data.total > scans.length ? <p className="px-3 py-2 text-[12px] text-civic-neutral-600">The latest {scans.length} of {q.data.total} are shown.</p> : null}
        </section>
      </div>
    </Drawer>
  );
}
