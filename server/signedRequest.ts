/**
 * Proof that a request comes from the handset it names (owner 26/12/2026): its signature by that
 * handset's key (src/lib/requestSignature.ts). Checked wherever a handset is identified: the apps,
 * sign-in and its sessions, and the front router. There is no unsigned mode.
 *
 * The time must be within five minutes and each request is accepted once. Raising a Code 1 or soft
 * Code 1 is exempt from those two only: a wrong clock never silences duress, and a repeat raises
 * nothing new (one alert per id or hit). Its signature is still required.
 * Accepted requests are remembered per process, so during a rolling deploy a repeat could reach the other one.
 */
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { SIGNATURE_HEADERS, verifyRequest } from '../src/lib/requestSignature';
import { HttpError } from './http';

export const SIGNATURE_WINDOW_MS = 5 * 60_000;

interface Proof { keyId: string; publicKey: string; bodySha256: string }
const proofs = new WeakMap<IncomingMessage, Promise<Proof>>();
const bodies = new WeakMap<IncomingMessage, string>();
/** Accepted requests ("<key>:<nonce>") until their time leaves the window. */
const seen = new Map<string, number>();
let sweptAt = 0;

const h = (req: IncomingMessage, name: string) => {
  const v = req.headers[name.toLowerCase()];
  return ((Array.isArray(v) ? v[0] : v) ?? '').trim();
};

function raisesCode1(req: IncomingMessage, path: string): boolean {
  if (req.method !== 'POST') return false;
  return /^\/api\/(code1|alerts\/soft-code1|safety\/hot-list-hits\/[^/]+\/soft-code1)$/.test(path) || (path === '/api/safety/code1' && !!h(req, 'idempotency-key'));
}

const altered = () => new HttpError(401, 'signature', 'This request is not signed by the handset it names.');

async function verify(req: IncomingMessage): Promise<Proof> {
  const keyId = h(req, 'x-device-key');
  if (!keyId) throw new HttpError(400, 'device_key', 'X-Device-Key header required.');
  const signature = h(req, SIGNATURE_HEADERS.signature);
  if (!signature) throw new HttpError(401, 'signature_required', 'Update PlateWatch: this version can no longer use this server. Use your radio for emergencies.');
  const publicKey = h(req, SIGNATURE_HEADERS.publicKey);
  const time = h(req, SIGNATURE_HEADERS.time);
  const nonce = h(req, SIGNATURE_HEADERS.nonce);
  const bodySha256 = h(req, SIGNATURE_HEADERS.body);
  const target = req.url ?? '/';
  if (!/^\d{1,16}$/.test(time) || !/^[\w-]{22}$/.test(nonce)) throw altered();
  const ok = await verifyRequest(publicKey, signature, {
    method: req.method ?? 'GET', target, time, nonce, bodySha256, keyId,
    officer: h(req, 'x-officer-number'), session: h(req, 'x-platewatch-session'), context: h(req, 'x-civicmaps-context'), idempotencyKey: h(req, 'idempotency-key'),
  });
  if (!ok) throw altered();
  if (!raisesCode1(req, new URL(target, 'http://localhost').pathname)) {
    // Real time, never an app's test clock.
    const now = Date.now();
    if (Math.abs(now - Number(time)) > SIGNATURE_WINDOW_MS) throw new HttpError(401, 'clock', 'The clock on this handset is wrong.', { serverTime: now });
    if (now - sweptAt > 60_000) {
      sweptAt = now;
      for (const [k, until] of seen) if (until < now) seen.delete(k);
    }
    const once = `${keyId}:${nonce}`;
    if (seen.has(once)) throw new HttpError(401, 'replayed', 'This request was already received.');
    seen.set(once, Number(time) + SIGNATURE_WINDOW_MS);
  }
  return { keyId, publicKey, bodySha256 };
}

/** The handset that signed this request. Refused (401) otherwise. Checked once per request. */
export async function signedDevice(req: IncomingMessage): Promise<Proof> {
  let p = proofs.get(req);
  if (!p) proofs.set(req, (p = verify(req)));
  const proof = await p;
  const read = bodies.get(req);
  if (read !== undefined && read !== proof.bodySha256) throw altered();
  return proof;
}

/** Called with every body read: a signed request's body must be the one that was signed. */
export async function checkSignedBody(req: IncomingMessage, body: Buffer): Promise<Buffer> {
  bodies.set(req, createHash('sha256').update(body).digest('hex'));
  if (proofs.has(req)) await signedDevice(req);
  return body;
}
