/**
 * What the officer's own Code 1 bar says (owner, 26/12/2026, after the CivicMAPS-preview original):
 * one line under "Code 1 active" that reads at a glance, and the card a tap opens. One bar at a time:
 * the Code 1 raised here, else one raised for the officer, else an earlier one that may still be open.
 */
import type { LiveAlert } from './host';

export interface Code1BarInput {
  own: { id: string; raisedAt: number; status: string; cancelRequested?: string; cancelRefused?: boolean; unknownHandset?: boolean } | null;
  /** The host's copy of `own`, once a poll has brought it. */
  ownLive?: Pick<LiveAlert, 'acknowledgedBy'> | undefined;
  escalated: (Pick<LiveAlert, 'id' | 'raisedAt' | 'status' | 'acknowledgedBy'> & Partial<Pick<LiveAlert, 'cause'>>)[];
  earlier: { id: string }[];
}

export interface Code1Bar {
  kind: 'own' | 'escalated' | 'earlier';
  id: string;
  status: string;
  title: string;
  /** The bar's line: never cut short, it wraps to a second line on a narrow phone. */
  line: string;
  /** The card's second line. */
  detail: string;
  /** Null when the time it was raised is not known. */
  since: number | null;
  acknowledged: boolean;
  canCancel: boolean;
}

const ACTIVE = 'Code 1 active';
const ACKNOWLEDGED = 'Dispatch acknowledged';
const SHARING = 'Sharing your location';
/** What the server calls a Code 1 that came over the Duress Alarm link. */
export const FROM_DURESS_ALARM = 'duress_alarm';

export function code1Bar({ own, ownLive, escalated, earlier }: Code1BarInput): Code1Bar | null {
  if (own) {
    const acknowledged = own.status === 'sent' && !!ownLive?.acknowledgedBy;
    const [line, detail] = own.cancelRequested
      ? ['Cancelling', 'Waiting for dispatch to confirm']
      : acknowledged
        ? [ACKNOWLEDGED, SHARING]
        : own.status === 'sent'
          ? ['Sent to dispatch', SHARING]
          : own.status === 'unavailable'
            ? ['Not sent: press radio duress', 'No connection to dispatch on this device']
            : own.unknownHandset
              ? ['Not sent: press radio duress', 'This handset is not registered with a council']
              : ['Sending: press radio duress', 'Trying again every 10 s'];
    const shown = own.cancelRefused && !own.cancelRequested ? 'Not cancelled: cancel it in Duress Alarm' : detail;
    return {
      kind: 'own', id: own.id, status: own.status, title: ACTIVE, line,
      detail: earlier.length && !own.cancelRequested ? `${shown}. Cancelling also cancels your earlier Code 1.` : shown,
      since: own.raisedAt, acknowledged: acknowledged && !own.cancelRequested, canCancel: !own.cancelRequested,
    };
  }
  const raised = escalated[0];
  if (raised) {
    const acknowledged = !!raised.acknowledgedBy;
    if (raised.cause === FROM_DURESS_ALARM) return { kind: 'escalated', id: raised.id, status: raised.status, title: ACTIVE, line: acknowledged ? ACKNOWLEDGED : 'Raised in Duress Alarm', detail: 'Cancel it in Duress Alarm', since: raised.raisedAt, acknowledged, canCancel: false };
    return { kind: 'escalated', id: raised.id, status: raised.status, title: ACTIVE, line: acknowledged ? ACKNOWLEDGED : 'Raised for you: no radio reply', detail: SHARING, since: raised.raisedAt, acknowledged, canCancel: false };
  }
  const old = earlier[0];
  if (old) return { kind: 'earlier', id: old.id, status: 'earlier', title: 'Code 1 may be open', line: 'Raised earlier on this device', detail: SHARING, since: null, acknowledged: false, canCancel: true };
  return null;
}

/** Time since it was raised, "01:42"; past an hour the minutes go on ("75:03"). */
export function elapsed(since: number, now: number): string {
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Colleagues' open Code 1s once Received is pressed: one bar for all of them, under the officer's own. */
export interface BranchBar {
  title: string;
  line: string;
  since: number | null;
  acknowledged: boolean;
  /** "Received" has not reached dispatch yet: said before anything else. */
  receiptPending: boolean;
  alerts: LiveAlert[];
}

export function branchBar(alerts: LiveAlert[]): BranchBar | null {
  const [a, ...others] = alerts;
  if (!a) return null;
  const receiptPending = alerts.some((x) => x.receiptPending);
  const acknowledged = alerts.every((x) => !!x.acknowledgedBy);
  const line = receiptPending
    ? 'Received not sent: confirm by radio'
    : others.length
      ? alerts.map((x) => x.officerNumber).join(', ')
      : acknowledged
        ? ACKNOWLEDGED
        : `${a.officerName ?? 'Officer'} needs help`;
  return { title: others.length ? `${alerts.length} Code 1s` : `Code 1: ${a.officerNumber}`, line, since: others.length ? null : a.raisedAt, acknowledged, receiptPending, alerts };
}
