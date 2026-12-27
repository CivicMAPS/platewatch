/**
 * Owner review of workstream 1 (13/12/2026): a handset must not send a 1.1 hand-off to a service
 * that only knows 1.0. The development backend host asks its server (/api/health features:
 * handoff-1.1); the check runs before the wizard, so no number is allocated.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { assertHostAcceptsHandoff } from '../src/lib/handoffContract';
import { host } from '../src/lib/host';
import { DEFAULT_SETTINGS } from '../src/lib/types';

// The development host is installed on window; device storage keeps the server's last answer.
const store = new Map<string, string>();
const g = globalThis as unknown as { window?: unknown; localStorage?: unknown };
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
g.window ??= { addEventListener() {}, removeEventListener() {}, localStorage: g.localStorage };
const { installBackend, serverHandoffVersions, serverTestMode } = await import('../src/lib/backend');

let backendUrl = '';
installBackend(() => ({ ...DEFAULT_SETTINGS, backendUrl, backendToken: 'dev-token', officerNumber: '4471' }));

/** A stub server; `features` is what its /api/health lists, `down` makes every request fail. */
function stub(state: { features?: string[]; down?: boolean }) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const path = input.slice(backendUrl.length);
    calls.push(path);
    if (state.down) throw new TypeError('Failed to fetch');
    if (path === '/api/health') return new Response(JSON.stringify({ ok: true, council: 'test', version: '1', ...(state.features ? { features: state.features } : {}) }), { status: 200 });
    return new Response('{}', { status: 200 });
  }));
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  store.delete('platewatch.backendHandoffVersions.v1');
  store.delete('platewatch.backendTestIssues.v1');
  vi.restoreAllMocks();
});

describe('development backend host: hand-off versions come from its server', () => {
  it('a server from before 1.1 takes 1.0 only, and a 1.1 hand-off is refused before the wizard', async () => {
    backendUrl = 'https://old-server.example';
    stub({ features: ['tag-permits'] });
    expect(await serverHandoffVersions()).toEqual(['1.0']);
    await expect(assertHostAcceptsHandoff(host(), { schemaVersion: '1.1' })).rejects.toThrow(/cannot take hand-off 1\.1/);
    await expect(assertHostAcceptsHandoff(host(), { schemaVersion: '1.0' })).resolves.toBeUndefined();
  });

  it('a server that lists handoff-1.1 takes both', async () => {
    backendUrl = 'https://new-server.example';
    stub({ features: ['tag-permits', 'handoff-1.1'] });
    expect(await serverHandoffVersions()).toEqual(['1.0', '1.1']);
    await expect(assertHostAcceptsHandoff(host(), { schemaVersion: '1.1' })).resolves.toBeUndefined();
  });

  it('a server that lists handoff-1.3 takes a 621; one that stops at 1.2 does not (owner 27/12/2026)', async () => {
    backendUrl = 'https://np-server.example';
    stub({ features: ['handoff-1.1', 'handoff-1.2', 'handoff-1.3'] });
    expect(await serverHandoffVersions()).toEqual(['1.0', '1.1', '1.2', '1.3']);
    backendUrl = 'https://pz-server.example';
    stub({ features: ['handoff-1.1', 'handoff-1.2'] });
    await expect(assertHostAcceptsHandoff(host(), { schemaVersion: '1.3' })).rejects.toThrow(/cannot take hand-off 1\.3/);
  });

  it('offline: the server\'s last answer holds, so an officer can still issue', async () => {
    backendUrl = 'https://field-server.example';
    stub({ features: ['handoff-1.1'] });
    expect(await serverHandoffVersions()).toEqual(['1.0', '1.1']);
    expect(host()?.handoffVersions).toBe(serverHandoffVersions);
    const later = Date.now() + 6 * 60_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    stub({ down: true });
    expect(await serverHandoffVersions()).toEqual(['1.0', '1.1']);
    await expect(assertHostAcceptsHandoff(host(), { schemaVersion: '1.1' })).resolves.toBeUndefined();
  });

  it('offline and never heard from: 1.0 only', async () => {
    backendUrl = 'https://unknown-server.example';
    stub({ down: true });
    expect(await serverHandoffVersions()).toEqual(['1.0']);
  });
});

describe('test issue mode comes from the server (owner 15/12/2026)', () => {
  it('a server listing test-issues is a test server; one without it is not', async () => {
    backendUrl = 'https://platewatch.example';
    stub({ features: ['handoff-1.2', 'test-issues'] });
    expect(await serverTestMode()).toBe(true);
    stub({ features: ['handoff-1.2'] });
    expect(await serverTestMode()).toBe(false);
  });

  it('asked afresh each time, so a server switched to live is noticed at once', async () => {
    backendUrl = 'https://switching.example';
    stub({ features: ['test-issues'] });
    expect(await serverTestMode()).toBe(true);
    const calls = stub({ features: [] });
    expect(await serverTestMode()).toBe(false);
    expect(calls).toEqual(['/api/health']);
  });

  it('offline: the server\'s last answer holds for that server only; never heard from is not a test server', async () => {
    backendUrl = 'https://field-test.example';
    stub({ features: ['test-issues'] });
    expect(await serverTestMode()).toBe(true);
    stub({ down: true });
    expect(await serverTestMode()).toBe(true);
    backendUrl = 'https://other.example';
    expect(await serverTestMode()).toBe(false);
  });
});
