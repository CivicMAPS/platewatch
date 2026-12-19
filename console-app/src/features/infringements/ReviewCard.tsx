import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button, inputClass } from '../../components/form';
import { Pill, fmtIN, stamp, useToast } from '../../components/ui';
import { isManager, useAuth } from '../auth/auth-context';
import { api } from '../../lib/api';
import { GROUNDS_LABEL } from './labels';
import type { ReviewRequest } from './types';

/** A customer's review request; a supervisor closes it with an outcome. Used on a notice and on Review requests. */
export default function ReviewCard({ r }: { r: ReviewRequest }) {
  const { auth } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const [outcome, setOutcome] = useState('');
  const close = useMutation({
    mutationFn: () => api('POST', `/api/console/review-requests/${encodeURIComponent(r.id)}/close`, { outcome }),
    onSuccess: () => toast('Review request closed.'), onError: (e) => toast((e as Error).message),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['reviews'] }); void qc.invalidateQueries({ queryKey: ['inf'] }); },
  });
  return (
    <div className="rounded-lg border border-civic-neutral-200 bg-civic-surface p-4" data-testid="review-card" data-review={r.id}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <strong className="font-mono">{r.reference}</strong>
        {r.status === 'submitted' ? <Pill tone="pending">Open</Pill> : <Pill tone="inactive">Closed</Pill>}
        <Link className="font-mono text-[13px] text-civic-secondary underline" to={`/infringements/${encodeURIComponent(r.number)}`}>{fmtIN(r.number)}</Link>
      </div>
      <dl className="kv">
        <dt>Grounds</dt><dd>{GROUNDS_LABEL[r.grounds] ?? r.grounds}</dd>
        <dt>Explanation</dt><dd className="whitespace-pre-wrap">{r.explanation}</dd>
        <dt>From</dt><dd>{r.name} · {r.email}{r.phone ? ` · ${r.phone}` : ''}</dd>
        <dt>Received</dt><dd className="font-mono">{stamp(r.createdAt)}</dd>
        {r.closedAt ? <><dt>Closed</dt><dd>{stamp(r.closedAt)} · {r.closedBy} — {r.outcome}</dd></> : null}
      </dl>
      {r.status === 'submitted' && isManager(auth) ? (
        <div className="mt-2">
          <label className="block text-[13px] font-semibold text-civic-neutral-700">Outcome
            <textarea rows={2} className={`${inputClass} mt-1`} value={outcome} onChange={(e) => setOutcome(e.target.value)} placeholder="Outcome, e.g. Withdrawn: signs obscured / Upheld: notice stands" />
          </label>
          <Button kind="primary" className="mt-1.5" data-testid="close-review" disabled={close.isPending || !outcome.trim()} onClick={() => close.mutate()}>Close request</Button>
        </div>
      ) : null}
    </div>
  );
}
