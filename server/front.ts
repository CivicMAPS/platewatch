/**
 * WS4 front router (docs/plans/WS4-S1-plan.md §2, §4). One PlateWatch app per context; a request
 * reaches exactly one of them and nothing else.
 *
 * - `/api/auth/*` and `/api/accounts/*` are answered from the control schema (identity).
 * - With a session (`X-PlateWatch-Session`): the context is the one `X-CivicMAPS-Context` names,
 *   which must be one of the session's current grants (or the only grant when no header is sent).
 *   The officer comes from the session. Anything else is refused and audited.
 * - A handset always belongs to a council, signed in or not (owner 26/12/2026): the one its key is
 *   assigned to or registered with (`homeContext`). Its Code 1 is never refused for an expired or
 *   missing session (D32), and only ever reaches that council. Signed out, it follows its own there.
 * - Without a session (1.6.0 handsets, the console's roster pick): the legacy context only (D25, D31),
 *   each use counted (D36). Naming any other context is refused, and so is a handset of another council.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { principalFor, routeLabel, SESSION_HEADER, type Identity } from './identity';
import { attachPrincipal, limitToOwnAlerts } from './principal';
import type { Db } from './db';
import { applyCors, HttpError, readBody, send } from './http';
import { signedDevice } from './signedRequest';

export type RequestHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void> | void;

export interface FrontContext {
  id: string;
  legacy: boolean;
  handler: RequestHandler;
  /** Needed with identity: the context's pool (to check a device key for the Code 1 path). */
  db?: Pick<Db, 'query'>;
  councilId?: string;
  /** The context's council code: public notice look-ups (/api/public/<code>/…) reach only its contexts, and the
   * public pay page's link is /pay/<council>/<branch>/ with the branch's key. */
  councilCode?: string;
  branchKey?: string;
  /** Shown on the council's Pay / Apply / Report page (GET /api/public/pay/<council>). */
  councilName?: string;
  branchName?: string;
  /** Answers the Duress Alarm server (server/duressLink.ts), which proves itself with the branch's key. */
  duressLink?: RequestHandler;
}

export const CONTEXT_HEADER = 'x-civicmaps-context';
/** The public pay-your-fine portal and its API: no session, the context its link names (owner 17/12/2026). */
const PAY = /^\/(?:pay|api\/public\/pay)\/([a-z][a-z0-9-]{1,15})\/([a-z][a-z0-9-]{1,31})(?:\/|$)/;
/** The council's Pay / Apply / Report page and its own files: served by any context of the council. */
const PAY_HUB = /^\/pay\/([a-z][a-z0-9-]{1,15})(?:\/(?:[a-z0-9-]+\.(?:css|js))?)?$/;
/** The council's services, answered here: each branch's name and pay link. */
const PAY_SERVICES = /^\/api\/public\/pay\/([a-z][a-z0-9-]{1,15})\/?$/;
/**
 * What a handset may always send, on the old and the /api/safety names (D27, D32): raise, follow or
 * cancel its Code 1 or soft Code 1, report a hot-list hit and answer it.
 */
const CODE1 = /^\/api\/(code1(\/[^/]+\/(location|cancel))?|alerts\/soft-code1|hot-hits(\/[^/]+\/response)?|safety\/code1(\/[^/]+\/(location|cancel))?|safety\/hot-list-hits(\/[^/]+\/(soft-code1|response))?)$/;
/** The Duress Alarm link, and making or removing it: the context its path names. */
const DURESS_LINK = /^\/api\/duress-link\/([a-z][a-z0-9-]{1,15})\/([a-z][a-z0-9-]{1,31})(\/key)?$/;
/** Public answers, the same for every council: is the server there, and is there a newer app. */
const PUBLIC_INFO = /^\/api\/(health|app\/release(\/(apk|web)\/[^/]+)?)$/;
/** Where a handset reads the alerts it raised. */
const OWN_ALERTS = /^\/api\/(alerts\/live|safety\/alerts)$/;

/** 'local-laws' → 'Local laws': a branch's name when the control schema gives none. */
export const titleCase = (key: string) => (key.charAt(0).toUpperCase() + key.slice(1)).replace(/-/g, ' ');

function refuse(res: ServerResponse, status: number, error: string, message: string): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ error, message }));
}

const header = (req: IncomingMessage, name: string) => {
  const raw = req.headers[name];
  return ((Array.isArray(raw) ? raw[0] : raw) ?? '').trim();
};

export interface FrontOptions {
  /** The CORS policy the apps use, applied here to identity responses and to API preflights. */
  corsOrigins?: readonly string[];
  /** Stripe Connect events for every council (one endpoint for all connected accounts). */
  stripeWebhook?: (raw: Buffer, signature: string | undefined) => Promise<{ status: number; body: unknown }>;
}

export const STRIPE_WEBHOOK_PATH = '/api/payments/stripe/webhook';
const PUBLIC_NOTICE = /^\/api\/public\/([a-z0-9-]{1,32})\/notices\/(\d{20})\//;

