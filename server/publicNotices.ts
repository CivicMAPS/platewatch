/**
 * Public infringement look-up (owner 16/12/2026). A customer enters the infringement number and the
 * vehicle registration and sees the customer pack, with two options: Pay now and Request a review.
 *
 * The customer pack is exactly:
 * - a copy of the notice, rebuilt from the signed issue record (the same text the printer received);
 * - the photos attached to the notice at issue: the scan evidence and the photos taken in the issue
 *   wizard, less any the officer removed. Photos added after the issue, the notice-on-windscreen
 *   photo, notes and the rest of the evidence package are never in it. They are provided only if the
 *   customer elects to have the matter heard in court;
 * - where the offence happened (the street details and the issue scan's position, for a map tile).
 *
 * Rules: the number and the registration must both match, inside this council; a wrong pair and an
 * unknown number give the same answer, and attempts are rate limited per address and per number, so
 * the look-up cannot be used to list notices. Only issued, void-requested and paid notices are found.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { applyAmendments } from '../src/lib/evidenceAmend';
import { zplCopy, type CopyLine } from '../src/lib/noticeCopy';
import { plateKey } from '../src/lib/plate';
import type { IssuedRecord } from '../src/lib/types';
import { noticeZpl } from '../src/lib/zpl';
import { acceptedAmendments } from './amendments';
import { tx, txChanges, type Db } from './db';
import { HttpError, send, str, type Ctx, type Router } from './http';
import type { PhotoStorage } from './photoStorage';
import { verifyStripeSignature, type StripeClient, type StripeConfig } from './stripe';
import { recordInfringementEvent } from './verify';

export interface PublicNoticesConfig {
  council: string;
  councilName: string;
  timeZone: string;
  photos?: PhotoStorage;
  now: () => number;
  /** Signs the short-lived photo links. */
  linkSecret: string;
  stripe?: { client: StripeClient; config: StripeConfig };
  audit: (c: Ctx, action: string, entity: string, id: string, data?: unknown) => Promise<unknown>;
  /** Review R07: only notices of the server's mode class are paid online (test on a test server, operational on a live one). */
  caseClass: 'test' | 'operational';
  /** Classes what is still unclassed (rolling-deploy notices) before a notice is looked up (review round 16). */
  classify?: () => Promise<unknown>;
}

const FINDABLE = new Set(['issued', 'void_requested', 'paid']);
const NOT_FOUND = 'No notice matches that infringement number and registration. Check both and try again.';
const PHOTO_LINK_MS = 15 * 60_000;
const ROLE_TITLE: Record<string, string> = {
  first_sighting: 'First sighting', current_scan: 'At the time of the offence', vehicle: 'Vehicle', plate: 'Number plate',
  signage: 'Signage', tyre_valve: 'Tyre valve', context: 'Position in the space', other: 'Photo',
};
export const REVIEW_GROUNDS = ['incorrect_details', 'not_an_offence', 'exceptional_circumstances', 'person_unaware', 'other'] as const;

/** Sliding-window attempt counter, in memory (one server task); a restart clears it. */
export class AttemptLimiter {
  private hits = new Map<string, number[]>();
  constructor(private readonly max: number, private readonly windowMs: number) {}
  /** Records an attempt; false when the key is over its limit. */
  take(key: string, now: number): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
    const ok = recent.length < this.max;
    if (ok) recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (!v.some((t) => t > now - this.windowMs)) this.hits.delete(k);
    return ok;
  }
}

/** The client's address: the load balancer's first X-Forwarded-For hop, else the socket. */
export function clientAddress(c: Pick<Ctx, 'req'>): string {
  const fwd = c.req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
  return first || c.req.socket.remoteAddress || 'unknown';
}

