import { describe, expect, it } from 'vitest';
import { combinedProvider, gatewayProvider, gatewaysFromEnv, parseGatewaySessions, ProviderUnavailable, type PaymentProvider } from '../server/paymentProvider';

const AT = Date.parse('2026-12-16T10:00:00+11:00');
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('payment provider gateways (owner 16/12/2026)', () => {
  it('asks the gateway for the plate over the 24 hours before the scan, with its bearer token', async () => {
    let seen: { url: URL; auth: string | null } | undefined;
    const p = gatewayProvider({ source: 'easypark', url: 'https://gw.example/easypark/sessions', token: 'secret-1' }, async (url, init) => {
      seen = { url: new URL(String(url)), auth: new Headers(init?.headers).get('Authorization') };
      return json({ sessions: [{ sourceRef: '4123', paidFrom: '2026-12-16T09:00:00+11:00', paidTo: AT + 3_600_000, segmentId: '20056', side: 'north' }] });
    });
    const sessions = await p.history('ABC123', AT);
    expect(seen?.auth).toBe('Bearer secret-1');
    expect(seen?.url.searchParams.get('plate')).toBe('ABC123');
    expect(Number(seen?.url.searchParams.get('since'))).toBe(AT - 86_400_000);
    expect(sessions).toEqual([{ source: 'easypark', sourceRef: '4123', paidFrom: Date.parse('2026-12-16T09:00:00+11:00'), paidTo: AT + 3_600_000, segmentId: '20056', side: 'north' }]);
  });

  it('carries council pay sessions as `other` (the hand-off contract has no council value)', () => {
    expect(parseGatewaySessions('council', { sessions: [{ sourceRef: 'CP-9', paidFrom: AT - 60_000, paidTo: AT + 60_000 }] })[0]!.source).toBe('other');
  });

  it.each([
    ['an error status', async () => json({}, 502)],
    ['a body without sessions', async () => json({ ok: true })],
    ['a session without times', async () => json({ sessions: [{ sourceRef: '1' }] })],
    ['a session that ends before it starts', async () => json({ sessions: [{ paidFrom: AT, paidTo: AT - 1 }] })],
    ['no network', async () => { throw new TypeError('fetch failed'); }],
  ])('reports the provider unavailable on %s', async (_, impl) => {
    const p = gatewayProvider({ source: 'paystay', url: 'https://gw.example/ps', token: 't' }, impl as typeof fetch);
    await expect(p.history('ABC123', AT)).rejects.toBeInstanceOf(ProviderUnavailable);
  });

  it('merges every provider, newest paid to first', async () => {
    const fixed = (paidTo: number, source: 'easypark' | 'paystay'): PaymentProvider => ({ history: async () => [{ source, sourceRef: '', paidFrom: AT - 7_200_000, paidTo }] });
    const out = await combinedProvider([fixed(AT, 'easypark'), fixed(AT + 1, 'paystay')]).history('X', AT);
    expect(out.map((s) => s.source)).toEqual(['paystay', 'easypark']);
  });

  it('fails the whole lookup when one provider fails, even if another found a session', async () => {
    const ok: PaymentProvider = { history: async () => [{ source: 'easypark', sourceRef: '1', paidFrom: AT - 1, paidTo: AT + 1 }] };
    const down: PaymentProvider = { history: async () => { throw new ProviderUnavailable('paystay', 'timeout'); } };
    await expect(combinedProvider([ok, down]).history('X', AT)).rejects.toBeInstanceOf(ProviderUnavailable);
  });

  it('reads gateways from the environment, tokens from named secrets only', () => {
    const raw = JSON.stringify([{ source: 'easypark', url: 'https://gw.example/ep', tokenEnv: 'EP_TOKEN' }, { source: 'council', url: 'https://pay.example/s', tokenEnv: 'CP_TOKEN', timeoutMs: 2500 }]);
    expect(gatewaysFromEnv(raw, { EP_TOKEN: 'a', CP_TOKEN: 'b' })).toEqual([
      { source: 'easypark', url: 'https://gw.example/ep', token: 'a' },
      { source: 'council', url: 'https://pay.example/s', token: 'b', timeoutMs: 2500 },
    ]);
    expect(() => gatewaysFromEnv(raw, { EP_TOKEN: 'a' })).toThrow(/tokenEnv/);
    expect(() => gatewaysFromEnv(JSON.stringify([{ source: 'easypark', url: 'http://gw.example', tokenEnv: 'EP_TOKEN' }]), { EP_TOKEN: 'a' })).toThrow(/https/);
    expect(() => gatewaysFromEnv(JSON.stringify([{ source: 'meter', url: 'https://x', tokenEnv: 'EP_TOKEN' }]), { EP_TOKEN: 'a' })).toThrow(/source/);
    expect(() => gatewaysFromEnv(undefined, {})).toThrow(/required/);
  });
});
