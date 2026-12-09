import { beforeEach, describe, expect, it } from 'vitest';
import { auditEntries, auditExport, auditTrailSwitch, canonicalJson, logAudit, setAuditTrailForTest, verifyAuditTrail } from '../src/lib/audit';
import { clearDiagnostics, configureDiagnostics, diagnosticsExport } from '../src/lib/diagnostics';

const diagEvents = async () => JSON.parse(await (await diagnosticsExport('test')).text()).events as { kind: string }[];

beforeEach(async () => {
  configureDiagnostics(true);
  await clearDiagnostics();
  setAuditTrailForTest(false);
});

describe('infringement audit', () => {
  it('the build switch turns on only for the exact value on', () => {
    expect(auditTrailSwitch({})).toBe(false);
    expect(auditTrailSwitch({ VITE_PLATEWATCH_AUDIT_TRAIL: 'ON' })).toBe(false);
    expect(auditTrailSwitch({ VITE_PLATEWATCH_AUDIT_TRAIL: 'true' })).toBe(false);
    expect(auditTrailSwitch({ VITE_PLATEWATCH_AUDIT_TRAIL: 'on' })).toBe(true);
  });

  it('switch off: events go to diagnostics only', async () => {
    const before = (await auditEntries()).length;
    await logAudit('infringement_start', { plate: '2GH8EK', handoffId: 'h1' });
    expect((await diagEvents()).map((e) => e.kind)).toEqual(['infringement_start']);
    expect((await auditEntries()).length).toBe(before);
  });

  it('switch on: a hash chain that survives clearing diagnostics and detects tampering', async () => {
    setAuditTrailForTest(true);
    const before = (await auditEntries()).length;
    // Fired without awaiting, as the views do: the chain still links in order.
    void logAudit('infringement_offer', { plate: '2GH8EK', offence: '701' });
    void logAudit('infringement_start', { plate: '2GH8EK', handoffId: 'h1' });
    await logAudit('infringement_result', { plate: '2GH8EK', handoffId: 'h1', status: 'issued', number: '123' });
    await clearDiagnostics();
    const all = await auditEntries();
    const mine = all.slice(before);
    expect(mine.map((e) => e.kind)).toEqual(['infringement_offer', 'infringement_start', 'infringement_result']);
    expect(mine[1]!.prev).toBe(mine[0]!.hash);
    expect(await verifyAuditTrail(all)).toMatchObject({ ok: true, count: all.length, head: all.at(-1)!.hash });

    const edited = all.map((e) => (e === mine[2] ? { ...e, data: { ...e.data, number: '999' } } : e));
    expect(await verifyAuditTrail(edited)).toMatchObject({ ok: false, brokenAt: mine[2]!.seq });
    const removed = all.filter((e) => e !== mine[1]);
    expect((await verifyAuditTrail(removed)).ok).toBe(false);

    // Cutting entries off the end leaves a valid chain: the unanchored check says so by its scope (PR 26 review).
    const cut = all.slice(0, -1);
    expect(await verifyAuditTrail(cut)).toMatchObject({ ok: true, scope: 'links' });
    const anchor = { count: all.length, head: all.at(-1)!.hash };
    expect(await verifyAuditTrail(cut, anchor)).toMatchObject({ ok: false, scope: 'anchored', truncated: true });
    expect(await verifyAuditTrail(all, anchor)).toMatchObject({ ok: true, scope: 'anchored' });
    expect(await verifyAuditTrail(all, { count: 2, head: 'not-the-hash' })).toMatchObject({ ok: false, brokenAt: 2 });

    const body = JSON.parse(await (await auditExport('test')).text());
    expect(body).toMatchObject({ schema: 'platewatch-audit', version: 1, chain: { ok: true, scope: 'links', count: all.length } });
  });

  it('an export taken straight after logging includes the event (PR 26 review)', async () => {
    setAuditTrailForTest(true);
    const before = (await auditEntries()).length;
    void logAudit('infringement_void_request', { handoffId: 'h9', hasNote: true });
    const body = JSON.parse(await (await auditExport('test')).text()) as { chain: { ok: boolean; count: number }; entries: { kind: string }[] };
    expect(body.entries.length).toBe(before + 1);
    expect(body.entries.at(-1)!.kind).toBe('infringement_void_request');
    expect(body.chain).toMatchObject({ ok: true, count: before + 1 });
  });

  it('canonical JSON ignores key order and undefined fields', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: undefined } })).toBe(canonicalJson({ a: { d: [1, { x: 1, y: 2 }] }, b: 1 }));
  });
});

describe('audit trail across tabs and the installed PWA (PR 26 review)', () => {
  it('appends while holding the shared Web Lock', async () => {
    const held: string[] = [];
    let busy = false;
    const nav = globalThis.navigator as unknown as { locks?: unknown };
    const before = nav.locks;
    Object.defineProperty(nav, 'locks', {
      configurable: true,
      value: {
        async request(name: string, _o: unknown, fn: () => Promise<unknown>) {
          expect(busy).toBe(false);
          busy = true;
          held.push(name);
          try { return await fn(); } finally { busy = false; }
        },
      },
    });
    try {
      setAuditTrailForTest(true);
      const n = (await auditEntries()).length;
      expect(held).toEqual(['platewatch-audit']); // reads take the lock too: no half-done append
      held.length = 0;
      void logAudit('infringement_offer', { plate: 'PWR251' });
      await logAudit('infringement_declined', { plate: 'PWR251' });
      expect(held).toEqual(['platewatch-audit', 'platewatch-audit']);
      expect((await auditEntries()).length).toBe(n + 2);
      expect((await verifyAuditTrail()).ok).toBe(true);
    } finally {
      Object.defineProperty(nav, 'locks', { configurable: true, value: before });
    }
  });
});
