import { describe, expect, it } from 'vitest';
import { AttemptLimiter, councilDate, customerPack, photoLinkToken, photoLinkValid } from '../server/publicNotices';
import { signStripePayload, stripeFromEnv, verifyStripeSignature } from '../server/stripe';
import type { Amendment } from '../src/lib/evidenceAmend';
import type { EvidencePhoto } from '../src/lib/types';

const photo = (id: string, role: EvidencePhoto['role']): EvidencePhoto =>
  ({ id, role, sha256: id.padEnd(64, '0'), mime: 'image/jpeg', capturedAt: '2026-12-16T09:00:00+11:00', source: 'camera', timeSource: 'shutter' }) as EvidencePhoto;
const amend = (a: Partial<Amendment> & Pick<Amendment, 'kind'>): Amendment =>
  ({ id: crypto.randomUUID(), number: '1'.repeat(20), officerNumber: '4471', at: '2026-12-16T10:00:00+11:00', ...a }) as Amendment;

describe('customer pack (owner 16/12/2026)', () => {
  const record = {
    handoff: { evidence: [
      { scanId: 's1', role: 'first_sighting', sha256: 'a'.repeat(64), capturedAt: '2026-12-16T08:00:00+11:00' },
      { scanId: 's2', role: 'current_scan', sha256: 'b'.repeat(64), capturedAt: '2026-12-16T09:00:00+11:00' },
      { scanId: 's2', role: 'payment_ticket', sha256: 'c'.repeat(64) },
    ] },
    photos: [photo('p-vehicle', 'vehicle'), photo('p-signage', 'signage'), photo('p-affixed', 'notice_affixed')],
  };

  it('holds only the photos attached at issue: scan evidence and issue photos', () => {
    expect(customerPack(record, []).map((p) => p.id)).toEqual(['e.s1', 'e.s2', 'p.p-vehicle', 'p.p-signage']);
  });

  it('leaves out photos added after the issue and photos the officer removed', () => {
    const pack = customerPack(record, [
      amend({ kind: 'photo_added', photo: photo('p-later', 'other') }),
      amend({ kind: 'photo_removed', photoId: 'p-signage', reason: 'blurred' }),
      amend({ kind: 'note', text: 'Driver said the meter was broken' }),
    ]);
    expect(pack.map((p) => p.id)).toEqual(['e.s1', 'e.s2', 'p.p-vehicle']);
    expect(JSON.stringify(pack)).not.toContain('meter was broken');
  });
});

describe('Stripe webhook signature', () => {
  const secret = 'whsec_test_secret';
  const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
  const now = Date.parse('2026-12-16T10:00:00Z');

  it('accepts what Stripe signs and refuses changes, other secrets and old timestamps', () => {
    const header = signStripePayload(body, secret, now);
    expect(verifyStripeSignature(Buffer.from(body), header, secret, now)).toBe(true);
    expect(verifyStripeSignature(Buffer.from(body + ' '), header, secret, now)).toBe(false);
    expect(verifyStripeSignature(Buffer.from(body), header, 'whsec_other', now)).toBe(false);
    expect(verifyStripeSignature(Buffer.from(body), header, secret, now + 301_000)).toBe(false);
    expect(verifyStripeSignature(Buffer.from(body), undefined, secret, now)).toBe(false);
  });

  it('accepts any matching v1 and ignores v0', () => {
    const good = signStripePayload(body, secret, now);
    const t = good.split(',')[0];
    expect(verifyStripeSignature(Buffer.from(body), `${t},v0=${'0'.repeat(64)},v1=${'1'.repeat(64)},${good.split(',')[1]}`, secret, now)).toBe(true);
  });
});

describe('Stripe configuration', () => {
  const base = { STRIPE_SECRET_KEY: 'sk_test_abc', STRIPE_WEBHOOK_SECRET: 'whsec_x', PLATEWATCH_STRIPE_ACCOUNTS: '{"com":"acct_123"}', PLATEWATCH_PUBLIC_URL: 'https://pw.example/' };

  it('reads test keys and the council accounts', () => {
    expect(stripeFromEnv(base)).toEqual({ secretKey: 'sk_test_abc', webhookSecret: 'whsec_x', accounts: { com: 'acct_123' }, publicUrl: 'https://pw.example', live: false });
    expect(stripeFromEnv({})).toBeUndefined();
  });

  it('refuses a live key until the owner approves the production gates', () => {
    expect(() => stripeFromEnv({ ...base, STRIPE_SECRET_KEY: 'sk_live_abc' })).toThrow(/PLATEWATCH_STRIPE_LIVE/);
    expect(stripeFromEnv({ ...base, STRIPE_SECRET_KEY: 'sk_live_abc', PLATEWATCH_STRIPE_LIVE: 'approved' })?.live).toBe(true);
  });

  it('refuses a missing webhook secret or a malformed account', () => {
    expect(() => stripeFromEnv({ ...base, STRIPE_WEBHOOK_SECRET: '' })).toThrow(/WEBHOOK/);
    expect(() => stripeFromEnv({ ...base, PLATEWATCH_STRIPE_ACCOUNTS: '{"com":"123"}' })).toThrow(/acct_/);
  });
});

describe('photo links and attempt limits', () => {
  const secret = 'x'.repeat(40);
  const now = 1_800_000_000_000;

  it('a photo link works for its notice and photo until it expires', () => {
    const token = photoLinkToken(secret, 'com', '1'.repeat(20), 'e.s1', now + 60_000);
    expect(photoLinkValid(secret, 'com', '1'.repeat(20), 'e.s1', token, now)).toBe(true);
    expect(photoLinkValid(secret, 'com', '1'.repeat(20), 'e.s2', token, now)).toBe(false);
    expect(photoLinkValid(secret, 'com', '2'.repeat(20), 'e.s1', token, now)).toBe(false);
    expect(photoLinkValid(secret, 'pp', '1'.repeat(20), 'e.s1', token, now)).toBe(false);
    expect(photoLinkValid(secret, 'com', '1'.repeat(20), 'e.s1', token, now + 61_000)).toBe(false);
    expect(photoLinkValid(secret, 'com', '1'.repeat(20), 'e.s1', 'garbage', now)).toBe(false);
  });

  it('counts attempts per key in a sliding window', () => {
    const l = new AttemptLimiter(2, 1000);
    expect([l.take('a', 0), l.take('a', 1), l.take('a', 2), l.take('b', 2), l.take('a', 1500)]).toEqual([true, true, false, true, true]);
  });

  it('dates in the council time zone', () => {
    expect(councilDate(Date.parse('2026-12-16T14:00:00Z'), 'Australia/Melbourne')).toBe('2026-12-17');
  });
});
