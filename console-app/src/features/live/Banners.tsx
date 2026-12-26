import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MapLink, Pill, Plate, Where, clock, elapsed, stamp } from '../../components/ui';
import { OPEN, RESPONSE_LABEL, useMyAlerts, type Alert } from './alerts';
import { HANDSET_LABEL } from './alertModel';
import { useAlertButtons } from './useAlertButtons';
import { useSiren } from './useSiren';
import { siren } from './sirenAudio';
import { feedHealth } from './feedHealth';

/**
 * Banners (S3 3b shape) on every page: Code 1 red, always above; soft Code 1 amber, only for its
 * recipients (dispatch and the designated supervisors / compliance lead). Each stays until its
 * life cycle closes. The siren sounds while one of them waits for this console.
 *
 * `inPage`: the page is showing these same alerts itself (the dashboard's Safety section, owner
 * 22/12/2026: no repeats), so only the feed and sound warnings and the siren stay here.
 */
export default function Banners({ inPage = false }: { inPage?: boolean }) {
  const q = useMyAlerts();
  const { data } = q;
  const open = (data ?? []).filter((a) => OPEN.has(a.status) && a.forMe)
    .sort((x, y) => (x.kind === y.kind ? y.raisedAt - x.raisedAt : x.kind === 'code1' ? -1 : 1));
  const silent = useSiren(data ?? []);
  const [now, setNow] = useState(Date.now());
  const [startedAt] = useState(Date.now());
  // Ticks every second with an alert on screen (elapsed times), otherwise every 5 s for the feed check.
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), open.length ? 1000 : 5000); return () => clearInterval(t); }, [open.length]);
  const health = feedHealth({ now, updatedAt: q.dataUpdatedAt, failing: q.isError, startedAt });
  if ((!open.length || inPage) && health.state === 'ok' && !silent) return null;
  return (
    <div className="mx-auto grid w-full max-w-[1280px] gap-2 px-3 pt-2.5 sm:px-5" aria-live="assertive" data-testid="banners">
      {health.state !== 'ok' ? (
        <div role="alert" className="rounded-lg border border-status-emergency bg-status-emergency/10 px-4 py-2 text-sm font-bold text-status-emergency" data-testid="alert-feed-status" data-state={health.state}>
          {health.since ? `Alerts not updating since ${clock(health.since)}` : 'Alerts not loaded yet'}: new Code 1 and soft Code 1 alerts may not show or sound here.
          {' '}Check the connection and keep the radio monitored.{open.length ? ' Alerts below are as last known.' : ''}
        </div>
      ) : null}
      {silent ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-emergency bg-status-emergency/10 px-4 py-2 text-sm font-bold text-status-emergency" data-testid="sound-off">
          Sound is off: a Code 1 will be silent here.
          <button type="button" className="rounded-md bg-status-emergency px-3 py-1.5 text-white" onClick={() => void siren.unlock()}>Turn sound on</button>
        </div>
      ) : null}
      {inPage ? null : open.map((a) => <Banner key={a.id} a={a} now={now} />)}
    </div>
  );
}

function Banner({ a, now }: { a: Alert; now: number }) {
  const buttons = useAlertButtons(a);
  const navigate = useNavigate();
  const code1 = a.kind === 'code1';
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
          {a.handsetStatus ? <Pill tone="alert">{HANDSET_LABEL[a.handsetStatus]}</Pill> : null}
          {a.officerResponse ? <Pill tone="active">Officer answered {RESPONSE_LABEL[a.officerResponse] ?? a.officerResponse}</Pill> : null}
        </div>
        <div className="meta">
          {a.officerName ? `${a.officerName} · ` : 'Officer '}{a.officerNumber}{a.team ? ` · team ${a.team}` : ''} · <Where l={a.location} /> <MapLink l={a.location} inherit /> · {stamp(a.raisedAt)}
        </div>
      </div>
      <span className="timer">{elapsed(since, now)}</span>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="act" onClick={() => navigate(`/live/${encodeURIComponent(a.id)}`)}>Open</button>
        {buttons.map((b) => <button key={b.key} type="button" className={`act ${b.look}`} onClick={b.go}>{b.label}</button>)}
      </div>
    </div>
  );
}
