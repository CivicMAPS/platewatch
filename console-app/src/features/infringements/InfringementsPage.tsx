import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button, inputClass } from '../../components/form';
import { AuthImage, Card, MapLink, Muted, Pill, Plate, Table, fmtIN, stamp, useToast } from '../../components/ui';
import { api, authHeaders, loadAuth } from '../../lib/api';
import { isManager, useAuth } from '../auth/auth-context';
import { CASE_CLASS, PHOTO_ROLE, SERVICE_LABEL, VARIANT_LABEL, VOID_LABEL, infPill, money } from './labels';
import ReviewCard from './ReviewCard';
import type { InfDetail, InfRow } from './types';

/** Infringements: the list, and the selected notice's detail at /infringements/:number. */
export default function InfringementsPage() {
  const { number } = useParams();
  const navigate = useNavigate();
  // ?today=1: the day's notices, as the dashboard's Infringements today tile counts them.
  const today = useSearchParams()[0].get('today') === '1';
  const suffix = today ? '?today=1' : '';
  const list = useQuery({ queryKey: ['inf', 'list', today], refetchInterval: 4000, queryFn: () => api<{ infringements: InfRow[]; warnings?: number }>('GET', `/api/console/infringements${suffix}`) });
  const rows = list.data?.infringements ?? [];
  const warnings = list.data?.warnings ?? 0;
  return (
    <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]" data-testid="page-infringements">
      <Card title="Infringements">
        <Muted small>Numbers are generated and signed on the officer’s handset; this server only verifies and accepts them. A void with a reissue needs no approval; a void without one needs a supervisor.</Muted>
        {today && list.data ? (
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm" data-testid="inf-today">
            <strong>Issued today: {rows.length}</strong>
            {warnings ? <span>· {warnings} official warning{warnings === 1 ? '' : 's'}, in <Link className="font-semibold underline" to="/sightings?today=1">Sightings</Link></span> : null}
            <Link className="font-semibold text-status-pending hover:underline" to="/infringements">Show all</Link>
          </p>
        ) : null}
        {list.error ? <p className="text-sm text-status-emergency">{(list.error as Error).message}</p> : null}
        {rows.length ? (
          <div className="mt-2 overflow-x-auto">
            <table className="data">
              <thead><tr><th>I-N</th><th>Plate</th><th>Offence</th><th>Status</th><th>Issued</th></tr></thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.number} data-inf-row={x.number} className={`clickable ${number === x.number ? 'selected' : ''}`} onClick={() => navigate(`/infringements/${encodeURIComponent(x.number)}${suffix}`)}>
                    <td className="whitespace-nowrap font-mono text-[13px]">{fmtIN(x.number)}</td><td>{x.plate ? <Plate plate={x.plate} /> : '—'}</td>
                    <td className="font-mono">{x.offenceCode || '—'}</td><td><Pill tone={infPill(x.status)[0]}>{infPill(x.status)[1]}</Pill></td>
                    <td className="whitespace-nowrap font-mono text-[13px]">{stamp(x.issuedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Muted>{list.isLoading ? 'Loading…' : today ? 'None today.' : 'No infringements yet.'}</Muted>}
      </Card>
      <Card testId="inf-detail">{number ? <InfDetailView number={number} /> : <Muted>Select an infringement.</Muted>}</Card>
    </div>
  );
}

function InfDetailView({ number }: { number: string }) {
  const { auth } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const q = useQuery({ queryKey: ['inf', 'detail', number], queryFn: () => api<InfDetail>('GET', `/api/console/infringements/${encodeURIComponent(number)}`) });
  const done = (msg: string) => ({ onSuccess: () => toast(msg), onError: (e: unknown) => toast((e as Error).message), onSettled: () => { void qc.invalidateQueries({ queryKey: ['inf'] }); void qc.invalidateQueries({ queryKey: ['summary'] }); } });
  const voidDecision = useMutation({ mutationFn: (approve: boolean) => api('POST', `/api/console/infringements/${encodeURIComponent(number)}/void-decision`, { approve, note }), ...done('Void decision recorded.') });
  const classify = useMutation({ mutationFn: (b: { caseClass: string; reason: string }) => api('POST', `/api/console/infringements/${encodeURIComponent(number)}/case-class`, b), ...done('Classed.') });
  const pay = useMutation({ mutationFn: () => api('POST', `/api/console/infringements/${encodeURIComponent(number)}/payment`), ...done('Payment recorded.') });
  if (q.error) return <p className="text-sm text-status-emergency">{(q.error as Error).message}</p>;
  if (!q.data) return <Muted>Loading…</Muted>;
  const d = q.data, x = d.infringement, sup = isManager(auth), s = d.service;
  const [tone, label] = infPill(x.status);
  const askClass = (caseClass: string) => {
    const reason = window.prompt(`Class ${x.number} as ${CASE_CLASS[caseClass]}. Reason (required):`);
    if (reason && reason.trim()) classify.mutate({ caseClass, reason });
  };
  return (
    <div data-testid="inf-detail-body" data-number={x.number}>
      <h2 className="mb-2.5 font-mono text-base font-bold">{fmtIN(x.number)}</h2>
      <div className="flex flex-wrap gap-2"><Pill tone={tone}>{label}</Pill>{x.plate ? <Plate plate={x.plate} /> : null}</div>
      <dl className="kv mt-2.5">
        <dt>Offence</dt><dd className="font-mono">{x.offenceCode || '—'}</dd>
        <dt>Internal (analytics only)</dt><dd>{x.offenceCode === '702' ? `${VARIANT_LABEL[x.internalVariant ?? ''] ?? ''} · ${x.variantSource ?? ''}${x.shortfallMinutes !== null && x.shortfallMinutes !== undefined ? ` · shortfall ${x.shortfallMinutes} min` : ''}` : '—'}</dd>
        <dt>Time from</dt><dd className="font-mono">{stamp(x.timeFrom)}</dd>
        <dt>Offence time</dt><dd className="font-mono">{x.offenceAt ? stamp(x.offenceAt) : 'not recorded (issued before 15/12/2026)'}</dd>
        <dt>Time to</dt><dd className="font-mono">{x.timeTo ? stamp(x.timeTo) : 'not applicable'}</dd>
        <dt>Issued</dt><dd className="font-mono">{stamp(x.issuedAt)}</dd>
        <dt>Officer</dt><dd className="font-mono">{x.officerNumber}</dd>
        <dt>Class</dt><dd data-testid="case-class">{CASE_CLASS[x.caseClass] ?? CASE_CLASS.unknown}</dd>
        <dt>Location</dt><dd>{x.location ? `${x.location.street}, ${x.location.fromStreet} – ${x.location.toStreet} (${x.location.side})${x.location.displayId ? ` · ${x.location.displayId}` : ''}` : '—'}</dd>
        <dt>Vehicle</dt><dd>{x.vehicle ? [x.vehicle.registrationState, x.vehicle.registrationType, x.vehicle.make, x.vehicle.type, x.vehicle.colour].filter(Boolean).join(' · ') : '—'}</dd>
        <dt>Notes</dt><dd>{x.notes || '—'}</dd>
        <dt>Service</dt><dd>{s ? <>
          {SERVICE_LABEL[s.method] ?? s.method} · {stamp(s.servedAt)}{s.prints ? ` · printed ${s.prints}×` : ''}
          {s.plannedMethod ? ` · changed from ${SERVICE_LABEL[s.plannedMethod]}: ${s.changeReason}` : ''}{s.driverDescription ? ` · driver: ${s.driverDescription}` : ''}
          {s.location ? <> · <MapLink l={s.location} /></> : null}
          {s.method === 'post' ? (s.postedAt ? ` · posted ${stamp(s.postedAt)} by ${s.postedBy}` : ' · not posted yet') : ''}
        </> : 'Not recorded yet'}</dd>
        {x.evidenceOverride ? <><dt>Evidence override</dt><dd>{x.evidenceOverride.reason}</dd></> : null}
        {x.rejection ? <><dt>Rejected</dt><dd>{x.rejection.message} ({x.rejection.code}) — the signed statements are kept in the device's chain; the number is not valid.</dd></> : null}
        {x.reissueOf ? <><dt>Reissue of</dt><dd className="font-mono">{fmtIN(x.reissueOf)}</dd></> : null}
        {x.reissuedBy ? <><dt>Replaced by</dt><dd className="font-mono">{fmtIN(x.reissuedBy)}</dd></> : null}
        {x.voidRequest ? <><dt>Void request</dt><dd>{VOID_LABEL[x.voidRequest.reason] ?? x.voidRequest.reason}{x.voidRequest.note ? ` — ${x.voidRequest.note}` : ''}{x.voidRequest.decision ? ` · ${x.voidRequest.decision} by ${x.voidRequest.decidedBy}` : ''}</dd></> : null}
      </dl>
      {d.evidence.length ? <div className="thumbs mt-3">{d.evidence.map((e, i) => {
        const hash = `SHA-256 ${e.sha256.slice(0, 12)}…`;
        if (e.role === 'payment_ticket') return <div key={i} className="text-[13px]"><strong>Ticket photo · held on handset</strong><p className="font-mono" title={e.sha256}>{hash}</p></div>;
        const l = e.role === 'first_sighting' ? 'First sighting' : 'This scan';
        return e.uploaded ? <AuthImage key={i} path={`/api/console/evidence/${encodeURIComponent(e.scanId)}`} caption={`${l} · ${hash}`} />
          : <div key={i} className="text-[13px]"><strong>{l} · photo not uploaded</strong><p className="font-mono" title={e.sha256}>{hash}</p></div>;
      })}</div> : null}
      {s?.affixPhoto ? <>
        <H3>Notice on the windscreen</H3>
        <div className="thumbs">{s.affixPhoto.uploaded
          ? <AuthImage path={`/api/console/infringements/${encodeURIComponent(x.number)}/photos/${encodeURIComponent(s.affixPhoto.id)}`} caption={`Affixed · ${stamp(s.affixPhoto.capturedAt)}${s.affixPhoto.timeSource === 'shutter' ? '' : ' (added)'} · SHA-256 ${s.affixPhoto.sha256.slice(0, 12)}…`} />
          : <div className="text-[13px]"><strong>Photo of the affixed notice · not uploaded yet</strong><p className="font-mono">SHA-256 {s.affixPhoto.sha256.slice(0, 12)}…</p></div>}</div>
      </> : null}
      {d.photos?.length ? <>
        <H3>Photos added at issue</H3>
        <div className="thumbs">{d.photos.map((p) => {
          const l = `${PHOTO_ROLE[p.role] ?? p.role} · ${p.source === 'upload' ? 'uploaded' : 'camera'} · ${stamp(p.capturedAt)}${p.timeSource === 'shutter' ? '' : ' (added)'}`;
          const where = p.location ? ` · ${p.location.lat.toFixed(6)}, ${p.location.lng.toFixed(6)} ±${p.location.accuracyM} m` : '';
          const hash = `SHA-256 ${p.sha256.slice(0, 12)}…`;
          return p.uploaded ? <AuthImage key={p.id} path={`/api/console/infringements/${encodeURIComponent(x.number)}/photos/${encodeURIComponent(p.id)}`} caption={`${l}${where} · ${hash}`} />
            : <div key={p.id} className="text-[13px]"><strong>{l} · not uploaded yet</strong><p className="font-mono" title={p.sha256}>{hash}</p></div>;
        })}</div>
      </> : null}
      {/* Review R07: a notice from before case classes is acted on only once a supervisor classes it. */}
      {(x.caseClass === 'legacy' || (x.caseClass === 'unknown' && !auth?.testIssues)) && sup && ['issued', 'void_requested', 'paid'].includes(x.status) ? (
        <Panel title="Class this notice">
          <p className="text-[13px]">{x.caseClass === 'legacy'
            ? 'Issued before notice classes were kept. Check it, then class it: operational notices are posted and counted; unknown ones are never acted on.'
            : 'Of unknown class on a live server (e.g. issued by an older server version). Check it, then class it operational if it is a real notice.'}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button data-testid="class-operational" onClick={() => askClass('operational')}>Operational</Button>
            {x.caseClass === 'legacy' ? <Button data-testid="class-unknown" onClick={() => askClass('unknown')}>Unknown — never act on it</Button> : null}
          </div>
        </Panel>
      ) : null}
      {x.status === 'void_requested' && sup ? (
        <Panel title="Void decision">
          <label className="block text-[13px] font-semibold text-civic-neutral-700">Note<textarea rows={2} className={`${inputClass} mt-1`} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button kind="primary" data-testid="void-approve" onClick={() => voidDecision.mutate(true)}>Approve void</Button>
            <Button data-testid="void-reject" onClick={() => voidDecision.mutate(false)}>Reject — keep in force</Button>
          </div>
        </Panel>
      ) : null}
      {x.status === 'void_requested' && !sup ? <div className="mt-3 rounded-lg border border-[var(--status-pending-border)] bg-[var(--status-pending-bg)] px-3 py-2.5 text-sm text-[var(--status-pending-strong)]">Awaiting a supervisor’s void decision.</div> : null}
      {/* Review R08: a simulated payment, for a test notice on a server in test issue mode only. */}
      {x.status === 'issued' && x.caseClass === 'test' && auth?.testIssues ? <div className="mt-3"><Button data-testid="simulate-payment" onClick={() => pay.mutate()}>Record payment (simulated, test notice)</Button></div> : null}
      {x.issuedAt ? <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button kind="primary" data-testid="evidence-package" onClick={() => void downloadPackage(x.number).catch((e: Error) => toast(`Evidence package not built: ${e.message}`))}>Evidence package (A4 PDF)</Button>
        <span className="text-[13px] text-civic-neutral-600">Built now from everything the backend holds, for a review or a court hearing.</span>
      </div> : null}
      {d.reviewRequests?.length ? <><H3>Review requests (customer)</H3><div className="grid gap-3">{d.reviewRequests.map((r) => <ReviewCard key={r.id} r={r} />)}</div></> : null}
      {d.onlinePayments?.length ? <><H3>Online payments</H3><Table heads={['Amount', 'Status', 'Started', 'Settled', 'Note']} rows={d.onlinePayments.map((p) => [money(p.amountCents), `${p.status}${p.livemode ? '' : ' (test)'}`, stamp(p.createdAt), stamp(p.settledAt), p.problem || ''])} /></> : null}
      <H3>Life cycle</H3>
      <ul className="timeline" data-testid="inf-life-cycle">{d.events.map((e, i) => <li key={i}><strong>{e.action.replace(/_/g, ' ')}</strong> · {stamp(e.at)} · {e.actor} ({e.actor_role}){e.reason ? ` — ${VOID_LABEL[e.reason] ?? e.reason}` : ''}</li>)}</ul>
      <H3>Signed statements</H3>
      <ul className="timeline text-[13px]">{d.statements.map((st, i) => <li key={i}><strong>{st.type}</strong> · <span className="font-mono">{st.hash.slice(0, 16)}… ← {st.prevHash.slice(0, 16)}…</span> · received {stamp(st.receivedAt)}</li>)}</ul>
    </div>
  );
}

const H3 = ({ children }: { children: React.ReactNode }) => <h3 className="mb-2 mt-3.5 text-[15px] font-bold">{children}</h3>;
const Panel = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="mt-3 rounded-lg border border-civic-neutral-200 p-4"><h3 className="mb-2 text-[15px] font-bold">{title}</h3>{children}</div>
);

/** The A4 evidence package, rebuilt by the backend on each download (with the sign-in's own headers). */
async function downloadPackage(number: string) {
  const res = await fetch(`/api/console/infringements/${encodeURIComponent(number)}/package.pdf`, { headers: authHeaders(loadAuth()) });
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message || `HTTP ${res.status}`);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url; a.download = `infringement-${number}.pdf`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
