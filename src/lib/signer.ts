/**
 * The handset's I-N signer (development host): one non-exportable ECDSA P-256 key per device,
 * kept in IndexedDB, a hash chain over every statement it signs, and the per-officer daily pools.
 * Allocation works offline; the backend verifies when the statements arrive (`docs/BACKEND.md`).
 */
import { getKv, getKvEntriesByPrefix, putKv, putKvsAndQueue } from './db';
import { allocate, generateSigningKey, GENESIS_HASH, type AllocationStatement, type AmendStatement, type IssueStatement, type Signed, signStatement, sha256Hex, canonical } from './inNumber';
import type { Amendment, AmendmentChange } from './evidenceAmend';
import { toLocalIso } from './time';
import type { IssueBundle, IssuedRecord } from './types';
import { crossContext, lockManager } from './locks';

interface StoredKey {
  privateKey: CryptoKey;
  publicJwk: JsonWebKey;
  keyId: string;
  createdAt: number;
}

interface ChainState {
  keyId: string;
  prevHash: string;
  /** `${officer}|${YYMMDD}` → last sequence used. */
  pools: Record<string, number>;
}

/** A bundle as kept on the device until the backend accepts it. */
export interface StoredBundle extends IssueBundle {
  number: string;
  scanId: string;
  createdAt: number;
  /** The backend this number was signed for (its evidence goes there too). */
  scope?: string;
}

/**
 * Evidence jobs name the backend they are for, so a photo is uploaded to the backend that receives
 * its infringement or hit, and never consumed by another one Settings point at meanwhile. A job
 * without a backend (queued before this) goes to whichever backend is configured.
 */
export const evidenceJob = (sc: string, scanId: string): string => (sc ? `${sc}|${scanId}` : scanId);
/** Upload job for a photo added in the issue wizard: "<scope>|<number>|<photoId>". */
export const infringementPhotoJob = (sc: string, number: string, photoId: string): string => `${sc}|${number}|${photoId}`;
export function parseEvidenceJob(id: string): { scope?: string; scanId: string } {
  const i = id.lastIndexOf('|');
  return i < 0 ? { scanId: id } : { scope: id.slice(0, i), scanId: id.slice(i + 1) };
}

/**
 * Signing key and chain belong to the backend that accepts the chain: a fresh backend never saw
 * this key's earlier statements, so continuing the chain there would be refused as a chain break.
 * The scope is set by the backend module (the backend URL); '' (no backend) keeps the plain names.
 */
let scope: () => string = () => '';
export function setSigningScope(fn: () => string): void {
  scope = fn;
}
const scoped = (name: string, sc: string) => (sc ? `${name}:${sc}` : name);
/** Keys for one backend scope. Each signing operation captures the scope once and uses it throughout. */
const KEY = (sc: string) => scoped('signingKey', sc);
const CHAIN = (sc: string) => scoped('inChain', sc);
const bundleKey = (n: string) => `inBundle:${n}`;


let lock: Promise<unknown> = Promise.resolve();
/** Serialise everything that reads and advances the chain (in this page and across contexts). */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const guarded = () => crossContext('platewatch-signer', fn);
  const run = lock.then(guarded, guarded);
  lock = run.catch(() => undefined);
  return run;
}

/** First use of a scope: one key, however many callers ask at once (else two keys race). */
const creating = new Map<string, Promise<StoredKey>>();

export function deviceKey(sc: string = scope()): Promise<StoredKey> {
  const key = KEY(sc);
  const pending = creating.get(key);
  if (pending) return pending;
  const p = crossContext(`platewatch-key:${key}`, async () => {
    const existing = await getKv<StoredKey>(key);
    if (existing?.privateKey) return existing;
    const k = await generateSigningKey();
    const stored: StoredKey = { ...k, createdAt: Date.now() };
    await putKv(key, stored);
    return stored;
  });
  creating.set(key, p);
  void p.finally(() => creating.delete(key)).catch(() => undefined);
  return p;
}

async function chain(keyId: string, sc: string): Promise<ChainState> {
  const c = await getKv<ChainState>(CHAIN(sc));
  return c && c.keyId === keyId ? c : { keyId, prevHash: GENESIS_HASH, pools: {} };
}

export async function getBundle(number: string): Promise<StoredBundle | undefined> {
  return getKv<StoredBundle>(bundleKey(number));
}

/** The new chain head, the signed bundle and its outbox row: one transaction (never a chain gap). */
async function commit(sc: string, chainState: ChainState, b: StoredBundle, evidence: readonly string[] = []): Promise<void> {
  // Photos the officer added in the wizard: one upload job each ("<scope>|<number>|<photoId>"), in
  // the same transaction as the signed issue (Codex review, PR 27).
  const photos = (b.record?.photos ?? []).map((p) => ({ kind: 'infringementPhoto' as const, id: infringementPhotoJob(sc, b.number, p.id) }));
  await putKvsAndQueue([[CHAIN(sc), chainState], [bundleKey(b.number), b]], [{ kind: 'infringement', id: b.number, owner: sc }, ...evidence.map((id) => ({ kind: 'evidence' as const, id: evidenceJob(sc, id) })), ...photos]);
}

