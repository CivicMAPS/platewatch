import { expect, it, vi } from 'vitest';
import { LocationConsent, pulsePhase } from '../server/locationConsent';

const a = { account: 'a', context: 'one', duty: '1' };
const b = { account: 'b', context: 'one', duty: '2' };
const c = { account: 'c', context: 'one', duty: '3' };
const point = { lat: -37, lng: 145, at: 0 };

it('requires target approval and ties live reads to one requester and duty session', async () => {
  let now = 0;
  const log = vi.fn(async () => {});
  const feed = new LocationConsent('one', log, () => true, () => now);
  feed.publish(a, point);
  const id = await feed.request(b, a);
  await feed.answer(a, b, id, 'standby');
  expect(await feed.read(b, a, id)).toBeNull();
  await expect(feed.answer(c, b, id, 'approve')).rejects.toThrow();
  await feed.answer(a, b, id, 'approve');
  expect(await feed.read(b, a)).toBeNull();
  expect(await feed.read(b, a, id)).toEqual(point);
  expect(await feed.read(c, a, id)).toBeNull();
  expect(await feed.read({ ...b, duty: 'next' }, a, id)).toBeNull();
  now = 200000;
  feed.publish(a, { ...point, at: now });
  expect(await feed.request(b, a)).toBe(id);
  expect((await feed.read(b, a, id))?.at).toBe(now);
  now = 300000;
  expect(await feed.read(b, a, id)).toBeNull();
  expect(JSON.stringify(log.mock.calls)).not.toContain('lat');
});

it('rejects invalid positions and cross-context shares and clears access on sign-off', async () => {
  let now = 0;
  const feed = new LocationConsent('one', async () => {}, () => true, () => now);
  expect(() => feed.share(a, [{ ...b, context: 'two' }])).toThrow();
  expect(() => feed.publish(a, { ...point, at: 1 })).toThrow();
  expect(() => feed.publish(a, { ...point, lat: NaN })).toThrow();
  feed.publish(a, point);
  feed.share(a, [b]);
  expect(await feed.read(b, a)).toEqual(point);
  feed.clear(b);
  expect(await feed.read(b, a)).toBeNull();
  feed.share(a, [b]);
  now = 300000;
  expect(await feed.read(b, a)).toBeNull();
});

it('fails closed if duty changes during audit or the audit fails', async () => {
  let active = true;
  const feed = new LocationConsent('one', async () => { active = false; }, () => active, () => 0);
  feed.publish(a, point);
  await expect(feed.read(a, a)).rejects.toThrow();
  const unavailable = new LocationConsent('one', async () => { throw new Error('offline'); }, () => true, () => 0);
  await expect(unavailable.read(a, a)).rejects.toThrow('offline');
});

it('schedules three reminders and declines after a minute of grace', () => {
  expect([0, 5, 10, 15, 16].map(n => pulsePhase(0, n * 60000))).toEqual(['pending', 'reminder1', 'reminder2', 'grace', 'declined']);
});

it('does not apply a delayed response or old read to a replacement pulse', async () => {
  const feed = new LocationConsent('one', async () => {}, () => true, () => 0);
  feed.publish(a, point);
  const old = await feed.request(b, a);
  await feed.answer(a, b, old, 'decline');
  const current = await feed.request(b, a);
  await expect(feed.answer(a, b, old, 'approve')).rejects.toThrow('No pending request');
  expect(await feed.read(b, a, current)).toBeNull();
  await feed.answer(a, b, current, 'approve');
  expect(await feed.read(b, a, old)).toBeNull();
  expect(await feed.read(b, a, current)).toEqual(point);
});

it('separates branch opt-in from the named audience and stops outgoing access immediately', async () => {
  let now = 0;
  const feed = new LocationConsent('one', async () => {}, () => true, () => now);
  feed.publish(a, point);
  expect(await feed.read(b, a)).toBeNull();
  feed.setVisible(a, true);
  expect(await feed.read(b, a)).toEqual(point);
  await expect(feed.read({ ...b, context: 'two' }, a)).rejects.toThrow();
  feed.share(a, [b]);
  feed.share(b, [a]);
  feed.setVisible(a, false);
  expect(await feed.read(c, a)).toBeNull();
  expect(feed.sharedSince(c, a)).toBeNull();
  now = 20000;
  feed.share(a, [b, c]);
  expect(feed.sharedSince(b, a)).toBe(0);
  const id = await feed.request(c, a);
  await feed.answer(a, c, id, 'approve');
  const reading = feed.read(b, a);
  feed.stop(a);
  expect(await reading).toBeNull();
  expect(await feed.read(a, a)).toBeNull();
  expect(feed.sharedSince(a, b)).toBe(0);
  feed.publish(a, { ...point, at: now });
  expect(await feed.read(c, a, id)).toBeNull();
  expect(await feed.read(b, a)).toBeNull();
  feed.share(a, [b]);
  expect(feed.sharedSince(b, a)).toBe(now);
  feed.clear(b);
  expect(feed.sharedSince(b, a)).toBeNull();
  expect(feed.sharedSince(a, b)).toBeNull();
});

it('coalesces concurrent requests and scopes standby and expiry to the pair', async () => {
  let now = 0;
  const feed = new LocationConsent('one', async () => {}, () => true, () => now);
  await expect(feed.request(a, a)).rejects.toThrow();
  expect(() => feed.share(a, [a])).toThrow();
  const [id, duplicate] = await Promise.all([feed.request(b, a), feed.request(b, a)]);
  expect(duplicate).toBe(id);
  await feed.answer(a, b, id, 'standby');
  now = 900000;
  expect(feed.pulseStatus(a, b, id)).toEqual({ incoming: true, standby: true, phase: 'grace', expiresAt: 960000 });
  expect(feed.pulseStatus(c, a, id)).toBeNull();
  await feed.answer(a, b, id, 'approve');
  expect(feed.pulseStatus(b, a, id)).toEqual({ incoming: false, standby: false, phase: 'approved', expiresAt: 1200000 });
  now = 1200000;
  expect(feed.pulseStatus(a, b, id)).toBeNull();
  const next = await feed.request(b, a);
  now += 960000;
  expect(feed.pulseStatus(b, a, next)).toBeNull();
  await expect(feed.answer(a, b, next, 'approve')).rejects.toThrow();
});

it('cannot recreate a request after stop or sign-off during audit', async () => {
  const feed = new LocationConsent('one', async () => {}, () => true, () => 0);
  const stopped = feed.request(b, a);
  feed.stop(a);
  await expect(stopped).rejects.toThrow('Request cancelled');
  const signedOff = feed.request(b, a);
  feed.clear(b);
  await expect(signedOff).rejects.toThrow('Request cancelled');
});
