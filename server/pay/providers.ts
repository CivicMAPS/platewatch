/**
 * Payment routes for the pay-your-fine portal (owner 17/12/2026; docs/plans/CIVICMAPS-PAY-PLAN.md
 * section 3). Each branch switches routes on or off; the portal offers the ones that are on.
 *
 * Not to be confused with server/paymentProvider.ts: that one looks up parking sessions (EasyPark,
 * PayStay) for the officer's check. These take payment of an infringement.
 *
 * Money never passes through CivicMAPS: a PayID is the council's own, registered by the council's
 * bank to the council's account, and the payer pays it from their own banking app.
 *
 * - payid: the payer pays the council's PayID with the infringement number as the reference. The
 *   bank does not tell us, so council staff confirm each payment against the bank statement.
 * - payto: a slot for a PayTo provider (the council's bank or a payments provider). It cannot be
 *   switched on until one is connected.
 * - test: development only. The payer's "simulate" stands in for a provider's confirmation event.
 */
import { HttpError, str } from '../http';

export const PROVIDER_KINDS = ['payid', 'payto', 'test'] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export interface ProviderSettings {
  enabled: boolean;
  /** payid: the council's PayID (an email address). */
  payId?: string;
  /** payid: the account name the payer's bank shows when they enter the PayID. */
  payeeName?: string;
}
export type PaySettings = Partial<Record<ProviderKind, ProviderSettings>>;

export interface PayEnv {
  /** The council code, e.g. 'copp'. */
  council: string;
  /** PLATEWATCH_PAYID_DOMAIN: the default PayID is <council>@<domain>. */
  payIdDomain?: string;
  /** PLATEWATCH_PAYMENT_PROVIDER=test: the test route may be switched on. */
  testProvider?: boolean;
}

export interface Payable {
  number: string;
  amountCents: number;
  councilName: string;
}

export interface Instructions {
  kind: ProviderKind;
  amountCents: number;
  reference: string;
  payId?: string;
  payeeName?: string;
}

export interface PayProvider {
  kind: ProviderKind;
  /** What the payer and the console see. */
  label: string;
  /** How a payment becomes confirmed: by staff against the bank statement, or by the provider. */
  confirmation: 'staff' | 'provider';
  /** Why the route cannot be switched on as configured, or null when it can. */
  unavailable(s: ProviderSettings, env: PayEnv): string | null;
  /** Check and normalise what the console sent. Throws HttpError 422 when it is not valid. */
  configure(input: Record<string, unknown>, env: PayEnv): ProviderSettings;
  /** What the payer is shown to make the payment. */
  instructions(p: Payable, s: ProviderSettings, env: PayEnv): Instructions;
}

/** An email-address PayID, as the NPP registers them (lower case, at most 256 characters). */
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const DOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** The council's default CivicMAPS PayID identity: <council>@<domain>, when a domain is set. */
export function defaultPayId(env: PayEnv): string | undefined {
  const domain = env.payIdDomain?.trim().toLowerCase();
  return domain && DOMAIN.test(domain) ? `${env.council}@${domain}` : undefined;
}

const enabledOf = (input: Record<string, unknown>) => {
  if (typeof input.enabled !== 'boolean') throw new HttpError(422, 'invalid', 'enabled must be true or false.');
  return input.enabled;
};

const payid: PayProvider = {
  kind: 'payid',
  label: 'PayID',
  confirmation: 'staff',
  unavailable: (s, env) => {
    const id = s.payId ?? defaultPayId(env);
    if (!id) return 'Enter the council\'s PayID (or set PLATEWATCH_PAYID_DOMAIN for the CivicMAPS default).';
    if (!s.payeeName) return 'Enter the payee name the bank shows for this PayID.';
    return null;
  },
  configure: (input, env) => {
    const enabled = enabledOf(input);
    const raw = str(input.payId, 300).trim().toLowerCase();
    if (raw && (raw.length > 256 || !EMAIL.test(raw))) throw new HttpError(422, 'invalid', 'The PayID must be an email address.');
    const payeeName = str(input.payeeName, 200).trim().replace(/\s+/g, ' ');
    if (payeeName.length > 140) throw new HttpError(422, 'invalid', 'The payee name is at most 140 characters.');
    const s: ProviderSettings = { enabled, ...(raw && raw !== defaultPayId(env) ? { payId: raw } : {}), ...(payeeName ? { payeeName } : {}) };
    return s;
  },
  instructions: (p, s, env) => ({
    kind: 'payid', amountCents: p.amountCents, reference: p.number, payId: s.payId ?? defaultPayId(env)!, payeeName: s.payeeName!,
  }),
};

const payto: PayProvider = {
  kind: 'payto',
  label: 'PayTo',
  confirmation: 'provider',
  unavailable: () => 'PayTo needs a PayTo provider (the council\'s bank or a payments provider) connected first.',
  configure: (input) => ({ enabled: enabledOf(input) }),
  instructions: () => {
    throw new HttpError(503, 'unavailable', 'PayTo is not available yet.');
  },
};

const test: PayProvider = {
  kind: 'test',
  label: 'Test payment',
  confirmation: 'provider',
  unavailable: (_s, env) => (env.testProvider ? null : 'Only on a development server (PLATEWATCH_PAYMENT_PROVIDER=test).'),
  configure: (input) => ({ enabled: enabledOf(input) }),
  instructions: (p) => ({ kind: 'test', amountCents: p.amountCents, reference: p.number }),
};

export const PROVIDERS: Record<ProviderKind, PayProvider> = { payid, payto, test };

export const isProviderKind = (v: unknown): v is ProviderKind => typeof v === 'string' && (PROVIDER_KINDS as readonly string[]).includes(v);

/** The routes the portal offers: switched on and usable as configured, in a fixed order. */
export function enabledProviders(settings: PaySettings, env: PayEnv): PayProvider[] {
  return PROVIDER_KINDS.map((k) => PROVIDERS[k]).filter((p) => {
    const s = settings[p.kind];
    return !!s?.enabled && p.unavailable(s, env) === null;
  });
}

/**
 * Apply the console's change to the stored settings. A route can be switched on only when it is
 * usable; switching off always works. Routes the change leaves out are kept as they were.
 */
export function updateSettings(current: PaySettings, change: Record<string, unknown>, env: PayEnv): PaySettings {
  const next: PaySettings = { ...current };
  for (const [kind, input] of Object.entries(change)) {
    if (!isProviderKind(kind)) throw new HttpError(422, 'invalid', `Unknown payment route: ${kind.slice(0, 40)}.`);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(422, 'invalid', `${kind} settings must be an object.`);
    const p = PROVIDERS[kind];
    const s = p.configure(input as Record<string, unknown>, env);
    const why = s.enabled ? p.unavailable(s, env) : null;
    if (why) throw new HttpError(422, 'unavailable', `${p.label} cannot be switched on: ${why}`);
    next[kind] = s;
  }
  return next;
}
