import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import type { Fix, Tone } from '../../components/ui';
import { ALERTS_POLL } from './alertsPolling';

/** Officer-safety alerts (S3 3b), as /api/console/alerts returns them. */
export type Alert = {
  id: string; kind: 'code1' | 'soft_code1'; status: string; forMe?: boolean;
  raisedAt: number; raisedBy?: string; cause?: string; acknowledgedAt?: number | null; acknowledgedBy?: string | null;
  officerResponse?: string | null; officerName?: string | null; officerNumber: string; team?: string | null; branch?: string;
  location?: Fix | null; outcome?: string | null; escalatedTo?: string | null; recipients?: { roles?: string[]; fallback?: boolean; uncovered?: boolean; reason?: string } | null;
  hit?: { plate: string; entry?: HotEntry | null } | null;
};
export type HotEntry = { riskLevel?: string; alertMessage?: string; make?: string; type?: string; colour?: string; ownerDescription?: string; listName?: string };

export const ALERT_STATUS: Record<string, [Tone, string]> = {
  active: ['alert', 'Active'], radio_requested: ['alert', 'Radio response requested'], resolved: ['active', 'Resolved — officer OK'],
  escalated: ['inactive', 'Escalated to Code 1'], acknowledged: ['alert', 'Acknowledged'], cleared: ['active', 'Cleared'], cancelled: ['inactive', 'Cancelled'],
};
/** The officer's answer on the hot-list pop-up (Dismiss sends safe_clear; Confirmed sends interaction). */
export const RESPONSE_LABEL: Record<string, string> = { safe_clear: 'SAFE & CLEAR', interaction: 'INTERACTION', code1: 'CODE 1' };
export const OPEN = new Set(['active', 'radio_requested', 'acknowledged']);
export const statusPill = (s: string): [Tone, string] => ALERT_STATUS[s] ?? ['inactive', s];

/** Alerts for this member of staff (banners and siren), polled as ALERTS_POLL says. */
export const useMyAlerts = () => useQuery({ queryKey: ['alerts'], queryFn: async () => (await api<{ alerts: Alert[] }>('GET', '/api/console/alerts')).alerts, ...ALERTS_POLL });

/** Acknowledge, radio OK, escalate, clear: then every alert view refreshes. */
export function useAlertAction(toast: (m: string) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: string; body?: unknown }) =>
      api<{ status: string }>('POST', `/api/console/alerts/${encodeURIComponent(id)}/${action}`, body ?? {}),
    onSuccess: (r) => toast(`Done: ${r.status.replace(/_/g, ' ')}`),
    onError: (e) => toast((e as Error).message),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['alerts'] }); void qc.invalidateQueries({ queryKey: ['alert'] }); void qc.invalidateQueries({ queryKey: ['live'] }); void qc.invalidateQueries({ queryKey: ['summary'] }); },
  });
}
