import { afterEach, expect, it, vi } from 'vitest';
import { locationPaths, MapSharing } from '../src/lib/locationSharing';

afterEach(() => { vi.useRealTimers(); });

function setup() {
  vi.useFakeTimers();
  const page: Pick<Document, 'visibilityState'> = { visibilityState: 'visible' };
  const duty = new AbortController();
  const visit = new MapSharing(page);
  const share = { duty: duty.signal, publish: vi.fn(async (_signal: AbortSignal) => {}),
    revoke: vi.fn(async () => {}), onFailure: vi.fn() };
  return { page, duty, visit, share };
}

it('stops ordinary updates on hide and requires fresh consent on return', async () => {
  const { page, visit, share } = setup();
  visit.start(share);
  await vi.advanceTimersByTimeAsync(20000);
  expect(share.publish).toHaveBeenCalledTimes(2);
  Object.assign(page, { visibilityState: 'hidden' });
  visit.visibilityChanged();
  expect(share.revoke).toHaveBeenCalledTimes(1);
  expect(() => visit.start(share)).toThrow();
  Object.assign(page, { visibilityState: 'visible' });
  visit.visibilityChanged();
  await vi.advanceTimersByTimeAsync(60000);
  expect(share.publish).toHaveBeenCalledTimes(2);
});

it('cancels in-flight updates once on duty loss or leaving the map', async () => {
  for (const reason of ['duty', 'leave']) {
    const { duty, visit, share } = setup();
    share.publish.mockImplementation(() => new Promise(() => {}));
    visit.start(share);
    await vi.advanceTimersByTimeAsync(40000);
    expect(share.publish).toHaveBeenCalledTimes(1);
    if (reason === 'duty') duty.abort(); else visit.close();
    expect(share.publish.mock.calls[0]![0].aborted).toBe(true);
    expect(() => visit.start(share)).toThrow();
    visit.stop();
    expect(share.revoke).toHaveBeenCalledTimes(1);
  }
});

it('fails closed on a rejected update and surfaces a failed revocation', async () => {
  const { visit, share } = setup();
  share.publish.mockRejectedValue(new Error('no access'));
  share.revoke.mockRejectedValue(new Error('offline'));
  visit.start(share);
  await vi.advanceTimersByTimeAsync(60000);
  expect(share.publish).toHaveBeenCalledTimes(1);
  expect(share.onFailure).toHaveBeenCalledTimes(2);
});

it('keeps staff and request identifiers inside individual URL segments', () => {
  expect(locationPaths.request('a/b')).toBe('/api/duty/officers/a%2Fb/location-share-requests');
  expect(locationPaths.consent('a?b')).toBe('/api/location-share-requests/a%3Fb/consent');
  expect(() => locationPaths.point('..')).toThrow();
});
