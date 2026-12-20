import { useQuery } from '@tanstack/react-query';
import { Card, MapLink, Muted, Plate, Where, clock, stamp, type Fix } from '../../components/ui';
import { api } from '../../lib/api';

type Scan = {
  id: string; plate: string; outcome: string; capturedAt: number; officerNumber?: string | null; officerSource?: string | null; claimedOfficer?: string;
  listId?: string | null; location: Fix | null; hasThumb: boolean; hasEvidence: boolean;
  payment?: { status: string; source: string; paidTo?: number | null } | null;
  warning?: { offenceCode: string; at: number; officerNumber?: string | null } | null;
};

/** Sightings: the latest 200 scans synced from handsets (ported as the current console has it). */
export default function SightingsPage() {
  const q = useQuery({ queryKey: ['scans'], refetchInterval: 4000, queryFn: async () => (await api<{ scans: Scan[] }>('GET', '/api/console/scans?limit=200')).scans });
  const rows = q.data ?? [];
  return (
    <div className="mx-auto max-w-[1280px] p-3 sm:p-5" data-testid="page-sightings">
      <Card title="Scans synced from handsets">
        {q.error ? <p className="text-sm text-status-emergency">{(q.error as Error).message}</p> : null}
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="data">
              <thead><tr><th>Captured</th><th>Plate</th><th>Outcome</th><th>Officer</th><th>Location</th><th>Payment</th><th>Evidence</th></tr></thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.id} data-scan-row={x.id}>
                    <td className="whitespace-nowrap font-mono text-[13px]">{stamp(x.capturedAt)}</td>
                    <td><Plate plate={x.plate} /></td>
                    <td>
                      {x.outcome}
                      {x.warning && ['701', '702', '728'].includes(x.warning.offenceCode) && Number.isFinite(x.warning.at)
                        ? <div className="text-[13px]">Official warning · {x.warning.offenceCode} · {stamp(x.warning.at)} · Officer {x.warning.officerNumber || '—'}</div> : null}
                    </td>
                    <td className="whitespace-nowrap font-mono">
                      {x.officerNumber
                        ? <>{x.officerNumber}{x.officerSource === 'upload' ? <span className="text-[13px]" title="Sent by an older handset: the officer when it was sent, not necessarily at capture"> (sender)</span> : null}</>
                        : x.claimedOfficer ? <>{x.claimedOfficer}<span className="text-[13px]" title="Recorded at capture on a handset another officer was signed in to send from: not verified"> (unverified)</span></> : '—'}
                    </td>
                    <td className="text-[13px]"><Where l={x.location} /> <MapLink l={x.location} /></td>
                    <td className="text-[13px]">{x.payment ? `${x.payment.status === 'paid' ? 'Paid' : 'Not found'} · ${x.payment.source}${x.payment.paidTo ? ` to ${clock(x.payment.paidTo)}` : ''}` : '—'}</td>
                    <td className="text-[13px]">{x.hasEvidence ? 'Uploaded' : x.hasThumb ? 'Thumbnail' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Muted>{q.isLoading ? 'Loading…' : 'Nothing synced yet.'}</Muted>}
      </Card>
    </div>
  );
}