export function createFront(contexts: readonly FrontContext[], identity?: Identity, opts: FrontOptions = {}): RequestHandler {
  const corsOrigins = opts.corsOrigins ?? ['*'];
  const legacy = contexts.find((c) => c.legacy);
  const byId = new Map(contexts.map((c) => [c.id, c]));

  const councilOf = (c: FrontContext) => c.councilId || c.councilCode || c.id;
  /** One council on this server: a handset it doesn't know can belong to no other. */
  const oneCouncil = new Set(contexts.map(councilOf)).size <= 1;

  /**
   * The context a handset belongs to, whether or not anyone is signed in on it: the council its key is
   * assigned to (kept from the first sign-in, D51), then the branch it is registered with, waiting and
   * revoked handsets included. With several, the one the request names, else the one last used. A key
   * nobody knows has no council, unless the server serves only one: none is guessed.
   */
  async function homeContext(req: IncomingMessage, named: string): Promise<FrontContext | undefined> {
    if (contexts.length === 1) return legacy ?? contexts[0];
    const key = header(req, 'x-device-key').slice(0, 64);
    const council = key && identity ? await identity.deviceCouncil(key) : undefined;
    const mine = council ? contexts.filter((c) => councilOf(c) === council) : contexts;
    const found = key
      ? (await Promise.all(mine.map(async (c) => {
          const row = (await c.db?.query<{ seen: Date | null }>('select coalesce(last_seen_at, registered_at) as seen from devices where key_id = $1', [key]))?.rows[0];
          return row ? { c, seen: row.seen?.getTime() ?? 0 } : undefined;
        }))).filter((x) => x !== undefined)
      : [];
    const at = found.find((x) => x.c.id === named) ?? found.sort((x, y) => y.seen - x.seen)[0];
    if (at) return at.c;
    return council || oneCouncil ? mine.find((c) => c.legacy) ?? mine[0] : undefined;
  }

  /** Each use without a session is counted (D36). */
  function countUse(req: IncomingMessage, c: FrontContext): void {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (!identity || !path.startsWith('/api/')) return;
    const officer = header(req, 'x-officer-number');
    const staff = header(req, 'x-staff-id');
    if (staff) identity.countLegacy('console', staff, c.id, routeLabel(req.method ?? 'GET', path), '');
    else if (officer) identity.countLegacy('device', header(req, 'x-device-key') || 'no-key', c.id, routeLabel(req.method ?? 'GET', path), officer);
  }

  /** A Code 1 with no usable session: to the handset's own council, or refused at once so the officer uses the radio. */
  async function code1OnDevice(req: IncomingMessage, res: ServerResponse, named: string, count = false): Promise<void> {
    const c = await homeContext(req, named);
    if (c) {
      if (count) countUse(req, c);
      return void (await c.handler(req, res));
    }
    // Seen by the apps in the browser too: the refusal must be readable there.
    applyCors(corsOrigins, req, res);
    refuse(res, 403, 'unknown_device', 'Not delivered: this handset is not registered with a council. Use the radio duress button now.');
  }

  return async (req, res) => {
    try {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      const named = header(req, CONTEXT_HEADER).toLowerCase();
      const isCode1 = req.method === 'POST' && CODE1.test(path);
      if (req.method === 'OPTIONS' && path.startsWith('/api/')) {
        // A preflight carries no session or context: answer it here, the same for every route.
        applyCors(corsOrigins, req, res);
        return void res.writeHead(204).end();
      }
      const pay = PAY.exec(path);
      if (pay || path === '/pay' || path.startsWith('/pay/') || path.startsWith('/api/public/pay/')) {
        // A payer has no session and names no context header: the link chooses the branch.
        const c = pay && contexts.find((x) => x.councilCode === pay[1] && x.branchKey === pay[2]);
        if (c) return await c.handler(req, res);
        const hub = PAY_HUB.exec(path);
        const mine = hub ? contexts.filter((x) => x.councilCode === hub[1]) : [];
        if (mine[0]) return await mine[0].handler(req, res);
        const svc = PAY_SERVICES.exec(path);
        const all = svc ? contexts.filter((x) => x.councilCode === svc[1]) : [];
        if (all[0] && (req.method === 'GET' || req.method === 'HEAD')) {
          const code = svc![1]!;
          const body = {
            council: code,
            councilName: all[0].councilName ?? code.toUpperCase(),
            services: all.filter((x) => x.branchKey).map((x) => ({
              branch: x.branchKey!, branchName: x.branchName ?? titleCase(x.branchKey!), link: `/pay/${code}/${x.branchKey}/`,
            })),
          };
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
          return void res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
        }
        return refuse(res, 404, 'not_found', 'No such payment page.');
      }
      if (path.startsWith('/api/duress-link/')) {
        const link = DURESS_LINK.exec(path);
        const c = link && contexts.find((x) => x.councilCode === link[1] && x.branchKey === link[2]);
        if (!c?.duressLink || !(link![3] ? ['PUT', 'DELETE'] : ['POST']).includes(req.method ?? '')) return refuse(res, 404, 'not_found', 'No such endpoint.');
        return await c.duressLink(req, res);
      }
      if (identity && (path.startsWith('/api/auth/') || path === '/api/accounts' || path.startsWith('/api/accounts/'))) {
        applyCors(corsOrigins, req, res);
        return await identity.handle(req, res);
      }
      if (req.method === 'OPTIONS') return legacy ? await legacy.handler(req, res) : void res.writeHead(204).end();

      if (path === STRIPE_WEBHOOK_PATH && req.method === 'POST') {
        if (!opts.stripeWebhook) return refuse(res, 404, 'not_found', 'No such endpoint.');
        const raw = await readBody(req, 1024 * 1024);
        const out = await opts.stripeWebhook(raw, header(req, 'stripe-signature') || undefined);
        res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        return void res.end(JSON.stringify(out.body));
      }
      // Public look-up: the council in the path picks its contexts; the one holding the number answers.
      // Never another council's context, whatever the number (WS4 tenancy).
      const pub = PUBLIC_NOTICE.exec(path);
      if (pub) {
        const mine = contexts.filter((c) => (c.councilCode ?? '') === pub[1]);
        let target = mine.length === 1 ? mine[0] : undefined;
        for (const c of mine.length > 1 ? mine : []) {
          if (c.db && (await c.db.query('select 1 from infringements where number = $1', [pub[2]])).rowCount) { target = c; break; }
        }
        target ??= mine[0];
        if (!target) return refuse(res, 404, 'not_found', 'No notice matches that infringement number and registration. Check both and try again.');
        return await target.handler(req, res);
      }

      const token = header(req, SESSION_HEADER);
      if (token && identity) {
        const s = await identity.resolve(token);
        const keyMismatch = s?.deviceKeyId && header(req, 'x-device-key') !== s.deviceKeyId;
        if (!s || keyMismatch) {
          if (isCode1) return await code1OnDevice(req, res, named);
          return refuse(res, 401, 'sign_in', 'Your session has ended. Sign in again.');
        }
        if (s.deviceKeyId) {
          // A session made on a handset works only from that handset: it signs every request.
          try {
            await signedDevice(req);
          } catch (e) {
            if (!(e instanceof HttpError)) throw e;
            applyCors(corsOrigins, req, res);
            return send(res, e.status, { error: e.code, message: e.message, ...(e.details !== undefined ? { details: e.details } : {}) });
          }
        }
        if (s.account.must_change_password && !isCode1) return refuse(res, 403, 'password_change_required', 'Change your temporary password first.');
        const target = named ? (s.grants.includes(named) ? named : undefined) : s.grants.length === 1 ? s.grants[0] : undefined;
        if (!target) {
          if (isCode1) return await code1OnDevice(req, res, named);
          if (!named) return refuse(res, 400, 'context_required', 'Choose a context (X-CivicMAPS-Context).');
          await identity.audit({ councilId: s.account.council_id, accountId: s.account.id, actor: `${s.account.name} (${s.account.id})`, action: 'context.refused', entity: 'context', entityId: named.slice(0, 64), data: { route: routeLabel(req.method ?? 'GET', path) } });
          return refuse(res, 403, 'context', 'This context is not available to you.');
        }
        attachPrincipal(req, principalFor(s, target));
        return await byId.get(target)!.handler(req, res);
      }

      if (isCode1) return await code1OnDevice(req, res, named, true);
      if (req.method === 'GET' && OWN_ALERTS.test(path) && header(req, 'x-device-key')) {
        // A handset of another council, signed out: its own alerts there (seen, cleared), no one else's.
        const home = await homeContext(req, named);
        if (home && home !== legacy) {
          limitToOwnAlerts(req);
          countUse(req, home);
          return await home.handler(req, res);
        }
      }
      // Legacy paths: the legacy context only.
      if (named && named !== legacy?.id) return refuse(res, 403, 'context', 'This context is not available to you.');
      if (!legacy) return refuse(res, 503, 'no_context', 'No context is open.');
      // A handset of another council, or of none known, sees and registers nothing here without a sign-in.
      const open = req.method === 'GET' && PUBLIC_INFO.test(path);
      const handset = path.startsWith('/api/') && !open && (!!header(req, 'x-device-key') || path === '/api/devices/register');
      if (handset && (await homeContext(req, named)) !== legacy) {
        applyCors(corsOrigins, req, res);
        return refuse(res, 401, 'sign_in', 'Sign in to use this handset with your council.');
      }
      countUse(req, legacy);
      return await legacy.handler(req, res);
    } catch (e) {
      console.error('[front]', e);
      if (!res.headersSent) refuse(res, 500, 'server', 'Internal error.');
    }
  };
}
