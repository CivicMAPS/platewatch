// The officer's own Code 1 bar (owner, 26/12/2026): one line at a glance, one bar at a time.
import { describe, expect, it } from 'vitest';
import { code1Bar, elapsed, type Code1BarInput } from '../src/lib/code1Bar';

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

  it('counts up in minutes and seconds', () => {
    expect(elapsed(0, 102_900)).toBe('01:42');
    expect(elapsed(0, 4_503_000)).toBe('75:03');
    expect(elapsed(5000, 0)).toBe('00:00');
  });
});
