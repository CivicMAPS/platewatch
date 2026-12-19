import { useQuery } from '@tanstack/react-query';
import { Card, Muted } from '../../components/ui';
import { api } from '../../lib/api';
import ReviewCard from '../infringements/ReviewCard';
import type { ReviewRequest } from '../infringements/types';

/** Review requests sent by customers from the public notice look-up, open first. */
export default function ReviewsPage() {
  const q = useQuery({ queryKey: ['reviews'], refetchInterval: 4000, queryFn: async () => (await api<{ reviews: ReviewRequest[] }>('GET', '/api/console/review-requests')).reviews });
  const rows = q.data ?? [];
  const open = rows.filter((r) => r.status === 'submitted').length;
  return (
    <div className="mx-auto max-w-[960px] p-3 sm:p-5" data-testid="page-reviews">
      <Card title={`Review requests${open ? ` · ${open} open` : ''}`}>
        <Muted small>Sent by customers from the public notice look-up. Closing a request records the outcome on the notice; write to the customer with the decision.</Muted>
        {q.error ? <p className="text-sm text-status-emergency">{(q.error as Error).message}</p> : null}
        {rows.length ? <div className="mt-2 grid gap-3">{rows.map((r) => <ReviewCard key={r.id} r={r} />)}</div> : <Muted>{q.isLoading ? 'Loading…' : 'No review requests.'}</Muted>}
      </Card>
    </div>
  );
}