const poolKey = (officer: string, day: string) => `${officer.padStart(5, '0')}|${day}`;

/**
 * Raise the daily pools to what the backend has already accepted for this officer (a replacement
 * or second handset the same day must continue the officer's sequence, not restart at 001).
 */
export function raisePoolFloors(officer: string, pools: readonly { day: string; lastSequence: number }[], forScope?: string): Promise<void> {
  return exclusive(async () => {
    // Pools from one backend never raise another backend's chain (Settings changed meanwhile).
    const sc = scope();
    if (forScope !== undefined && sc !== forScope) return;
    const k = await deviceKey(sc);
    const c = await chain(k.keyId, sc);
    let changed = false;
    const next = { ...c.pools };
    for (const p of pools) {
      const key = poolKey(officer, p.day);
      if ((next[key] ?? 0) < p.lastSequence) {
        next[key] = p.lastSequence;
        changed = true;
      }
    }
    if (changed) await putKv(CHAIN(sc), { ...c, pools: next } satisfies ChainState);
  });
}

/** Allocate the next number for `officer` today. Queued for the backend at once (no chain gaps). */
export function allocateNumber(args: { officer: string; council: string; scanId: string; now?: number }): Promise<StoredBundle> {
  return exclusive(async () => {
    // One backend scope for the whole read-sign-commit, even if Settings change while signing.
    const sc = scope();
    const k = await deviceKey(sc);
    const c = await chain(k.keyId, sc);
    const now = args.now ?? Date.now();
    const d = new Date(now);
    const day = `${String(d.getFullYear() % 100).padStart(2, '0')}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const pool = poolKey(args.officer, day);
    const sequence = (c.pools[pool] ?? 0) + 1;
    const { number, allocation } = await allocate({ privateKey: k.privateKey, keyId: k.keyId, council: args.council, officer: args.officer, sequence, prevHash: c.prevHash, now, timestamp: toLocalIso(now) });
    const b: StoredBundle = { number, scanId: args.scanId, keyId: k.keyId, allocation: allocation as unknown as IssueBundle['allocation'], createdAt: now, ...(sc ? { scope: sc } : {}) };
    await commit(sc, { ...c, prevHash: allocation.hash, pools: { ...c.pools, [pool]: sequence } }, b);
    return b;
  });
}

/** Sign the issue statement over the record, or a cancel statement (the number is consumed). */
export function closeNumber(number: string, record: IssuedRecord | null, now = Date.now()): Promise<StoredBundle> {
  return exclusive(async () => {
    const b = await getBundle(number);
    if (!b) throw new Error(`No allocation on this device for ${number}.`);
    if (b.closing) {
      // Already closed. Issuing a number that was cancelled meanwhile (recovered as abandoned) must
      // fail loudly: the wizard would otherwise report an issue that was never signed.
      if (record && (b.closing.statement as { type?: string }).type !== 'issue') throw new Error(`${number} was already cancelled as left open; start the infringement again for a new number.`);
      return b;
    }
    const sc = scope(); // one backend scope for the whole read-sign-commit
    const k = await deviceKey(sc);
    // Allocated under another backend's key: only that key (and that backend) can close it.
    if (b.keyId !== k.keyId) throw new Error(`${number} was allocated for another backend; switch back to it to close the number.`);
    const c = await chain(k.keyId, sc);
    const statement: IssueStatement = {
      v: 1,
      type: record ? 'issue' : 'cancel',
      number,
      keyId: k.keyId,
      allocationHash: b.allocation.hash,
      ...(record ? { recordHash: await sha256Hex(canonical(record)) } : {}),
      timestamp: toLocalIso(now),
      prevHash: c.prevHash,
    };
    const closing = await signStatement(k.privateKey, statement);
    const next: StoredBundle = { ...b, closing: closing as unknown as IssueBundle['closing'], ...(record ? { record } : {}) };
    // The evidence and wizard-photo uploads are queued in the same transaction as the signed issue:
    // an interruption can never leave an issued number whose photos are not on their way.
    const evidence = record ? ((record.handoff as { evidence?: { scanId?: string }[] }).evidence ?? []).map((e) => e.scanId).filter((id): id is string => !!id) : [];
    await commit(sc, { ...c, prevHash: closing.hash }, next, evidence);
    return next;
  });
}

/**
 * Open wizards. A number allocated but never issued or cancelled (app closed mid-wizard) is
 * recovered with a signed cancel; a number whose wizard is still open, in this page or in another
 * tab or the installed PWA, must not be. An open wizard holds a Web Lock on its number, released when
 * it closes (or when its page goes away), and recovery only proceeds if it can take that lock.
 */
const openWizards = new Set<string>();
const wizardLock = (n: string) => `platewatch-wizard:${n}`;

/** Hold `n` open until the returned release is called. Resolves once the hold is in place. */
export function holdWizard(n: string): Promise<() => void> {
  openWizards.add(n);
  const done = () => openWizards.delete(n);
  const locks = lockManager();
  if (!locks) return Promise.resolve(() => void done());
  return new Promise((granted) => {
    void locks.request(wizardLock(n), { mode: 'exclusive' }, () => new Promise<void>((release) => granted(() => { done(); release(); })));
  });
}

export function isWizardOpen(n: string): boolean {
  return openWizards.has(n);
}

/** Run `recover` for `n` only if no wizard holds it anywhere. True when it ran. */
export async function ifAbandoned(n: string, recover: () => Promise<unknown>): Promise<boolean> {
  if (openWizards.has(n)) return false;
  const locks = lockManager();
  if (!locks) return (await recover(), true);
  return locks.request(wizardLock(n), { mode: 'exclusive', ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    await recover();
    return true;
  });
}

/**
 * Evidence amendments on an issued infringement (owner 15/12/2026; src/lib/evidenceAmend.ts), kept
 * on the device under kv `inAmend:<number>` oldest first, each with its signed statement.
 */
export interface StoredAmendment {
  amendment: Amendment;
  signed: Signed<AmendStatement>;
  scope?: string;
  /** Set once the backend answered: accepted, or refused on a business rule (kept in its chain, no effect). */
  sync?: { state: 'accepted' } | { state: 'refused'; refusal: string };
}
const amendKey = (n: string) => `inAmend:${n}`;
/** Outbox id of an amendment: "<number>|<amendment id>". */
export const amendmentJob = (number: string, id: string) => `${number}|${id}`;

/**
 * The server scope whose signing key this is ('' with no backend), or undefined when this device no
 * longer holds it. Review R03: finds the server a notice job from before 1.6.7 belongs to.
 */
export async function scopeOfKey(keyId: string): Promise<string | undefined> {
  for (const [key, k] of await getKvEntriesByPrefix<StoredKey>(KEY(''))) {
    if (k?.keyId !== keyId) continue;
    if (key === KEY('')) return '';
    if (key.startsWith(`${KEY('')}:`)) return key.slice(KEY('').length + 1);
  }
  return undefined;
}

export async function getAmendments(number: string): Promise<StoredAmendment[]> {
  return (await getKv<StoredAmendment[]>(amendKey(number))) ?? [];
}

/** Record the backend's answer to one amendment. */
export function setAmendmentResult(number: string, id: string, refusal: string | null): Promise<void> {
  return exclusive(async () => {
    const list = await getAmendments(number);
    await putKv(amendKey(number), list.map((a) => (a.amendment.id === id ? { ...a, sync: refusal ? { state: 'refused' as const, refusal } : { state: 'accepted' as const } } : a)));
  });
}

/**
 * Sign one change to an issued infringement with this device's key, chained onto the last amendment
 * (or the issue statement), and queue it with its photo upload in the same transaction. Only the
 * device that issued the number can amend it.
 */
export function signAmendment(number: string, officerNumber: string, change: AmendmentChange, now = Date.now()): Promise<StoredAmendment> {
  return exclusive(async () => {
    const b = await getBundle(number);
    if (!b?.closing || (b.closing.statement as { type?: string }).type !== 'issue') throw new Error(`${number} was not issued on this handset.`);
    const sc = scope();
    const k = await deviceKey(sc);
    if (b.keyId !== k.keyId) throw new Error(`${number} was issued for another backend; switch back to it to change its evidence.`);
    const list = await getAmendments(number);
    const amendment = { ...change, id: crypto.randomUUID(), number, officerNumber, at: toLocalIso(now) } as Amendment;
    const statement: AmendStatement = {
      v: 1, type: 'amend', number, keyId: k.keyId,
      amendmentHash: await sha256Hex(canonical(amendment)),
      timestamp: toLocalIso(now),
      prevHash: list.at(-1)?.signed.hash ?? b.closing.hash,
    };
    const stored: StoredAmendment = { amendment, signed: await signStatement(k.privateKey, statement), ...(sc ? { scope: sc } : {}) };
    await putKvsAndQueue([[amendKey(number), [...list, stored]]], [
      { kind: 'amendment', id: amendmentJob(number, amendment.id), owner: sc },
      ...(amendment.kind === 'photo_added' ? [{ kind: 'infringementPhoto' as const, id: infringementPhotoJob(sc, number, amendment.photo.id) }] : []),
    ]);
    return stored;
  });
}

export type { AllocationStatement };