/** Today's date (yyyy-mm-dd) in the council's time zone. */
export function councilDate(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

export function photoLinkToken(secret: string, council: string, number: string, photoId: string, expires: number): string {
  const sig = createHmac('sha256', secret).update(`${council}|${number}|${photoId}|${expires}`).digest('base64url');
  return `${expires}.${sig}`;
}

export function photoLinkValid(secret: string, council: string, number: string, photoId: string, token: string, now: number): boolean {
  const [exp, sig] = token.split('.', 2);
  const expires = Number(exp);
  if (!sig || !Number.isFinite(expires) || expires < now || expires > now + PHOTO_LINK_MS * 2) return false;
  const want = Buffer.from(photoLinkToken(secret, council, number, photoId, expires).split('.')[1]!);
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

export interface CustomerPhoto { id: string; title: string; capturedAt: string | null; kind: 'evidence' | 'issue'; scanId?: string; photoId?: string }

/** The photos attached to the notice at issue, as the customer may see them (none added or removed later). */
export async function customerPhotos(db: Db, number: string, record: IssuedRecord): Promise<CustomerPhoto[]> {
  return customerPack(record, await acceptedAmendments(db, number));
}

/** Pure: scan evidence and issue-wizard photos, less removed ones; never added photos, the affixed notice or the ticket. */
export function customerPack(record: Pick<IssuedRecord, 'handoff' | 'photos'>, amendments: Parameters<typeof applyAmendments>[1]): CustomerPhoto[] {
  const pkg = applyAmendments(record, amendments);
  return pkg.photos
    .filter((p) => p.origin !== 'added' && !p.removed && p.role !== 'payment_ticket')
    .map((p) => p.origin === 'scan'
      ? { id: `e.${p.scanId}`, title: ROLE_TITLE[p.role] ?? 'Photo', capturedAt: p.capturedAt ?? null, kind: 'evidence' as const, scanId: p.scanId! }
      : { id: `p.${p.id}`, title: ROLE_TITLE[p.role] ?? 'Photo', capturedAt: p.capturedAt ?? p.photo?.capturedAt ?? null, kind: 'issue' as const, photoId: p.id });
}

/** The customer's copy of the notice: the printed text, rebuilt from the signed record. */
export function noticeCopy(record: IssuedRecord, councilName: string): CopyLine[] {
  try {
    return zplCopy(noticeZpl(record, { councilName }));
  } catch {
    return [];
  }
}

/** Where the offence occurred: the scan's fix, else the point in the signed hand-off; 5 dp (about 1 m). */
export function offencePoint(scan: { lat: number | null; lng: number | null } | undefined, loc: Record<string, unknown>): { lat: number; lng: number } | null {
  const round = (n: number) => Math.round(n * 1e5) / 1e5;
  const ok = (lat: unknown, lng: unknown): lat is number => typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  if (scan && ok(scan.lat, scan.lng)) return { lat: round(scan.lat), lng: round(scan.lng as number) };
  if (ok(loc.lat, loc.lng)) return { lat: round(loc.lat), lng: round(loc.lng as number) };
  return null;
}

type Row = Record<string, unknown> & { number: string; status: string; plate: string | null; record: IssuedRecord | null; scan_id: string; paid_at: Date | null };

export function registerPublicNotices(r: Router, db: Db, cfg: PublicNoticesConfig): void {
  const perAddress = new AttemptLimiter(30, 15 * 60_000);
  const perNumber = new AttemptLimiter(10, 60 * 60_000);

  const council = (c: Ctx) => {
    if (c.params.council !== cfg.council) throw new HttpError(404, 'not_found', NOT_FOUND);
  };
  /** The notice for this number and registration, or the same not-found for every miss. */
  const find = async (c: Ctx, plate: unknown): Promise<Row> => {
    council(c);
    const now = cfg.now();
    if (!perAddress.take(clientAddress(c), now)) throw new HttpError(429, 'too_many', 'Too many attempts. Try again in 15 minutes.');
    const number = (c.params.number ?? '').replace(/\s+/g, '');
    const key = plateKey(str(plate, 16));
    // Best effort: a failure here never stops a motorist seeing the notice.
    await cfg.classify?.().catch(() => undefined);
    const row = /^\d{20}$/.test(number) && key
      ? (await db.query<Row>('select * from infringements where number = $1', [number])).rows[0]
      : undefined;
    if (!row || !row.record || !FINDABLE.has(row.status) || plateKey(row.plate ?? '') !== key) {
      if (/^\d{20}$/.test(number) && !perNumber.take(number, now)) throw new HttpError(429, 'too_many', 'Too many attempts. Try again later.');
      throw new HttpError(404, 'not_found', NOT_FOUND);
    }
    return row;
  };

  const paidOnline = async (number: string) =>
    (await db.query<{ settled_at: Date }>("select settled_at from notice_payments where number = $1 and status = 'paid' order by settled_at desc limit 1", [number])).rows[0];
  const openReview = async (number: string) =>
    (await db.query<{ reference: string; status: string; created_at: Date }>("select reference, status, created_at from review_requests where number = $1 order by created_at desc limit 1", [number])).rows[0];

  /** Whether the notice can be paid online now, and why not. */
  const payable = (row: Row): { ok: true; cents: number } | { ok: false; reason: string } => {
    const rec = row.record!;
    if (row.status === 'paid') return { ok: false, reason: 'paid' };
    if (row.status !== 'issued') return { ok: false, reason: 'unavailable' };
    if (row.case_class !== cfg.caseClass) return { ok: false, reason: 'unavailable' };
    if (!rec.penalty?.cents || rec.penalty.cents <= 0) return { ok: false, reason: 'no_amount' };
    if (rec.dueDate && councilDate(cfg.now(), cfg.timeZone) > rec.dueDate) return { ok: false, reason: 'overdue' };
    if (!cfg.stripe || !cfg.stripe.config.accounts[cfg.council]) return { ok: false, reason: 'not_configured' };
    if (rec.test && cfg.stripe.config.live) return { ok: false, reason: 'test_notice' };
    return { ok: true, cents: rec.penalty.cents };
  };

  r.on('POST', '/api/public/:council/notices/:number/lookup', async (c) => {
    const body = await c.body<{ plate?: unknown }>();
    const row = await find(c, body.plate);
    const rec = row.record!;
    const now = cfg.now();
    const photos = await customerPhotos(db, row.number, rec);
    const scan = (await db.query<{ lat: number | null; lng: number | null }>('select lat, lng from scans where id = $1', [row.scan_id])).rows[0];
    const loc = (rec.handoff as { location?: Record<string, unknown> }).location ?? {};
    const pay = payable(row);
    const paid = await paidOnline(row.number);
    const review = await openReview(row.number);
    const expires = now + PHOTO_LINK_MS;
    await cfg.audit(c, 'public_lookup', 'infringement', row.number);
    return {
      number: row.number,
      council: cfg.councilName,
      test: !!rec.test,
      offenceCode: rec.offenceCode,
      issuedAt: rec.issuedAt,
      offenceAt: rec.offenceAt ?? rec.timeFrom,
      dueDate: rec.dueDate ?? null,
      penaltyCents: rec.penalty?.cents ?? null,
      status: row.status === 'paid' ? 'paid' : review?.status === 'submitted' ? 'under_review' : 'unpaid',
      paidAt: (paid?.settled_at ?? row.paid_at)?.toISOString() ?? null,
      payOnline: pay.ok,
      ...(pay.ok ? {} : { payOnlineReason: pay.reason }),
      review: review ? { reference: review.reference, status: review.status, submittedAt: review.created_at.toISOString() } : null,
      canRequestReview: row.status !== 'paid' && review?.status !== 'submitted',
      location: {
        street: str(loc.street, 120) || null, fromStreet: str(loc.fromStreet, 120) || null, toStreet: str(loc.toStreet, 120) || null,
        side: str(loc.side, 40) || null, suburb: str(loc.suburb, 80) || null,
        point: offencePoint(scan, loc),
      },
      notice: noticeCopy(rec, cfg.councilName),
      photos: photos.map((p) => ({
        id: p.id, title: p.title, capturedAt: p.capturedAt,
        url: `/api/public/${encodeURIComponent(cfg.council)}/notices/${row.number}/photos/${encodeURIComponent(p.id)}?t=${photoLinkToken(cfg.linkSecret, cfg.council, row.number, p.id, expires)}`,
      })),
    };
  });

  r.on('GET', '/api/public/:council/notices/:number/photos/:photoId', async (c) => {
    council(c);
    const { number, photoId } = c.params as { number: string; photoId: string };
    if (!photoLinkValid(cfg.linkSecret, cfg.council, number, photoId, c.url.searchParams.get('t') ?? '', cfg.now())) {
      throw new HttpError(403, 'expired', 'This photo link has expired. Look up the notice again.');
    }
    const row = (await db.query<Row>('select * from infringements where number = $1', [number])).rows[0];
    if (!row?.record || !FINDABLE.has(row.status)) throw new HttpError(404, 'not_found', 'Not found.');
    // The link is checked against the pack as it stands now: a photo removed since is not served.
    const photo = (await customerPhotos(db, number, row.record)).find((p) => p.id === photoId);
    if (!photo) throw new HttpError(404, 'not_found', 'Not found.');
    const stored = photo.kind === 'evidence'
      ? (await db.query<{ bytes: Buffer | null; storage_key: string | null; mime: string }>('select bytes, storage_key, mime from evidence where scan_id = $1', [photo.scanId])).rows[0]
      : (await db.query<{ bytes: Buffer | null; storage_key: string | null; mime: string }>('select bytes, storage_key, mime from infringement_photos where number = $1 and photo_id = $2', [number, photo.photoId])).rows[0];
    const bytes = stored?.storage_key && cfg.photos ? await cfg.photos.get(stored.storage_key).catch(() => null) : stored?.bytes;
    if (!stored || !bytes) throw new HttpError(404, 'not_found', 'This photo is not available yet.');
    send(c.res, 200, bytes, { 'Content-Type': stored.mime, 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  });

  r.on('POST', '/api/public/:council/notices/:number/checkout', async (c) => {
    const body = await c.body<{ plate?: unknown }>();
    const row = await find(c, body.plate);
    const pay = payable(row);
    if (!pay.ok) throw new HttpError(409, 'not_payable', pay.reason === 'overdue' ? 'The due date has passed. Contact the council to pay this notice.' : pay.reason === 'paid' ? 'This notice is already paid.' : 'Online payment is not available for this notice. Contact the council.', { reason: pay.reason });
    if (await paidOnline(row.number)) throw new HttpError(409, 'not_payable', 'This notice is already paid.', { reason: 'paid' });
    const stripe = cfg.stripe!;
    const account = stripe.config.accounts[cfg.council]!;
    const id = randomUUID();
    const back = `${stripe.config.publicUrl}/notices/?council=${encodeURIComponent(cfg.council)}&number=${row.number}`;
    let session;
    try {
      session = await stripe.client.createCheckout({
        account, amountCents: pay.cents, number: row.number, council: cfg.council, idempotencyKey: id,
        description: `${cfg.councilName} infringement ${row.number}`,
        successUrl: `${back}&payment=done`, cancelUrl: `${back}&payment=cancelled`,
      });
    } catch (e) {
      console.error('[public-notices] checkout', (e as Error).message);
      throw new HttpError(503, 'payments_unavailable', 'Online payment is not available right now. Try again later.');
    }
    await db.query('insert into notice_payments (id, number, provider, account, session_id, amount_cents, livemode) values ($1,$2,$3,$4,$5,$6,$7)',
      [id, row.number, 'stripe', account, session.id, pay.cents, session.livemode]);
    await cfg.audit(c, 'public_checkout', 'infringement', row.number, { sessionId: session.id, amountCents: pay.cents });
    return { url: session.url };
  });

  r.on('POST', '/api/public/:council/notices/:number/review', async (c) => {
    const body = await c.body<Record<string, unknown>>();
    const row = await find(c, body.plate);
    if (row.status === 'paid') throw new HttpError(409, 'paid', 'A paid notice cannot be reviewed.');
    const grounds = str(body.grounds, 40);
    if (!(REVIEW_GROUNDS as readonly string[]).includes(grounds)) throw new HttpError(422, 'invalid', 'Choose the grounds for your review.');
    const explanation = str(body.explanation, 4000).trim();
    const name = str(body.name, 120).trim();
    const email = str(body.email, 200).trim();
    const phone = str(body.phone, 30).trim();
    if (explanation.length < 10) throw new HttpError(422, 'invalid', 'Tell us why the notice should be reviewed.');
    if (!name) throw new HttpError(422, 'invalid', 'Enter your name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(422, 'invalid', 'Enter a valid email address.');
    const year = councilDate(cfg.now(), cfg.timeZone).slice(0, 4);
    const out = await tx(db, async (q) => {
      const seq = (await q.query<{ n: string }>("select nextval('review_reference_seq') as n")).rows[0]!.n;
      const reference = `RR-${year}-${seq.padStart(6, '0')}`;
      try {
        await q.query('insert into review_requests (id, reference, number, grounds, explanation, name, email, phone) values ($1,$2,$3,$4,$5,$6,$7,$8)',
          [randomUUID(), reference, row.number, grounds, explanation, name, email, phone || null]);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'review_open', 'A review request for this notice is already open.');
        throw e;
      }
      await recordInfringementEvent(q, row.number, { actor: 'Customer (online)', role: 'public', action: 'review_requested', reason: grounds, data: { reference } });
      return { reference };
    });
    await cfg.audit(c, 'public_review_request', 'infringement', row.number, { reference: out.reference });
    return out;
  });
}

/* ─────────────────────────── Stripe webhook (front router) ─────────────────────────── */

export interface PaymentContext { council: string; db: Db }

interface StripeEvent {
  id: string;
  type: string;
  account?: string;
  livemode?: boolean;
  data: { object: { id: string; payment_status?: string; amount_total?: number; currency?: string; metadata?: Record<string, string> } };
}

/**
 * One verified Stripe event. Only checkout.session.completed (paid) and async_payment_succeeded mark a
 * notice paid; expired and async_payment_failed close the attempt. Replays are answered from the row.
 * A payment for a notice that can no longer be paid (voided, or already paid) is kept and flagged
 * refund_required for finance, never silently dropped.
 */
export async function settleStripeEvent(raw: Buffer, signature: string | undefined, stripe: StripeConfig, contexts: readonly PaymentContext[], now: number): Promise<{ status: number; body: unknown }> {
  if (!verifyStripeSignature(raw, signature, stripe.webhookSecret, now)) return { status: 400, body: { error: 'signature', message: 'Signature does not verify.' } };
  let event: StripeEvent;
  try {
    event = JSON.parse(raw.toString('utf8')) as StripeEvent;
  } catch {
    return { status: 400, body: { error: 'json', message: 'Body is not valid JSON.' } };
  }
  const paidTypes = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded']);
  const closedTypes = new Set(['checkout.session.expired', 'checkout.session.async_payment_failed']);
  if (!paidTypes.has(event.type) && !closedTypes.has(event.type)) return { status: 200, body: { ignored: event.type } };
  const s = event.data?.object;
  const council = s?.metadata?.council ?? '';
  const number = s?.metadata?.number ?? '';
  if (!s?.id || stripe.accounts[council] !== event.account) return { status: 400, body: { error: 'account', message: 'Unknown council or connected account.' } };
  if (event.type === 'checkout.session.completed' && s.payment_status !== 'paid') return { status: 200, body: { pending: s.payment_status } };

  for (const ctx of contexts.filter((x) => x.council === council)) {
    const result = await txChanges(ctx.db, async (q) => {
      const pay = (await q.query<{ id: string; number: string; status: string; event_id: string | null; amount_cents: number; livemode: boolean }>(
        'select id, number, status, event_id, amount_cents, livemode from notice_payments where session_id = $1 for update', [s.id])).rows[0];
      if (!pay) return null;
      if (pay.event_id || pay.status !== 'created') return { status: 200, body: { replay: true, state: pay.status } };
      if (closedTypes.has(event.type)) {
        await q.query("update notice_payments set status = 'expired', event_id = $2, settled_at = now() where id = $1", [pay.id, event.id]);
        return { status: 200, body: { state: 'expired' } };
      }
      if (pay.number !== number || s.amount_total !== pay.amount_cents || (s.currency ?? '').toLowerCase() !== 'aud' || !!event.livemode !== pay.livemode) {
        await q.query("update notice_payments set status = 'refund_required', event_id = $2, settled_at = now(), problem = 'amount or details differ from the checkout' where id = $1", [pay.id, event.id]);
        return { status: 200, body: { state: 'refund_required' } };
      }
      const inf = (await q.query<{ status: string }>('select status from infringements where number = $1 for update', [pay.number])).rows[0];
      if (inf?.status !== 'issued') {
        await q.query("update notice_payments set status = 'refund_required', event_id = $2, settled_at = now(), problem = $3 where id = $1", [pay.id, event.id, `notice was ${inf?.status ?? 'missing'} when the payment arrived`]);
        await recordInfringementEvent(q, pay.number, { actor: 'Stripe (online)', role: 'system', action: 'payment_refund_required', reason: `Paid online while ${inf?.status ?? 'missing'}`, data: { sessionId: s.id, amountCents: pay.amount_cents } });
        return { status: 200, body: { state: 'refund_required' } };
      }
      await q.query("update notice_payments set status = 'paid', event_id = $2, settled_at = now() where id = $1", [pay.id, event.id]);
      await q.query("update infringements set status = 'paid', paid_at = now(), updated_at = now(), change_no = nextval('change_seq') where number = $1", [pay.number]);
      await recordInfringementEvent(q, pay.number, { actor: 'Stripe (online)', role: 'system', action: 'payment_recorded', from: 'issued', to: 'paid', reason: 'Paid online', data: { sessionId: s.id, amountCents: pay.amount_cents } });
      return { status: 200, body: { state: 'paid' } };
    });
    if (result) return result;
  }
  // Not ours (another server's session on the same account): acknowledge so Stripe stops retrying.
  return { status: 200, body: { ignored: 'unknown_session' } };
}

