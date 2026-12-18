import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MapLink, Pill, Plate, Where, elapsed, stamp, useToast } from '../../components/ui';
import { OPEN, RESPONSE_LABEL, useAlertAction, useMyAlerts, type Alert } from './alerts';
import { useSiren } from './useSiren';

/**
 * Banners (S3 3b shape) on every page: Code 1 red, always above; soft Code 1 amber, only for its
 * recipients (dispatch and the designated supervisors / compliance lead). Each stays until its
 * life cycle closes. The siren sounds while one of them waits for this console.
 */
export default function Banners() {
  const { data } = useMyAlerts();
  const open = (data ?? []).filter((a) => OPEN.has(a.status) && a.forMe)
    .sort((x, y) => (x.kind === y.kind ? y.raisedAt - x.raisedAt : x.kind === 'code1' ? -1 : 1));
  useSiren(data ?? []);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!open.length) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [open.length]);
  if (!open.length) return null;
  return (
    <div className="mx-auto grid w-full max-w-[1280px] gap-2 px-3 pt-2.5 sm:px-5" aria-live="assertive" data-testid="banners">
      {open.map((a) => <Banner key={a.id} a={a} now={now} />)}
    </div>
  );
}

function Banner({ a, now }: { a: Alert; now: number }) {
  const toast = useToast();
  const act = useAlertAction(toast);
  const navigate = useNavigate();
  const code1 = a.kind === 'code1';
  const run = (action: string, body?: unknown) => act.mutate({ id: a.id, action, body });
  const since = a.status === 'radio_requested' ? a.acknowledgedAt ?? a.raisedAt : a.raisedAt;
  return (
    <div className={`hot-banner ${code1 ? 'code1' : ''}`} role="alert" data-alert={a.id} data-kind={a.kind} data-status={a.status}>
      <span className="beacon" aria-hidden="true" />
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="label">{code1 ? 'CODE 1' : 'SOFT CODE 1 · HOT LIST'}</span>
          {a.hit ? <Plate plate={a.hit.plate} /> : null}
          {a.hit?.entry?.riskLevel ? <Pill tone="alert">Risk {a.hit.entry.riskLevel}</Pill> : null}
          {a.status === 'radio_requested' ? <Pill tone="alert">Radio requested by {a.acknowledgedBy}</Pill> : a.acknowledgedBy ? <Pill tone="active">Ack {a.acknowledgedBy}</Pill> : null}
          {a.officerResponse ? <Pill tone="active">Officer answered {RESPONSE_LABEL[a.officerResponse] ?? a.officerResponse}</Pill> : null}
        </div>
        <div className="meta">
          {a.officerName ? `${a.officerName} · ` : 'Officer '}{a.officerNumber}{a.team ? ` · team ${a.team}` : ''} · <Where l={a.location} /> <MapLink l={a.location} inherit /> · {stamp(a.raisedAt)}
        </div>
      </div>
      <span className="timer">{elapsed(since, now)}</span>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="act" onClick={() => navigate(`/live/${encodeURIComponent(a.id)}`)}>Open</button>
        {!code1 && a.status === 'active' ? <button type="button" className="act ack" onClick={() => run('acknowledge')}>ACKNOWLEDGE — REQUEST RADIO</button> : null}
        {!code1 && a.status === 'radio_requested' ? <>
          <button type="button" className="act ok" onClick={() => { const note = window.prompt('Radio response received. Note (optional):'); run('radio-ok', { note: note ?? '' }); }}>RADIO OK — OFFICER SAFE</button>
          <button type="button" className="act danger" onClick={() => { if (window.confirm('No radio response: escalate to a Code 1 for the whole branch?')) run('escalate', { note: 'No radio response' }); }}>NO RESPONSE — CODE 1</button>
        </> : null}
        {code1 && a.status === 'active' ? <button type="button" className="act ack" onClick={() => run('acknowledge')}>ACKNOWLEDGE</button> : null}
        {code1 ? <button type="button" className="act ack" onClick={() => { const o = window.prompt('Clear this Code 1. Outcome (required):'); if (o) run('clear', { outcome: o }); }}>CLEAR</button> : null}
      </div>
    </div>
  );
}
