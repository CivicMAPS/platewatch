/** Test handsets: keys made here sign their requests, as the app does (src/lib/requestSignature.ts). */
import { generateSigningKey } from '../src/lib/inNumber';
import { signedHeaders } from '../src/lib/requestSignature';

type Key = Awaited<ReturnType<typeof generateSigningKey>>;
const keys = new Map<string, Key>();

export async function newHandset(): Promise<Key> {
  const k = await generateSigningKey();
  keys.set(k.keyId, k);
  return k;
}
export const remember = (k: Key): Key => (keys.set(k.keyId, k), k);

/** The headers to send: signed when `X-Device-Key` names a key made here, unchanged otherwise. */
export async function asHandset(method: string, url: string, headers: Record<string, string>, body?: string | Uint8Array): Promise<Record<string, string>> {
  const key = keys.get(headers['X-Device-Key'] ?? '');
  const u = new URL(url);
  return key ? signedHeaders(key, { method, target: `${u.pathname}${u.search}`, headers, body }) : headers;
}

/** fetch, signed when `X-Device-Key` names a key made here. */
export async function handsetFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array } = {}): Promise<Response> {
  const { method = 'GET', headers = {}, body } = init;
  return fetch(url, { method, headers: await asHandset(method, url, headers, body), body: body as BodyInit | undefined });
}
