// The officer's own Code 1 bar (owner, 26/12/2026): one line at a glance, one bar at a time.
import { describe, expect, it } from 'vitest';
import { branchBar, code1Bar, elapsed, type Code1BarInput } from '../src/lib/code1Bar';
import type { LiveAlert } from '../src/lib/host';

const own = (o: Partial<NonNullable<Code1BarInput['own']>> = {}) => ({ id: 'c1', raisedAt: 1000, status: 'sent', ...o });
const none: Code1BarInput = { own: null, escalated: [], earlier: [] };

describe('own Code 1 bar', () => {
  it('shows nothing with no Code 1', () => expect(code1Bar(none)).toBeNull());

  it('says sent, then acknowledged, with the time it was raised', () => {
    expect(code1Bar({ ...none, own: own() })).toMatchObject({ line: 'Sent to dispatch', acknowledged: false, canCancel: true, since: 1000 });
    expect(code1Bar({ ...none, own: own(), ownLive: { acknowledgedBy: 'D1' } })).toMatchObject({ line: 'Dispatch acknowledged', acknowledged: true });
  });

  it('sends the officer to the radio whenever dispatch may not have it', () => {
    for (const o of [own({ status: 'sending' }), own({ status: 'failed' }), own({ status: 'unavailable' }), own({ status: 'failed', unknownHandset: true })]) {
      const bar = code1Bar({ ...none, own: o })!;
      expect(bar.line).toMatch(/radio duress/);
      expect(bar.detail).not.toMatch(/Sharing/);
      expect(bar.acknowledged).toBe(false);
    }
  });

  it('while cancelling, offers no second cancel and shows no tick', () => {
    expect(code1Bar({ ...none, own: own({ cancelRequested: 'raised in error' }), ownLive: { acknowledgedBy: 'D1' } })).toMatchObject({ line: 'Cancelling', canCancel: false, acknowledged: false });
  });

  it('one bar: own first, then one raised for the officer, then an earlier one', () => {
    const escalated = [{ id: 'e1', raisedAt: 5, status: 'active' as const }] as Code1BarInput['escalated'];
    const earlier = [{ id: 'x1' }];
    expect(code1Bar({ own: own(), escalated, earlier })).toMatchObject({ kind: 'own', detail: expect.stringContaining('earlier Code 1') });
    expect(code1Bar({ own: null, escalated, earlier })).toMatchObject({ kind: 'escalated', canCancel: false });
    expect(code1Bar({ own: null, escalated: [], earlier })).toMatchObject({ kind: 'earlier', since: null, canCancel: true });
  });

  it('one raised in Duress Alarm says so, and is cancelled there', () => {
    const bar = code1Bar({ ...none, escalated: [{ id: 'e1', raisedAt: 5, status: 'active', cause: 'duress_alarm', acknowledgedBy: null }] })!;
    expect(bar).toMatchObject({ line: 'Raised in Duress Alarm', detail: 'Cancel it in Duress Alarm', canCancel: false });
  });

  it('a cancel the server refused says where to cancel', () => {
    expect(code1Bar({ ...none, own: own({ cancelRefused: true }) })).toMatchObject({ line: 'Sent to dispatch', detail: 'Not cancelled: cancel it in Duress Alarm', canCancel: true });
  });

  it('counts up in minutes and seconds', () => {
    expect(elapsed(0, 102_900)).toBe('01:42');
    expect(elapsed(0, 4_503_000)).toBe('75:03');
    expect(elapsed(5000, 0)).toBe('00:00');
  });
});

describe("a colleague's Code 1 bar", () => {
  const alert = (o: Partial<LiveAlert> = {}) => ({ id: 'b1', kind: 'code1', status: 'active', officerNumber: '5123', officerName: 'Demo Officer', raisedAt: 1000, acknowledgedBy: null, location: null, ...o }) as LiveAlert;

  it('says who needs help, then that dispatch has it', () => {
    expect(branchBar([])).toBeNull();
    expect(branchBar([alert()])).toMatchObject({ title: 'Code 1: 5123', line: 'Demo Officer needs help', since: 1000, acknowledged: false });
    expect(branchBar([alert({ officerName: null })])!.line).toBe('Officer needs help');
    expect(branchBar([alert({ acknowledgedBy: 'D1' })])).toMatchObject({ line: 'Dispatch acknowledged', acknowledged: true });
  });

  it('a Received that has not reached dispatch comes first', () => {
    expect(branchBar([alert({ acknowledgedBy: 'D1', receiptPending: true })])).toMatchObject({ receiptPending: true, line: expect.stringContaining('radio') });
  });

  it('two colleagues share one bar, ticked only when dispatch has both', () => {
    const bar = branchBar([alert({ acknowledgedBy: 'D1' }), alert({ id: 'b2', officerNumber: '5124' })])!;
    expect(bar).toMatchObject({ title: '2 Code 1s', line: '5123, 5124', since: null, acknowledged: false });
    expect(bar.alerts).toHaveLength(2);
  });
});
