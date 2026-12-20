import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button } from '../../components/form';
import { Card, Muted, Plate, fmtIN, stamp, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { SERVICE_LABEL } from '../infringements/labels';
import type { InfRow } from '../infringements/types';

/** To post: notices the officer chose (or changed) to serve by post, oldest first; Mark posted. */
export default function PostingPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['posting'], refetchInterval: 4000, queryFn: async () => (await api<{ infringements: InfRow[] }>('GET', '/api/console/posting-queue')).infringements });
  const posted = useMutation({
    mutationFn: (number: string) => api('POST', `/api/console/infringements/${encodeURIComponent(number)}/posted`),
    onSuccess: () => toast('Marked posted.'),
    onError: (e: unknown) => toast((e as Error).message),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['posting'] }); void qc.invalidateQueries({ queryKey: ['inf'] }); },
  });
  const rows = q.data ?? [];
  return (
    <div className="mx-auto max-w-[1280px] p-3 sm:p-5" data-testid="page-posting">
      <Card title="Notices to post">
        <Muted small>Post the notice to the registered owner, then mark it posted. The time and who posted it go on the life cycle and the evidence package.</Muted>
        {q.error ? <p className="text-sm text-status-emergency">{(q.error as Error).message}</p> : null}
        {rows.length ? (
          <div className="mt-2 overflow-x-auto">
            <table className="data">
              <thead><tr><th>I-N</th><th>Plate</th><th>Offence</th><th>Issued</th><th>Officer</th><th>Why post</th><th /></tr></thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.number} data-post-row={x.number} className="[&>td]:align-middle">
                    <td className="whitespace-nowrap font-mono text-[13px]"><Link className="text-civic-secondary underline" to={`/infringements/${encodeURIComponent(x.number)}`}>{fmtIN(x.number)}</Link></td>
                    <td>{x.plate ? <Plate plate={x.plate} /> : '—'}</td>
                    <td className="font-mono">{x.offenceCode || '—'}</td>
                    <td className="whitespace-nowrap font-mono text-[13px]">{stamp(x.issuedAt)}</td>
                    <td className="font-mono">{x.officerNumber || '—'}</td>
                    <td className="text-[13px]">{x.service?.plannedMethod ? `Changed from ${SERVICE_LABEL[x.service.plannedMethod] ?? x.service.plannedMethod}: ${x.service.changeReason}` : 'Chosen at issue'}</td>
                    <td><Button data-testid="mark-posted" disabled={posted.isPending} onClick={() => posted.mutate(x.number)}>Mark posted</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Muted>{q.isLoading ? 'Loading…' : 'Nothing to post.'}</Muted>}
      </Card>
    </div>
  );
}
