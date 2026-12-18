/**
 * The pay-your-fine portal (owner 17/12/2026): one page for every service, each branch at its own
 * link, /pay/<council>/<branch>/. The payer enters the infringement number and the number plate,
 * sees the notice (a copy of it and the photos taken at issue, nothing else: owner 16/12/2026) and
 * pays by a route the branch has switched on (server/pay/providers.ts).
 *
 * Public routes, under /api/public/pay/<council>/<branch>/, carry the number and the plate in the
 * JSON body of every request (never in a URL). Failed look-ups are limited per address.
 *
 * Console routes, under /api/console/pay: the switch (compliance lead), the payments, and the
 * confirmation that marks a notice paid.
 */
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { HttpError, MANAGER_ROLES, send, str, type Ctx, type Router, type StaffRole } from '../http';
import { txChanges, type Db, type Tx } from '../db';
import { recordInfringementEvent } from '../verify';
import { acceptedAmendments } from '../amendments';
import { applyAmendments } from '../../src/lib/evidenceAmend';
import { dueDate, penaltyFor, catalogueOffence } from '../../src/lib/offenceCatalogue';
import { formatInfringementNumber } from '../../src/lib/infringement';
import { zplCopy } from '../../src/lib/noticeCopy';
import { noticeZpl } from '../../src/lib/zpl';
import { plateKey } from '../../src/lib/plate';
import type { PhotoStorage } from '../photoStorage';
import type { IssuedRecord } from '../../src/lib/types';
import { enabledProviders, isProviderKind, PROVIDERS, PROVIDER_KINDS, defaultPayId, updateSettings, type PayEnv, type PaySettings } from './providers';

export interface PayConfig {
  /** The branch this context serves: the link is /pay/<council>/<branchKey>/. */
  branchKey: string;
  branchName?: string;
  councilName: string;
  /** Where a payer asks the council to review the notice (the public notices page), when it is on. */
  reviewPath?: string;
  /** The council's time zone: the page shows every time in it, wherever the payer is. */
  timeZone?: string;
  /** PLATEWATCH_PAYID_DOMAIN: the council's default PayID is <council>@<domain>. */
  payIdDomain?: string;
  /** PLATEWATCH_PAYMENT_PROVIDER=test: the test route may be switched on. */
  testProvider?: boolean;
  /**
   * PLATEWATCH_TRUST_PROXY=on: behind a load balancer, the payer's address is the last
   * X-Forwarded-For hop. Off: the connection's address (a client could set the header itself).
   */
  trustProxy?: boolean;
  /** Failed look-ups allowed per address in `lookupWindowMs` (default 10 in 15 minutes). */
  lookupFailures?: number;
  lookupWindowMs?: number;
}

interface Deps {
  council: string;
  now: () => number;
  photos?: PhotoStorage;
  staffAuth: (c: Ctx, roles?: readonly StaffRole[]) => Promise<NonNullable<Ctx['staff']>>;
  audit: (c: Ctx, action: string, entity: string, id: string, data?: unknown) => Promise<unknown>;
}

/** Statuses a payer may see: in force (payable), paid, or withdrawn. Anything else reads as not found. */
const PAYABLE = ['issued', 'void_requested'];
const SHOWN = [...PAYABLE, 'paid', 'voided', 'cancelled'];
/** The photos a payer sees: taken at issue, still on the record. Never the ticket photo. */
const CUSTOMER_ROLES_EXCLUDED = new Set(['payment_ticket', 'notice_affixed']);

const NOT_FOUND = new HttpError(404, 'not_found', 'No notice matches that infringement number and number plate. Check both and try again.');

/** Failed look-ups per address (in memory, per server; a multi-server deployment limits per server). */
class FailureLimit {
  private hits = new Map<string, number[]>();
  constructor(private readonly max: number, private readonly windowMs: number) {}
  check(key: string, now: number): void {
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
    if (recent.length) this.hits.set(key, recent);
    else this.hits.delete(key);
    if (recent.length >= this.max) throw new HttpError(429, 'too_many', 'Too many attempts. Try again in 15 minutes.');
  }
  fail(key: string, now: number): void {
    this.hits.set(key, [...(this.hits.get(key) ?? []), now]);
    if (this.hits.size > 50_000) this.hits.clear();
  }
}

