/**
 * Infringement audit events (field report 09/12/2026).
 *
 * Every step from the infringement offer to the stored result is recorded: the offer shown, the
 * officer declining it, the hand-off started, the number allocated, the result and any error, and
 * reissue and void requests. Each event goes to the field diagnostics log (when diagnostics are on)
 * so a field export shows the whole workflow.
 *
 * The audit trail is a second, separate record behind a build switch
 * (`VITE_PLATEWATCH_AUDIT_TRAIL=on`, off by default) for real-world deployment testing: an
 * append-only, hash-chained store in its own IndexedDB database. It is never pruned, the officer
 * cannot turn it off or clear it, and clearing diagnostics leaves it untouched. Each entry carries
 * the SHA-256 of the previous one, so a deleted, reordered or edited entry breaks the chain
 * (`verifyAuditTrail`).
 */
import { openDB, type IDBPDatabase } from 'idb';
import { logDiag } from './diagnostics';
import { crossContext } from './locks';

export type AuditKind =
  | 'infringement_offer'
  | 'infringement_declined'
  | 'infringement_start'
  | 'infringement_number'
  | 'infringement_result'
  | 'infringement_served'
  | 'infringement_error'
  | 'infringement_reissue'
  | 'infringement_void_request'
  | 'notice_reprint'
  | 'notice_print_reconciled';

export interface AuditEntry {
  seq: number;
  /** Epoch ms. */
  t: number;
  kind: AuditKind;
  data: Record<string, unknown>;
  /** Hash of the previous entry ('' for the first). */
  prev: string;
  hash: string;
}

/** The build switch: only the exact value `on` turns the audit trail on. */
export function auditTrailSwitch(env: Record<string, unknown> = import.meta.env ?? {}): boolean {
  return env.VITE_PLATEWATCH_AUDIT_TRAIL === 'on';
}

let trail = auditTrailSwitch();

/** Tests only: the build sets the switch. */
export function setAuditTrailForTest(on: boolean): void {
  trail = on;
}

export function auditTrailEnabled(): boolean {
  return trail;
}

let dbPromise: Promise<IDBPDatabase> | null = null;
function db(): Promise<IDBPDatabase> {
  dbPromise ??= openDB('platewatch-audit', 1, {
    upgrade(d) {
      d.createObjectStore('entries', { keyPath: 'seq' });
    },
  });
  return dbPromise;
}

/** JSON with object keys sorted, so the hash does not depend on key order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

async function sha256Text(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function entryHash(e: Pick<AuditEntry, 'seq' | 't' | 'kind' | 'data' | 'prev'>): Promise<string> {
  return sha256Text(canonicalJson({ seq: e.seq, t: e.t, kind: e.kind, data: e.data, prev: e.prev }));
}

/**
 * Appends run one at a time so each entry chains to the one before it: in this page (`tail`) and
 * across every tab and the installed PWA (a Web Lock around the whole read, hash and write).
 */
let tail: Promise<unknown> = Promise.resolve();

const append = (kind: AuditKind, data: Record<string, unknown>, t: number): Promise<void> => crossContext('platewatch-audit', () => appendNow(kind, data, t));

async function appendNow(kind: AuditKind, data: Record<string, unknown>, t: number): Promise<void> {
  const d = await db();
  const tx = d.transaction('entries', 'readwrite');
  const last = await tx.store.openCursor(null, 'prev');
  const head = last?.value as AuditEntry | undefined;
  const base = { seq: (head?.seq ?? 0) + 1, t, kind, data, prev: head?.hash ?? '' };
  await tx.done;
  const hash = await entryHash(base);
  await d.add('entries', { ...base, hash });
}

/**
 * Record an infringement workflow event. Never throws: logging must not stop an infringement.
 * Resolves once the audit entry (if any) is written.
 */
export function logAudit(kind: AuditKind, data: Record<string, unknown> = {}): Promise<void> {
  const t = Date.now();
  const diag = logDiag(kind, data);
  if (!trail) return diag;
  const run = tail.then(() => append(kind, data, t)).catch((e) => console.warn('[audit]', e));
  tail = run;
  return Promise.all([diag, run]).then(() => undefined);
}

/**
 * The whole trail, after every append already logged in this page, read under the shared lock so
 * no append in another tab is half-done.
 */
export async function auditEntries(): Promise<AuditEntry[]> {
  await tail;
  return crossContext('platewatch-audit', async () => (await (await db()).getAll('entries')) as AuditEntry[]);
}

/** A head kept apart from this trail (an earlier export's `count` and `head`). */
export interface AuditAnchor { count: number; head: string }

/**
 * Check the chain: sequence, links and hashes. `brokenAt` is the first bad entry's seq.
 *
 * Without an anchor this is internal link verification only (`scope: 'links'`): it finds an edited,
 * removed or reordered entry, but not entries cut off the end, since a shorter chain is still
 * valid. Pass an anchor held elsewhere (an earlier export's count and head) to also find that:
 * the trail must still hold that entry with that hash (`scope: 'anchored'`, `truncated`).
 */
export async function verifyAuditTrail(entries?: readonly AuditEntry[], anchor?: AuditAnchor): Promise<{ ok: boolean; scope: 'links' | 'anchored'; count: number; head: string; brokenAt?: number; truncated?: true }> {
  const list = entries ?? (await auditEntries());
  const scope = anchor ? 'anchored' as const : 'links' as const;
  let prev = '';
  for (const [i, e] of list.entries()) {
    if (e.seq !== i + 1 || e.prev !== prev || (await entryHash(e)) !== e.hash) return { ok: false, scope, count: list.length, head: prev, brokenAt: e.seq };
    prev = e.hash;
  }
  if (anchor && anchor.count > 0) {
    if (list.length < anchor.count) return { ok: false, scope, count: list.length, head: prev, truncated: true };
    if (list[anchor.count - 1]!.hash !== anchor.head) return { ok: false, scope, count: list.length, head: prev, brokenAt: anchor.count };
  }
  return { ok: true, scope, count: list.length, head: prev };
}

export async function auditExport(appVersion: string, build?: { commit: string; branch: string; number: number | null }): Promise<Blob> {
  const entries = await auditEntries();
  const check = await verifyAuditTrail(entries);
  const body = {
    schema: 'platewatch-audit',
    version: 1,
    appVersion,
    ...(build ? { build } : {}),
    exportedAt: new Date().toISOString(),
    chain: check,
    entries,
  };
  return new Blob([JSON.stringify(body, null, 1)], { type: 'application/json' });
}
