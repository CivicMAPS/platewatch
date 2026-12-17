/**
 * Stripe Connect for public infringement payments (owner approved 16/12/2026, decision D0x).
 *
 * - Direct charges: each Checkout Session is created on the council's own connected account
 *   (`Stripe-Account` header), so the council is the merchant of record. CivicMAPS takes no
 *   application fee and adds no card surcharge.
 * - Card details are entered only on Stripe's hosted Checkout page (PCI DSS SAQ-A): no card field
 *   exists anywhere in PlateWatch.
 * - Only a webhook whose `Stripe-Signature` verifies marks a payment paid.
 * - Test keys only until the production gates pass: a live key is refused unless
 *   PLATEWATCH_STRIPE_LIVE=approved.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
  /** Council code → its connected account id (acct_…). */
  accounts: Record<string, string>;
  /** Public base URL of this server, for Checkout's return links (https://…). */
  publicUrl: string;
  live: boolean;
}

export function stripeFromEnv(env: Record<string, string | undefined>): StripeConfig | undefined {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) return undefined;
  const live = secretKey.startsWith('sk_live_') || secretKey.startsWith('rk_live_');
  if (live && env.PLATEWATCH_STRIPE_LIVE !== 'approved') {
    throw new Error('A live Stripe key needs PLATEWATCH_STRIPE_LIVE=approved (production gates: council merchant account, PCI and finance sign-off).');
  }
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim() ?? '';
  if (!webhookSecret.startsWith('whsec_')) throw new Error('STRIPE_WEBHOOK_SECRET (whsec_…) is required with STRIPE_SECRET_KEY.');
  let accounts: Record<string, string>;
  try {
    accounts = JSON.parse(env.PLATEWATCH_STRIPE_ACCOUNTS ?? '{}') as Record<string, string>;
  } catch {
    throw new Error('PLATEWATCH_STRIPE_ACCOUNTS must be JSON: {"<council code>": "acct_…"}.');
  }
  for (const [council, acct] of Object.entries(accounts)) {
    if (!/^acct_[A-Za-z0-9]+$/.test(String(acct))) throw new Error(`PLATEWATCH_STRIPE_ACCOUNTS: ${council} needs an acct_ id.`);
  }
  const publicUrl = (env.PLATEWATCH_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//.test(publicUrl)) throw new Error('PLATEWATCH_PUBLIC_URL (e.g. https://platewatch.civicmaps.com.au) is required with STRIPE_SECRET_KEY.');
  return { secretKey, webhookSecret, accounts, publicUrl, live };
}

export interface CheckoutRequest {
  account: string;
  amountCents: number;
  /** What the customer sees on Stripe's page. */
  description: string;
  number: string;
  council: string;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
}

export interface StripeClient {
  createCheckout(r: CheckoutRequest): Promise<{ id: string; url: string; livemode: boolean }>;
}

export function stripeClient(cfg: Pick<StripeConfig, 'secretKey'>, fetchImpl: typeof fetch = fetch): StripeClient {
  return {
    async createCheckout(r) {
      const form = new URLSearchParams({
        mode: 'payment',
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'aud',
        'line_items[0][price_data][unit_amount]': String(r.amountCents),
        'line_items[0][price_data][product_data][name]': r.description,
        client_reference_id: r.number,
        'metadata[council]': r.council,
        'metadata[number]': r.number,
        'payment_intent_data[metadata][council]': r.council,
        'payment_intent_data[metadata][number]': r.number,
        success_url: r.successUrl,
        cancel_url: r.cancelUrl,
      });
      const res = await fetchImpl('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.secretKey}`,
          'Stripe-Account': r.account,
          'Idempotency-Key': r.idempotencyKey,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form,
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; url?: string; livemode?: boolean; error?: { message?: string } };
      if (!res.ok || !body.id || !body.url) throw new Error(`Stripe checkout failed (${res.status}): ${body.error?.message ?? 'no session'}`);
      return { id: body.id, url: body.url, livemode: !!body.livemode };
    },
  };
}

/**
 * Stripe-Signature: `t=<seconds>,v1=<hex>[,v1=…]`. The signed payload is `<t>.<raw body>`, HMAC-SHA256
 * with the endpoint secret. Any matching v1 within the tolerance verifies; v0 and debug entries are ignored.
 */
export function verifyStripeSignature(raw: Buffer, header: string | undefined, secret: string, nowMs: number, toleranceS = 300): boolean {
  if (!header) return false;
  let t: number | null = null;
  const v1: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.split('=', 2) as [string, string | undefined];
    if (k?.trim() === 't' && v) t = Number(v);
    if (k?.trim() === 'v1' && v) v1.push(v.trim());
  }
  if (t === null || !Number.isFinite(t) || !v1.length) return false;
  if (Math.abs(nowMs / 1000 - t) > toleranceS) return false;
  const expected = createHmac('sha256', secret).update(`${t}.`).update(raw).digest();
  return v1.some((sig) => {
    if (!/^[0-9a-f]{64}$/i.test(sig)) return false;
    return timingSafeEqual(Buffer.from(sig, 'hex'), expected);
  });
}

/** For tests and local runs: a header Stripe would send for `raw`. */
export function signStripePayload(raw: string, secret: string, nowMs: number): string {
  const t = Math.floor(nowMs / 1000);
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
}
