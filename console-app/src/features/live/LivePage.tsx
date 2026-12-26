import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AuthImage, Card, MapLink, Muted, Pill, Plate, Table, Where, clock, stamp, type Fix } from '../../components/ui';
import { api, type Role } from '../../lib/api';
import { RESPONSE_LABEL, statusPill, type Alert, type HotEntry } from './alerts';
import { HANDSET_LABEL } from './alertModel';
import { softRecipients } from './recipients';

type Hit = { at: number; plate: string; officerNumber: string; response?: string | null; respondedBy?: string | null; note?: string | null; entry?: HotEntry | null; location?: Fix | null };
type AlertDetail = {
  alert: Alert;
  profile?: { entry?: HotEntry; history: { at: number; officerNumber: string; where?: string; response?: string; respondedBy?: string; note?: string }[]; knownLocations: { label: string; count: number; lastAt: number }[] } | null;
  recipients: { name: string; role: Role }[];
  receipts: { officerNumber: string; at: number }[];
  scanId?: string | null;
  trail: Fix[];
  events: { action: string; at: number; actor: string; role: string; note?: string | null }[];
};

/** Live history (officer safety), behind the dashboard's History, All and Open: every alert of the branch, hot-list hits, and the selected alert's detail. */
export default function LivePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const live = useQuery({
    queryKey: ['live'], refetchInterval: 4000,
    queryFn: async () => {
      const [a, h] = await Promise.all([api<{ alerts: Alert[] }>('GET', '/api/console/alerts?scope=all'), api<{ hits: Hit[] }>('GET', '/api/console/hits')]);
      return { alerts: a.alerts, hits: h.hits };
    },
  });
  const rows = live.data?.alerts ?? [];
  const hits = live.data?.hits ?? [];
  return (
    <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]" data-testid="page-live-history">
      <div className="grid content-start gap-3">
        <Link to="/live" className="justify-self-start text-sm font-semibold text-status-pending hover:underline" data-testid="to-dashboard">‹ Live map</Link>
        <Card title="Officer-safety alerts">
          <Muted small>Soft Code 1: the officer did not answer the hot-list pop-up in time. It goes to dispatch and the officer’s team supervisor (not on shift: every team supervisor on shift and the compliance lead). Acknowledge to request a radio response, then mark the officer safe or escalate to Code 1. Code 1: the whole branch, with the officer’s location.</Muted>
          {live.error ? <p className="text-sm text-status-emergency">{(live.error as Error).message}</p> : null}
          {rows.length ? (
            <div className="mt-2 overflow-x-auto">
              <table className="data">
                <thead><tr><th>Raised</th><th>Kind</th><th>Officer</th><th>Plate</th><th>Status</th></tr></thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.id} data-alert-row={a.id} className={`clickable ${id === a.id ? 'selected' : ''}`} onClick={() => navigate(`/live/${encodeURIComponent(a.id)}`)}>
                      <td className="font-mono text-[13px]">{stamp(a.raisedAt)}</td>
                      <td>{a.kind === 'code1' ? <Pill tone="code1">Code 1</Pill> : <Pill tone="alert">Soft Code 1</Pill>}</td>
                      <td className="font-mono">{a.officerNumber}</td>
                      <td>{a.hit ? <Plate plate={a.hit.plate} /> : '—'}</td>
                      <td><Pill tone={statusPill(a.status)[0]}>{statusPill(a.status)[1]}</Pill></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Muted>{live.isLoading ? 'Loading…' : 'No alerts.'}</Muted>}
        </Card>
        <Card title="Hot-list hits">
          <Table empty="No hits yet." heads={['When', 'Plate', 'Officer', 'Answer', 'Note', 'Where']} rows={hits.map((x) => [
            stamp(x.at), <Plate plate={x.plate} />, <span className="font-mono">{x.officerNumber}</span>,
            <>{x.response === 'code1' ? <Pill tone="code1">Code 1</Pill> : x.response === 'safe_clear' ? <Pill tone="active">SAFE &amp; CLEAR</Pill> : x.response === 'interaction' ? <Pill tone="alert">INTERACTION</Pill> : <Pill tone="alert">No answer yet</Pill>}
              {x.respondedBy && x.respondedBy !== x.officerNumber ? <span className="text-[13px]"> by {x.respondedBy}</span> : null}</>,
            x.note || '—', <span className="text-[13px]">{x.entry?.listName ?? ''} <MapLink l={x.location} /></span>,
          ])} />
        </Card>
      </div>
      <Card testId="alert-detail">{id ? <AlertDetailView id={id} /> : <Muted>Select an alert to see the officer’s location, the vehicle profile and the life cycle.</Muted>}</Card>
    </div>
  );
}

