import type { PaymentSession, PaymentSource } from '../src/lib/types';
import type { Db } from './db';

export interface PaymentProvider {
  history(plateKey: string, at: number): Promise<PaymentSession[]>;
}

/** Development records only. Live providers can implement the same history contract. */
export function testPaymentProvider(db: Db): PaymentProvider {
  return {
    async history(plate, at) {
      const { rows } = await db.query<{
        source: PaymentSession['source']; source_ref: string; paid_from: Date; paid_to: Date;
        parking_area_id: string | null; segment_id: string | null; side: PaymentSession['side'];
      }>(
        `select source, source_ref, paid_from, paid_to, parking_area_id, segment_id, side from paid_sessions
         where plate_key = $1 and paid_from <= $2 and paid_to >= $3
         order by paid_to desc, paid_from desc, id desc limit 50`,
        [plate, new Date(at), new Date(at - 86_400_000)],
      );
      return rows.map((row) => ({
        source: row.source, sourceRef: row.source_ref, paidFrom: row.paid_from.getTime(), paidTo: row.paid_to.getTime(),
        parkingAreaId: row.parking_area_id ?? undefined, segmentId: row.segment_id, side: row.side,
      }));
    },
  };
}

/*
 * Live providers (owner 16/12/2026): officers check EasyPark, PayStay and the council's own pay system
 * on the first scan of a plate. None of the three publishes a public enforcement API: each is reached
 * through a gateway that speaks the contract below, under the council's agreement with the provider.
 * Credentials stay on the server; the handset only ever calls /api/payments/lookup.
 *
 * Gateway contract (docs/PAYMENT-PROVIDERS.md):
 *   GET <url>?plate=<plate key>&at=<epoch ms>&since=<epoch ms>   Authorization: Bearer <token>
 *   200 { "sessions": [{ "sourceRef": "4123", "paidFrom": "2026-12-16T09:00:00+11:00", "paidTo": …,
 *                        "parkingAreaId"?: "637", "segmentId"?: "20056", "side"?: "north" }] }
 * Times are ISO 8601 or epoch ms. Every session from 24 hours before the scan up to the scan is returned.
 */

export const LIVE_SOURCES = ['easypark', 'paystay', 'council'] as const;
export type LiveSource = (typeof LIVE_SOURCES)[number];
/**
 * The session source the handset and the hand-off record carry. The hand-off contract (1.0–1.2) has no
 * value for the council's own system, so its sessions travel as `other`, with its reference; a named
 * value needs a contract revision agreed with the CivicMAPS host.
 */
const SESSION_SOURCE: Record<LiveSource, PaymentSource> = { easypark: 'easypark', paystay: 'paystay', council: 'other' };

export interface GatewayConfig {
  source: LiveSource;
  url: string;
  token: string;
  /** Milliseconds to wait for this provider (default 4000). */
  timeoutMs?: number;
}

/** A provider did not give a complete answer: the lookup must report PAYMENT API OFFLINE. */
export class ProviderUnavailable extends Error {
  constructor(readonly source: string, readonly cause_: string) {
    super(`${source}: ${cause_}`);
  }
}

const time = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim()) {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
};
const text = (v: unknown, max = 64): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

/** One gateway answer to sessions. Malformed rows make the whole answer untrustworthy. */
export function parseGatewaySessions(source: LiveSource, body: unknown): PaymentSession[] {
  const rows = (body as { sessions?: unknown })?.sessions;
  if (!Array.isArray(rows)) throw new ProviderUnavailable(source, 'malformed');
  return rows.map((row: Record<string, unknown>) => {
    const paidFrom = time(row?.paidFrom);
    const paidTo = time(row?.paidTo);
    if (paidFrom === null || paidTo === null || paidTo < paidFrom) throw new ProviderUnavailable(source, 'malformed');
    const segmentId = text(row.segmentId);
    const side = text(row.side, 16);
    const parkingAreaId = text(row.parkingAreaId);
    return {
      source: SESSION_SOURCE[source], sourceRef: text(row.sourceRef) ?? '', paidFrom, paidTo,
      ...(parkingAreaId ? { parkingAreaId } : {}), segmentId: segmentId ?? null, side: side ?? null,
    };
  });
}

export function gatewayProvider(g: GatewayConfig, fetchImpl: typeof fetch = fetch): PaymentProvider {
  return {
    async history(plate, at) {
      const url = new URL(g.url);
      url.searchParams.set('plate', plate);
      url.searchParams.set('at', String(at));
      url.searchParams.set('since', String(at - 86_400_000));
      let res: Response;
      try {
        res = await fetchImpl(url, {
          headers: { Authorization: `Bearer ${g.token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(g.timeoutMs ?? 4000),
        });
      } catch (e) {
        throw new ProviderUnavailable(g.source, (e as Error).name === 'TimeoutError' ? 'timeout' : 'unreachable');
      }
      if (!res.ok) throw new ProviderUnavailable(g.source, `http_${res.status}`);
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        throw new ProviderUnavailable(g.source, 'malformed');
      }
      return parseGatewaySessions(g.source, body);
    },
  };
}

/**
 * Every configured provider at once. All must answer: a session missing because one provider was down
 * would read as NO PAYMENT and could lead to a wrongful 702, so any failure fails the whole lookup.
 */
export function combinedProvider(providers: readonly PaymentProvider[]): PaymentProvider {
  return {
    async history(plate, at) {
      const answers = await Promise.all(providers.map((p) => p.history(plate, at)));
      return answers.flat().sort((a, b) => b.paidTo - a.paidTo || b.paidFrom - a.paidFrom).slice(0, 50);
    },
  };
}

/**
 * PLATEWATCH_PAYMENT_PROVIDERS: JSON array of { source, url, tokenEnv, timeoutMs? }. The token is read
 * from the environment variable `tokenEnv` names (a secret), never from the JSON.
 */
export function gatewaysFromEnv(raw: string | undefined, env: Record<string, string | undefined>): GatewayConfig[] {
  if (!raw?.trim()) throw new Error('PLATEWATCH_PAYMENT_PROVIDERS is required when PLATEWATCH_PAYMENT_PROVIDER=live.');
  const rows = JSON.parse(raw) as unknown;
  if (!Array.isArray(rows) || !rows.length) throw new Error('PLATEWATCH_PAYMENT_PROVIDERS must be a non-empty JSON array.');
  const seen = new Set<string>();
  return rows.map((row: Record<string, unknown>) => {
    const source = row?.source as LiveSource;
    if (!LIVE_SOURCES.includes(source)) throw new Error(`Payment provider source must be one of ${LIVE_SOURCES.join(', ')}.`);
    if (seen.has(source)) throw new Error(`Payment provider ${source} is listed twice.`);
    seen.add(source);
    const url = String(row.url ?? '');
    if (!/^https:\/\//.test(url)) throw new Error(`Payment provider ${source} needs an https url.`);
    const tokenEnv = String(row.tokenEnv ?? '');
    const token = env[tokenEnv]?.trim() ?? '';
    if (!tokenEnv || !token) throw new Error(`Payment provider ${source}: set its token in the environment variable named by tokenEnv.`);
    const timeoutMs = row.timeoutMs === undefined ? undefined : Number(row.timeoutMs);
    if (timeoutMs !== undefined && !(timeoutMs >= 500 && timeoutMs <= 15000)) throw new Error(`Payment provider ${source}: timeoutMs must be 500 to 15000.`);
    return { source, url, token, ...(timeoutMs ? { timeoutMs } : {}) };
  });
}
