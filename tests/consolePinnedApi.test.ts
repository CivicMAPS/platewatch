import { afterEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
const { api, pinnedApi, setRequestAuth } = await import('../console-app/src/lib/api');

const A = { session: 'session-a', context: 'council-a' }, B = { session: 'session-b', context: 'council-b' };
const sent: string[] = [];
const answer = (during?: () => void) => vi.fn(async (_path: string, init: { headers: Record<string, string> }) => {
  sent.push(`${init.headers['X-PlateWatch-Session']}/${init.headers['X-CivicMAPS-Context']}`);
  during?.();
  return { ok: true, status: 200, text: async () => '{}' };
});
afterEach(() => { sent.length = 0; setRequestAuth(null); });

describe('an action of several requests (review PW04)', () => {
  it('stops when someone else signs in part-way, and never sends as them', async () => {
    setRequestAuth(A);
    const call = pinnedApi();
    vi.stubGlobal('fetch', answer());
    await call('POST', '/delete', { ids: ['1'] });
    setRequestAuth(B);
    await expect(call('POST', '/delete', { ids: ['2'] })).rejects.toThrow(/sign-in changed/i);
    expect(sent).toEqual(['session-a/council-a']);
  });

  it('stops when the sign-in changes while a request is out, so no question reaches the next person', async () => {
    setRequestAuth(A);
    const call = pinnedApi();
    vi.stubGlobal('fetch', answer(() => setRequestAuth(null)));
    await expect(call('POST', '/delete', { ids: ['1'], checkOnly: true })).rejects.toThrow(/sign-in changed/i);
  });

  it('an ordinary request still uses the sign-in of the moment', async () => {
    setRequestAuth(B);
    vi.stubGlobal('fetch', answer());
    await api('GET', '/lists');
    expect(sent).toEqual(['session-b/council-b']);
  });
});