function AlertDetailView({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['alert', id], queryFn: () => api<AlertDetail>('GET', `/api/console/alerts/${encodeURIComponent(id)}`), refetchInterval: 4000 });
  if (q.error) return <p className="text-sm text-status-emergency">{(q.error as Error).message}</p>;
  if (!q.data) return <Muted>Loading…</Muted>;
  const d = q.data, a = d.alert, p = d.profile;
  const e: HotEntry = a.hit?.entry ?? p?.entry ?? {};
  const [tone, label] = statusPill(a.status);
  return (
    <div data-testid="alert-detail-body" data-alert={a.id}>
      <h2 className="mb-2.5 flex flex-wrap items-center gap-2 text-base font-bold">{a.kind === 'code1' ? 'Code 1' : 'Soft Code 1'} {a.hit ? <Plate plate={a.hit.plate} /> : null}</h2>
      <div className="flex flex-wrap gap-2"><Pill tone={tone}>{label}</Pill>{e.riskLevel ? <Pill tone="alert">Risk {e.riskLevel}</Pill> : null}{a.handsetStatus ? <Pill tone="alert">{HANDSET_LABEL[a.handsetStatus]}</Pill> : null}</div>
      {e.alertMessage ? <div className="mt-2.5 rounded-lg border border-[var(--status-alert-border)] bg-[var(--status-alert-bg)] px-3 py-2.5 text-sm font-bold text-[var(--status-alert-strong)]">{e.alertMessage}</div> : null}
      <dl className="kv mt-2.5">
        <dt>Officer</dt><dd>{a.officerName ? `${a.officerName} ` : ''}<span className="font-mono">{a.officerNumber}</span>{a.team ? ` · team ${a.team}` : ''} · branch {a.branch}</dd>
        <dt>Raised</dt><dd><span className="font-mono">{stamp(a.raisedAt)}</span> · {(a.cause ?? '').replace(/_/g, ' ')} · by {a.raisedBy}</dd>
        <dt>Location</dt><dd><Where l={a.location} /> <MapLink l={a.location} />{a.location?.at ? ` · ${clock(a.location.at)}` : ''}</dd>
        <dt>Recipients</dt><dd data-testid="alert-recipients">{a.kind === 'code1' ? `Whole branch ${a.branch}` : softRecipients(a.recipients, d.recipients)}</dd>
        <dt>Vehicle</dt><dd>{[e.make, e.type, e.colour].filter(Boolean).join(' · ') || '—'}</dd>
        {e.reportedBy ? <><dt>Listed by</dt><dd className="font-mono" data-testid="hit-reported-by">{e.reportedBy.toUpperCase()}</dd></> : null}
        <dt>Registered owner</dt><dd>{e.ownerDescription || (e.reportedBy ? 'Held by the reporting council' : '—')}</dd>
        {a.acknowledgedBy ? <><dt>Acknowledged</dt><dd>{a.acknowledgedBy} · {stamp(a.acknowledgedAt)}</dd></> : null}
        {a.outcome ? <><dt>Outcome</dt><dd>{a.outcome}</dd></> : null}
        {a.escalatedTo ? <><dt>Escalated to</dt><dd className="font-mono">{a.escalatedTo}</dd></> : null}
        {d.receipts.length ? <><dt>Alarm received</dt><dd>{d.receipts.map((r) => `${r.officerNumber} ${clock(r.at)}`).join(' · ')}</dd></> : null}
      </dl>
      {d.scanId ? <div className="thumbs mt-3"><AuthImage path={`/api/console/evidence/${encodeURIComponent(d.scanId)}`} caption="Evidence at the hit" /></div> : null}
      {d.trail.length > 1 ? <>
        <h3 className="mb-2 mt-3.5 text-[15px] font-bold">Location trail</h3>
        <ul className="timeline text-[13px]">{d.trail.slice(0, 12).map((t, i) => <li key={i}><span className="font-mono">{t.at ? clock(t.at) : ''}</span> · <Where l={t} /> <MapLink l={t} /></li>)}</ul>
      </> : null}
      <h3 className="mb-2 mt-3.5 text-[15px] font-bold">Life cycle</h3>
      <ul className="timeline" data-testid="life-cycle">{d.events.map((x, i) => <li key={i}><strong>{x.action.replace(/_/g, ' ')}</strong> · {stamp(x.at)} · {x.actor} ({x.role}){x.note ? ` — ${x.note}` : ''}</li>)}</ul>
      {p ? <>
        <h3 className="mb-2 mt-3.5 text-[15px] font-bold">Hot-list match history ({p.history.length})</h3>
        <ul className="timeline text-[13px]">{p.history.slice(0, 15).map((x, i) => <li key={i}><span className="font-mono">{stamp(x.at)}</span> · officer {x.officerNumber}{x.where ? ` · ${x.where}` : ''} · {x.response ? RESPONSE_LABEL[x.response] ?? x.response : 'no answer'}{x.respondedBy && x.respondedBy !== x.officerNumber ? ` by ${x.respondedBy}` : ''}{x.note ? ` — ${x.note}` : ''}</li>)}</ul>
        <h3 className="mb-2 mt-3.5 text-[15px] font-bold">Known locations</h3>
        <ul className="timeline text-[13px]">{p.knownLocations.map((x, i) => <li key={i}>{x.label} · {x.count}× · last {stamp(x.lastAt)}</li>)}</ul>
      </> : null}
    </div>
  );
}
