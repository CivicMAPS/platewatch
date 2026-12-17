/**
 * WS4 front router (docs/plans/WS4-S1-plan.md §2, §4). One PlateWatch app per context; a request
 * reaches exactly one of them and nothing else.
 *
 * - `/api/auth/*` and `/api/accounts/*` are answered from the control schema (identity).
 * - With a session (`X-PlateWatch-Session`): the context is the one `X-CivicMAPS-Context` names,
 *   which must be one of the session's current grants (or the only grant when no header is sent).
 *   The officer comes from the session. Anything else is refused and audited.
 * - Without one (1.6.0 handsets, the console's roster pick): the legacy context only (D25, D31),
 *   each use counted (D36). Naming any other context is refused.
 * - A Code 1 from a handset is never refused for an expired or missing session (D32): it takes the
 *   device path, in the named context where the device key is approved there, else the legacy one.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { principalFor, routeLabel, SESSION_HEADER, type Identity } from './identity';
import { attachPrincipal } from './principal';
import type { Db } from './db';
import { applyCors, readBody } from './http';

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
}

export const CONTEXT_HEADER = 'x-civicmaps-context';
/** Raising or following a Code 1 or soft Code 1, on the old and the /api/safety names (D27, D32). */
/** The public pay-your-fine portal and its API: no session, the context its link names (owner 17/12/2026). */
const PAY = /^\/(?:pay|api\/public\/pay)\/([a-z][a-z0-9-]{1,15})\/([a-z][a-z0-9-]{1,31})(?:\/|$)/;
/** The council's Pay / Apply / Report page and its own files: served by any context of the council. */
const PAY_HUB = /^\/pay\/([a-z][a-z0-9-]{1,15})(?:\/(?:[a-z0-9-]+\.(?:css|js))?)?$/;
/** The council's services, answered here: each branch's name and pay link. */
const PAY_SERVICES = /^\/api\/public\/pay\/([a-z][a-z0-9-]{1,15})\/?$/;
const CODE1 = /^\/api\/(code1(\/[^/]+\/location)?|alerts\/soft-code1|safety\/code1(\/[^/]+\/location)?|safety\/hot-list-hits(\/[^/]+\/(soft-code1|response))?)$/;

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

  /** Code 1 without a usable session: the named context if this device key is approved there. */
  async function code1Context(req: IncomingMessage, named: string): Promise<FrontContext | undefined> {
    const c = named ? byId.get(named) : undefined;
    const key = header(req, 'x-device-key');
    if (c?.db && key && (await c.db.query("select 1 from devices where key_id = $1 and status = 'approved'", [key])).rowCount) return c;
    return legacy;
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
          if (isCode1) {
            const c = await code1Context(req, named);
            return c ? await c.handler(req, res) : refuse(res, 503, 'no_context', 'No context is open.');
          }
          return refuse(res, 401, 'sign_in', 'Your session has ended. Sign in again.');
        }
        if (s.account.must_change_password && !isCode1) return refuse(res, 403, 'password_change_required', 'Change your temporary password first.');
        const target = named ? (s.grants.includes(named) ? named : undefined) : s.grants.length === 1 ? s.grants[0] : undefined;
        if (!target) {
          if (isCode1) {
            const c = await code1Context(req, named);
            return c ? await c.handler(req, res) : refuse(res, 503, 'no_context', 'No context is open.');
          }
          if (!named) return refuse(res, 400, 'context_required', 'Choose a context (X-CivicMAPS-Context).');
          await identity.audit({ councilId: s.account.council_id, accountId: s.account.id, actor: `${s.account.name} (${s.account.id})`, action: 'context.refused', entity: 'context', entityId: named.slice(0, 64), data: { route: routeLabel(req.method ?? 'GET', path) } });
          return refuse(res, 403, 'context', 'This context is not available to you.');
        }
        attachPrincipal(req, principalFor(s, target));
        return await byId.get(target)!.handler(req, res);
      }

      // Legacy paths: the legacy context only.
      if (named && named !== legacy?.id) {
        if (isCode1) {
          const c = await code1Context(req, named);
          if (c) return await c.handler(req, res);
        }
        return refuse(res, 403, 'context', 'This context is not available to you.');
      }
      if (!legacy) return refuse(res, 503, 'no_context', 'No context is open.');
      if (identity && path.startsWith('/api/')) {
        const officer = header(req, 'x-officer-number');
        const staff = header(req, 'x-staff-id');
        if (staff) identity.countLegacy('console', staff, legacy.id, routeLabel(req.method ?? 'GET', path), '');
        else if (officer) identity.countLegacy('device', header(req, 'x-device-key') || 'no-key', legacy.id, routeLabel(req.method ?? 'GET', path), officer);
      }
      return await legacy.handler(req, res);
    } catch (e) {
      console.error('[front]', e);
      if (!res.headersSent) refuse(res, 500, 'server', 'Internal error.');
    }
  };
}