/** The payer's address: with a trusted proxy, the last X-Forwarded-For hop (the one it appended). */
function clientOf(req: IncomingMessage, trustProxy: boolean): string {
  if (!trustProxy) return req.socket.remoteAddress || 'unknown';
  const xff = req.headers['x-forwarded-for'];
  const last = (Array.isArray(xff) ? xff.join(',') : xff ?? '').split(',').map((s) => s.trim()).filter(Boolean).pop();
  return last || req.socket.remoteAddress || 'unknown';
}

/** "00012 345678 901 2345 67" or with dashes: the 20 digits. */
export const normaliseNumber = (v: unknown): string => str(v, 64).replace(/[\s-]/g, '');

interface NoticeRow {
  number: string;
  status: string;
  plate: string | null;
  offence_code: string | null;
  issued_at: Date | null;
  paid_at: Date | null;
  record: IssuedRecord;
}

interface PaymentRow {
  id: string;
  number: string;
  provider: string;
  amount_cents: number;
  reference: string;
  status: string;
  instructions: Record<string, unknown>;
  created_at: Date;
  reported_at: Date | null;
  confirmed_at: Date | null;
  confirmed_by: string | null;
  provider_ref: string | null;
  cancelled_at: Date | null;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

const paymentJson = (p: PaymentRow) => ({
  id: p.id, number: p.number, provider: p.provider, amountCents: p.amount_cents, reference: p.reference, status: p.status,
  instructions: p.instructions, createdAt: iso(p.created_at), reportedAt: iso(p.reported_at), confirmedAt: iso(p.confirmed_at),
  confirmedBy: p.confirmed_by, providerRef: p.provider_ref, cancelledAt: iso(p.cancelled_at),
});

/** The payer's view of a payment: what to pay and where it is up to. */
const payerPayment = (p: PaymentRow) => ({ id: p.id, provider: p.provider, status: p.status, amountCents: p.amount_cents, reference: p.reference, instructions: p.instructions, reportedAt: iso(p.reported_at) });

export function registerPay(r: Router, db: Db, cfg: PayConfig, d: Deps): void {
  const env: PayEnv = { council: d.council, payIdDomain: cfg.payIdDomain, testProvider: cfg.testProvider };
  const limit = new FailureLimit(cfg.lookupFailures ?? 10, cfg.lookupWindowMs ?? 15 * 60_000);
  const portalPath = `/pay/${d.council}/${cfg.branchKey}/`;

  type SettingsRow = { providers: PaySettings; updated_by: string | null; updated_at: Date | null };
  const settingsOf = async (q: Pick<Db, 'query'> = db): Promise<SettingsRow> =>
    (await q.query<SettingsRow>('select providers, updated_by, updated_at from pay_settings')).rows[0] ?? { providers: {}, updated_by: null, updated_at: null };

  /** The public routes name this context's council and branch, or they do not exist here. */
  const here = (c: Ctx) => {
    if (c.params.council !== d.council || c.params.branch !== cfg.branchKey) throw new HttpError(404, 'not_found', 'No such payment page.');
  };

  /** The notice the payer named, when the plate matches it; a failed match counts against the address. */
  async function notice(c: Ctx, body: Record<string, unknown>, q: Pick<Db, 'query'> = db, lock = false): Promise<NoticeRow> {
    here(c);
    const who = clientOf(c.req, !!cfg.trustProxy);
    limit.check(who, d.now());
    const number = normaliseNumber(body.number);
    const plate = plateKey(str(body.plate, 20));
    const row = /^\d{20}$/.test(number) && plate
      ? (await q.query<NoticeRow>(`select number, status, plate, offence_code, issued_at, paid_at, record from infringements where number = $1 and record is not null${lock ? ' for update' : ''}`, [number])).rows[0]
      : undefined;
    const vehiclePlate = row ? plateKey(String(row.plate ?? (row.record.vehicle as { registration?: string })?.registration ?? '')) : '';
    if (!row || !SHOWN.includes(row.status) || vehiclePlate !== plate) {
      limit.fail(who, d.now());
      throw NOT_FOUND;
    }
    return row;
  }

  const amountOf = (n: NoticeRow): number | null => {
    const issuedAt = n.record.issuedAt;
    return n.record.penalty?.cents ?? (n.offence_code && issuedAt ? penaltyFor(n.offence_code, d.council, issuedAt)?.cents ?? null : null);
  };

  async function customerPhotos(n: NoticeRow) {
    const state = applyAmendments(n.record, await acceptedAmendments(db, n.number));
    return state.photos.filter((p) => p.origin !== 'added' && !p.removed && !CUSTOMER_ROLES_EXCLUDED.has(p.role));
  }

  const openPayments = async (number: string, q: Pick<Db, 'query'> = db) =>
    (await q.query<PaymentRow>("select * from payments where number = $1 and status in ('awaiting_payment', 'reported') order by created_at", [number])).rows;

  /* ───────────── Public ───────────── */

  r.on('GET', '/api/public/pay/:council/:branch/info', async (c) => {
    here(c);
    const s = await settingsOf();
    return {
      council: d.council, councilName: cfg.councilName, branch: cfg.branchKey, branchName: cfg.branchName ?? null, timeZone: cfg.timeZone ?? 'Australia/Melbourne',
      reviewPath: cfg.reviewPath ?? null,
      providers: enabledProviders(s.providers, env).map((p) => ({ kind: p.kind, label: p.label })),
    };
  });

  r.on('POST', '/api/public/pay/:council/:branch/notice', async (c) => {
    const n = await notice(c, await c.body<Record<string, unknown>>());
    const record = n.record;
    const offence = n.offence_code ? catalogueOffence(n.offence_code) : undefined;
    const location = (record.handoff as { location?: { street?: string; fromStreet?: string; toStreet?: string; suburb?: string } }).location;
    let copy: string[] = [];
    try {
      copy = zplCopy(noticeZpl(record, { councilName: cfg.councilName })).flatMap((l) => (l.kind === 'text' ? [l.text] : []));
    } catch { /* a record the printer could not lay out: the summary still shows */ }
    const state = PAYABLE.includes(n.status) ? 'unpaid' : n.status === 'paid' ? 'paid' : 'withdrawn';
    const amountCents = amountOf(n);
    const s = await settingsOf();
    return {
      number: n.number, displayNumber: formatInfringementNumber(n.number), plate: n.plate, state, test: record.test === true,
      offence: { code: n.offence_code, wording: offence?.wording ?? null },
      issuedAt: record.issuedAt, offenceAt: record.offenceAt ?? null,
      location: location ? { street: location.street ?? null, fromStreet: location.fromStreet ?? null, toStreet: location.toStreet ?? null, suburb: location.suburb ?? null } : null,
      amountCents, dueDate: record.dueDate ?? dueDate(record.issuedAt), paidAt: iso(n.paid_at),
      copy,
      photos: (await customerPhotos(n)).map((p) => ({ id: p.id, role: p.role, capturedAt: p.capturedAt })),
      providers: state === 'unpaid' && amountCents ? enabledProviders(s.providers, env).map((p) => ({ kind: p.kind, label: p.label })) : [],
      payments: state === 'unpaid' ? (await openPayments(n.number)).map(payerPayment) : [],
    };
  });

  r.on('POST', '/api/public/pay/:council/:branch/photo', async (c) => {
    const body = await c.body<Record<string, unknown>>();
    const n = await notice(c, body);
    const photoId = str(body.photoId, 200);
    const p = (await customerPhotos(n)).find((x) => x.id === photoId);
    if (!p) throw new HttpError(404, 'not_found', 'No such photo on this notice.');
    type Bytes = { bytes: Buffer | null; storage_key: string | null; mime: string };
    const row = p.origin === 'scan'
      ? (await db.query<Bytes>('select bytes, storage_key, mime from evidence where scan_id = $1', [p.scanId])).rows[0]
      : (await db.query<Bytes>('select bytes, storage_key, mime from infringement_photos where number = $1 and photo_id = $2', [n.number, p.id])).rows[0];
    const bytes = row?.storage_key && d.photos ? await d.photos.get(row.storage_key).catch(() => null) : row?.bytes;
    if (!row || !bytes) throw new HttpError(404, 'not_found', 'This photo is not available yet.');
    const mime = /^image\/(jpeg|png|webp)$/.test(row.mime) ? row.mime : 'application/octet-stream';
    send(c.res, 200, bytes, { 'Content-Type': mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  });

  r.on('POST', '/api/public/pay/:council/:branch/payments', async (c) => {
    const body = await c.body<Record<string, unknown>>();
    if (!isProviderKind(body.provider)) throw new HttpError(422, 'invalid', 'Choose how to pay.');
    const kind = body.provider;
    return txChanges(db, async (q) => {
      const n = await notice(c, body, q, true);
      if (!PAYABLE.includes(n.status)) throw new HttpError(409, 'state', n.status === 'paid' ? 'This notice is already paid.' : 'This notice cannot be paid.');
      const s = await settingsOf(q);
      const provider = enabledProviders(s.providers, env).find((p) => p.kind === kind);
      if (!provider) throw new HttpError(409, 'unavailable', 'That way to pay is not available.');
      const amountCents = amountOf(n);
      if (!amountCents) throw new HttpError(409, 'amount', 'Contact the council for the amount to pay.');
      const open = (await openPayments(n.number, q)).find((p) => p.provider === kind);
      if (open) return { payment: payerPayment(open) };
      const instructions = provider.instructions({ number: n.number, amountCents, councilName: cfg.councilName }, s.providers[kind]!, env);
      const row = (await q.query<PaymentRow>(
        "insert into payments (id, number, provider, amount_cents, reference, status, instructions) values ($1,$2,$3,$4,$5,'awaiting_payment',$6) returning *",
        [randomUUID(), n.number, kind, amountCents, instructions.reference, JSON.stringify(instructions)],
      )).rows[0]!;
      await recordInfringementEvent(q, n.number, { actor: 'payer', role: 'public', action: 'payment_started', reason: `${provider.label} ${(amountCents / 100).toFixed(2)}`, data: { paymentId: row.id, provider: kind } });
      return { payment: payerPayment(row) };
    });
  });

  /** The payer says they have paid. Recorded for staff; it never marks the notice paid. */
  r.on('POST', '/api/public/pay/:council/:branch/payments/:id/reported', async (c) => {
    const n = await notice(c, await c.body<Record<string, unknown>>());
    const row = (await db.query<PaymentRow>(
      "update payments set status = 'reported', reported_at = now() where id::text = $1 and number = $2 and status in ('awaiting_payment', 'reported') returning *",
      [c.params.id, n.number],
    )).rows[0];
    if (!row) throw new HttpError(404, 'not_found', 'No open payment matches.');
    return { payment: payerPayment(row) };
  });

  /** Development: the test route's stand-in for a provider's "payment received" event. */
  r.on('POST', '/api/public/pay/:council/:branch/payments/:id/simulate', async (c) => {
    if (!cfg.testProvider) throw new HttpError(404, 'not_found', 'No such endpoint.');
    const body = await c.body<Record<string, unknown>>();
    return txChanges(db, async (q) => {
      const n = await notice(c, body, q, true);
      const p = (await openPayments(n.number, q)).find((x) => x.id === c.params.id);
      if (!p || p.provider !== 'test') throw new HttpError(404, 'not_found', 'No open test payment matches.');
      await confirm(q, p, { actor: 'Test provider', role: 'provider', providerRef: `TEST-${p.id.slice(0, 8)}`, data: { simulated: true } });
      return { state: 'paid' };
    });
  });

  /**
   * Confirm a payment: the payment is confirmed, the notice paid, any other open payment on it
   * cancelled. The notice must be in force (a void request is decided first).
   */
  async function confirm(q: Tx, p: PaymentRow, by: { actor: string; role: string; providerRef: string; data?: Record<string, unknown> }): Promise<void> {
    const inf = (await q.query<{ status: string }>('select status from infringements where number = $1 for update', [p.number])).rows[0];
    if (!inf) throw new HttpError(404, 'not_found', 'No such infringement.');
    if (inf.status === 'void_requested') throw new HttpError(409, 'state', 'Decide the void request before confirming a payment.');
    if (inf.status !== 'issued') throw new HttpError(409, 'state', `A ${inf.status} infringement cannot be paid.`);
    await q.query(
      "update payments set status = 'confirmed', confirmed_at = now(), confirmed_by = $2, provider_ref = $3, confirmation = $4 where id = $1",
      [p.id, by.actor, by.providerRef, JSON.stringify(by.data ?? {})],
    );
    await q.query("update payments set status = 'cancelled', cancelled_at = now(), cancelled_by = 'paid by another payment' where number = $1 and id <> $2 and status in ('awaiting_payment', 'reported')", [p.number, p.id]);
    await q.query("update infringements set status = 'paid', paid_at = now(), updated_at = now(), change_no = nextval('change_seq') where number = $1", [p.number]);
    const label = isProviderKind(p.provider) ? PROVIDERS[p.provider].label : p.provider;
    await recordInfringementEvent(q, p.number, {
      actor: by.actor, role: by.role, action: 'payment_confirmed', from: 'issued', to: 'paid',
      reason: `${label} payment ${by.providerRef}`, data: { paymentId: p.id, provider: p.provider, amountCents: p.amount_cents, providerRef: by.providerRef },
    });
  }

  /* ───────────── Console ───────────── */

  r.on('GET', '/api/console/pay', async (c) => {
    await d.staffAuth(c);
    const s = await settingsOf();
    return {
      portalPath, councilName: cfg.councilName, branch: cfg.branchKey,
      updatedBy: s.updated_by, updatedAt: iso(s.updated_at),
      providers: PROVIDER_KINDS.map((k) => {
        const p = PROVIDERS[k];
        const settings = s.providers[k] ?? { enabled: false };
        return {
          kind: k, label: p.label, confirmation: p.confirmation, settings,
          live: !!settings.enabled && p.unavailable(settings, env) === null,
          unavailable: p.unavailable({ ...settings, enabled: true }, env),
          ...(k === 'payid' ? { defaultPayId: defaultPayId(env) ?? null } : {}),
        };
      }),
    };
  });

  r.on('PUT', '/api/console/pay/settings', async (c) => {
    const staff = await d.staffAuth(c, ['compliance_lead']);
    const b = await c.body<{ providers?: Record<string, unknown> }>();
    if (!b.providers || typeof b.providers !== 'object' || Array.isArray(b.providers)) throw new HttpError(422, 'invalid', 'providers is required.');
    const before = (await settingsOf()).providers;
    const next = updateSettings(before, b.providers, env);
    await db.query(
      `insert into pay_settings (id, providers, updated_by, updated_at) values (true, $1, $2, now())
       on conflict (id) do update set providers = excluded.providers, updated_by = excluded.updated_by, updated_at = now()`,
      [JSON.stringify(next), `${staff.name} (${staff.id})`],
    );
    await d.audit(c, 'pay_settings_saved', 'pay_settings', cfg.branchKey, { before, after: next });
    return { providers: next };
  });

  r.on('GET', '/api/console/pay/payments', async (c) => {
    await d.staffAuth(c);
    const status = c.url.searchParams.get('status');
    const open = status === 'open';
    const rows = await db.query<PaymentRow>(
      `select * from payments ${open ? "where status in ('awaiting_payment', 'reported')" : status ? 'where status = $1' : ''} order by created_at desc limit 300`,
      status && !open ? [status] : [],
    );
    return { payments: rows.rows.map(paymentJson) };
  });

  /**
   * Staff confirm a payment that reached the council's account (PayID: from the bank statement,
   * matched by the reference). The amount received must be the amount asked for.
   */
  r.on('POST', '/api/console/pay/payments/:id/confirm', async (c) => {
    const staff = await d.staffAuth(c, MANAGER_ROLES);
    const b = await c.body<{ bankReference?: string; amountCents?: number }>();
    const providerRef = str(b.bankReference, 120).trim();
    if (!providerRef) throw new HttpError(422, 'invalid', 'Enter the bank\'s transaction reference.');
    const out = await txChanges(db, async (q) => {
      const p = (await q.query<PaymentRow>('select * from payments where id::text = $1 for update', [c.params.id])).rows[0];
      if (!p) throw new HttpError(404, 'not_found', 'No such payment.');
      if (!['awaiting_payment', 'reported'].includes(p.status)) throw new HttpError(409, 'state', `This payment is ${p.status}.`);
      if (p.provider !== 'payid') throw new HttpError(409, 'provider', 'This payment is confirmed by its provider, not by staff.');
      if (b.amountCents !== p.amount_cents) throw new HttpError(422, 'amount', `The amount received must be the amount asked for (${(p.amount_cents / 100).toFixed(2)}).`);
      await confirm(q, p, { actor: staff.name, role: staff.role, providerRef, data: { amountCents: b.amountCents, confirmedBy: staff.id } });
      return { number: p.number };
    });
    await d.audit(c, 'payment_confirmed', 'payment', c.params.id!, { number: out.number, bankReference: providerRef });
    return { status: 'confirmed', number: out.number };
  });

  r.on('POST', '/api/console/pay/payments/:id/cancel', async (c) => {
    const staff = await d.staffAuth(c, MANAGER_ROLES);
    const b = await c.body<{ note?: string }>();
    const row = (await db.query<PaymentRow>(
      "update payments set status = 'cancelled', cancelled_at = now(), cancelled_by = $2 where id::text = $1 and status in ('awaiting_payment', 'reported') returning *",
      [c.params.id, `${staff.name} (${staff.id})`],
    )).rows[0];
    if (!row) throw new HttpError(404, 'not_found', 'No open payment matches.');
    await d.audit(c, 'payment_cancelled', 'payment', c.params.id!, { number: row.number, note: str(b.note, 500) || null });
    return { payment: paymentJson(row) };
  });
}
