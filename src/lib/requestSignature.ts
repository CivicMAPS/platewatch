/**
 * Signed handset requests (owner 26/12/2026). Every request a handset makes is signed with the
 * non-exportable key it was registered with, so knowing the shared access token and a key id is not
 * enough to act as a handset. Used by the app to sign and by the server to verify.
 */
import { canonical, fromBase64Url, keyIdOf, toBase64Url } from './inNumber';

export const SIGNATURE_HEADERS = { publicKey: 'X-Device-Public-Key', time: 'X-Signature-Time', nonce: 'X-Signature-Nonce', body: 'X-Signature-Body', signature: 'X-Signature' } as const;

/** What the signature covers: everything the server acts on. Absent headers are signed as ''. */
export interface SignedParts {
  method: string;
  /** Path and query, as the server receives them. */
  target: string;
  /** Milliseconds since the epoch. */
  time: string;
  nonce: string;
  /** SHA-256 (hex) of the body bytes; of no bytes when there is none. */
  bodySha256: string;
  keyId: string;
  officer: string;
  session: string;
  context: string;
  idempotencyKey: string;
}

const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
const bytes = (p: SignedParts) => new TextEncoder().encode(`platewatch-request-v1\n${canonical(p)}`);

export async function signRequest(key: { privateKey: CryptoKey; publicJwk: JsonWebKey }, parts: SignedParts): Promise<Record<string, string>> {
  const sig = await crypto.subtle.sign(SIGN, key.privateKey, bytes(parts));
  return {
    [SIGNATURE_HEADERS.publicKey]: `${key.publicJwk.x}.${key.publicJwk.y}`,
    [SIGNATURE_HEADERS.time]: parts.time,
    [SIGNATURE_HEADERS.nonce]: parts.nonce,
    [SIGNATURE_HEADERS.body]: parts.bodySha256,
    [SIGNATURE_HEADERS.signature]: toBase64Url(new Uint8Array(sig)),
  };
}

/** True when `signature` is by the key named `parts.keyId` (a key id is the hash of its public key). */
export async function verifyRequest(publicKey: string, signature: string, parts: SignedParts): Promise<boolean> {
  try {
    const m = /^([\w-]{43})\.([\w-]{43})$/.exec(publicKey);
    if (!m) return false;
    const jwk: JsonWebKey = { kty: 'EC', crv: 'P-256', x: m[1], y: m[2] };
    if ((await keyIdOf(jwk)) !== parts.keyId) return false;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify(SIGN, key, fromBase64Url(signature) as BufferSource, bytes(parts));
  } catch {
    return false;
  }
}

/** All the headers of one signed request; `headers` are those it is sent with. */
export async function signedHeaders(
  key: { privateKey: CryptoKey; publicJwk: JsonWebKey; keyId: string },
  req: { method: string; target: string; headers?: Record<string, string>; body?: Uint8Array | string; time?: number },
): Promise<Record<string, string>> {
  const own = Object.fromEntries(Object.entries(req.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v.trim()]));
  const body = typeof req.body === 'string' ? new TextEncoder().encode(req.body) : req.body ?? new Uint8Array();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body as BufferSource));
  const signed = await signRequest(key, {
    method: req.method, target: req.target, time: String(req.time ?? Date.now()), nonce: toBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    bodySha256: [...digest].map((b) => b.toString(16).padStart(2, '0')).join(''),
    keyId: key.keyId, officer: own['x-officer-number'] ?? '', session: own['x-platewatch-session'] ?? '', context: own['x-civicmaps-context'] ?? '', idempotencyKey: own['idempotency-key'] ?? '',
  });
  return { ...req.headers, 'X-Device-Key': key.keyId, ...signed };
}
