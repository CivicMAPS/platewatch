import { useToast } from '../../components/ui';
import { useAlertAction, type Alert } from './alerts';

export type AlertButton = { key: string; label: string; short: string; look: 'ack' | 'ok' | 'danger'; go: () => void };

/**
 * What this member of staff can do with an open alert now: one set for the every-page banner and the
 * dashboard's Safety section, so both ask, send and audit the same. None for an alert not theirs.
 */
export function useAlertButtons(a: Alert): AlertButton[] {
  const act = useAlertAction(useToast());
  const run = (action: string, body?: unknown) => act.mutate({ id: a.id, action, body });
  if (!a.forMe) return [];
  if (a.kind !== 'code1') {
    if (a.status === 'active') return [{ key: 'acknowledge', label: 'ACKNOWLEDGE — REQUEST RADIO', short: 'Request radio', look: 'ack', go: () => run('acknowledge') }];
    if (a.status !== 'radio_requested') return [];
    return [
      { key: 'radio-ok', label: 'RADIO OK — OFFICER SAFE', short: 'Radio OK', look: 'ok', go: () => { const note = window.prompt('Radio response received. Note (optional):'); run('radio-ok', { note: note ?? '' }); } },
      { key: 'escalate', label: 'NO RESPONSE — CODE 1', short: 'Escalate', look: 'danger', go: () => { if (window.confirm('No radio response: escalate to a Code 1 for the whole branch?')) run('escalate', { note: 'No radio response' }); } },
    ];
  }
  return [
    ...(a.status === 'active' ? [{ key: 'acknowledge', label: 'ACKNOWLEDGE', short: 'Acknowledge', look: 'ack' as const, go: () => run('acknowledge') }] : []),
    { key: 'clear', label: 'CLEAR', short: 'Clear', look: 'ack', go: () => { const o = window.prompt('Clear this Code 1. Outcome (required):'); if (o) run('clear', { outcome: o }); } },
  ];
}
