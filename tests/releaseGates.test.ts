/**
 * Owner reviews of workstream 1 (13/12/2026): no PlateWatch release with hand-off contract 1.1 ships
 * before (1) CivicMaps adopts the 1.1 verifier and (2) a standalone server that advertises handoff-1.1
 * is deployed (docs/INFRINGEMENT-CONTRACT.md, adoption order). The gates live in release-gates.json;
 * CI and `npm run android:release` refuse to release while any is open.
 */
import { execFile, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkService, isTestBackend, requireTestBackend } from '../src/lib/noticeApproval';

const root = new URL('../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');
const gatesFile = JSON.parse(read('release-gates.json')) as { gates: { id: string; satisfiedBy: unknown; blocks?: string }[] };
const check = (gates: unknown) => {
  const dir = mkdtempSync(join(tmpdir(), 'platewatch-gates-'));
  const file = join(dir, 'release-gates.json');
  writeFileSync(file, JSON.stringify(gates));
  return spawnSync(process.execPath, [new URL('scripts/check-release-gates.mjs', root).pathname, file], { encoding: 'utf8' }).status;
};
const checkAsync = (gates: unknown, ...flags: string[]) => {
  const dir = mkdtempSync(join(tmpdir(), 'platewatch-gates-'));
  const file = join(dir, 'release-gates.json');
  writeFileSync(file, JSON.stringify(gates));
  return new Promise<{ code: number; out: string }>((resolve) => {
    execFile(process.execPath, [new URL('scripts/check-release-gates.mjs', root).pathname, ...flags, file], (err, stdout, stderr) =>
      resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, out: stdout + stderr }));
  });
};
const GATE = 'civicmaps-verifier-handoff-1.1';
const SERVER_GATE = 'standalone-server-handoff-1.1';
const deployed = { version: '1.6.0', commit: 'b'.repeat(40), approvedBy: 'owner' };
const satisfied = { pr: 'https://github.com/TechCorp25/CivicMaps-rebuild/pull/150', mergeCommit: 'a'.repeat(40), approvedBy: 'owner' };

describe('release gate: CivicMaps verifier adoption of hand-off 1.1', () => {
  it('is recorded, and stays recorded once satisfied', () => {
    expect(gatesFile.gates.map((g) => g.id)).toContain(GATE);
  });

  it('the checker refuses while it is open, and when the record is incomplete', () => {
    expect(check({ gates: [{ id: GATE, requires: 'x', satisfiedBy: null }] })).toBe(1);
    expect(check({ gates: [{ id: GATE, satisfiedBy: { ...satisfied, mergeCommit: 'abc1234' } }] })).toBe(1);
    expect(check({ gates: [{ id: GATE, satisfiedBy: { ...satisfied, pr: 'https://github.com/CivicMAPS/platewatch/pull/1' } }] })).toBe(1);
    expect(check({ gates: [{ id: GATE, satisfiedBy: { ...satisfied, approvedBy: '' } }] })).toBe(1);
    expect(check({ gates: [{ id: GATE, satisfiedBy: satisfied }] })).toBe(0);
  });

  it('the repository checker agrees with the file', () => {
    // --offline: once the server gate is recorded, a test run must not depend on the live server.
    // The live check runs in the CI gate step and in npm run android:release.
    const open = gatesFile.gates.some((g) => !g.satisfiedBy && g.blocks !== 'live-issuance');
    expect(spawnSync(process.execPath, [new URL('scripts/check-release-gates.mjs', root).pathname, '--offline'], { encoding: 'utf8' }).status).toBe(open ? 1 : 0);
  });

  // Runs until the server gate is recorded (T3); after that the live answer depends on the network.
  it.runIf(gatesFile.gates.some((g) => g.id === SERVER_GATE && !g.satisfiedBy))('the live repository checker refuses while the server gate is open', () => {
    expect(spawnSync(process.execPath, [new URL('scripts/check-release-gates.mjs', root).pathname], { encoding: 'utf8' }).status).toBe(1);
  });

  it('CI signs and publishes only when the gate step passed; a tag fails while it is open', () => {
    const wf = read('.github/workflows/android-apk.yml');
    expect(wf).toMatch(/id: gate\n\s+if: env\.SIGN_RELEASE == 'true'\n\s+run: \|\n\s+if node scripts\/check-release-gates\.mjs/);
    expect(wf).toMatch(/github\.ref_type \}\}" = "tag" \]; then echo "::error::A release gate is open/);
    const conditions = [...wf.matchAll(/^\s+if: (.*(?:SIGN_RELEASE|PUBLISH_RELEASE).*)$/gm)].map((m) => m[1]!);
    // The gate step itself, plus: AWS credentials, signing, signer check, publish.
    expect(conditions.length).toBe(5);
    for (const c of conditions.slice(1)) expect(c).toContain("steps.gate.outputs.ok == 'true'");
  });

  it('a local release build runs the checker first', () => {
    expect(JSON.parse(read('package.json')).scripts['android:release']).toMatch(/^npm run release:gates && /);
  });
});

describe('release gate: standalone server advertises handoff-1.1', () => {
  const serverGate = (server: string, satisfiedBy: unknown) => ({ gates: [{ id: SERVER_GATE, kind: 'server-feature', server, feature: 'handoff-1.1', requires: 'x', satisfiedBy }] });
  const withHealth = async (features: string[] | null, fn: (url: string) => Promise<void>) => {
    const srv = createServer((req, res) => {
      if (req.url !== '/api/health' || features === null) { res.writeHead(503).end('{}'); return; }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, version: 'test', features }));
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    try { await fn(`http://127.0.0.1:${(srv.address() as AddressInfo).port}`); } finally { srv.close(); }
  };

  it('is recorded against the deployed server, and checked live', () => {
    const g = (gatesFile.gates as unknown as Record<string, unknown>[]).find((x) => x.id === SERVER_GATE);
    expect(g).toMatchObject({ kind: 'server-feature', server: 'https://platewatch.civicmaps.com.au', feature: 'handoff-1.1' });
  });

  it('refuses while open, and when the deployment record is incomplete', async () => {
    expect((await checkAsync(serverGate('http://127.0.0.1:1', null), '--offline')).code).toBe(1);
    expect((await checkAsync(serverGate('http://127.0.0.1:1', { ...deployed, commit: 'abc1234' }), '--offline')).code).toBe(1);
    expect((await checkAsync(serverGate('http://127.0.0.1:1', { ...deployed, version: '' }), '--offline')).code).toBe(1);
    expect((await checkAsync(serverGate('http://127.0.0.1:1', { ...deployed, approvedBy: ' ' }), '--offline')).code).toBe(1);
    expect((await checkAsync(serverGate('http://127.0.0.1:1', deployed), '--offline')).code).toBe(0);
  });

  it('a recorded deployment still fails unless the live server lists handoff-1.1', async () => {
    // What platewatch.civicmaps.com.au (1.5.5) answers on 13/12/2026.
    await withHealth(['tag-permits'], async (url) => {
      const r = await checkAsync(serverGate(url, deployed));
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/does not list handoff-1\.1/);
    });
    await withHealth(['tag-permits', 'handoff-1.1'], async (url) => {
      expect((await checkAsync(serverGate(url, deployed))).code).toBe(0);
    });
  });

  it('an unreachable or failing server keeps the gate closed (fails closed)', async () => {
    await withHealth(null, async (url) => {
      expect((await checkAsync(serverGate(url, deployed))).code).toBe(1);
    });
    expect((await checkAsync(serverGate('http://127.0.0.1:1', deployed))).out).toMatch(/could not reach|does not list/);
  });

  it('an unknown gate kind is refused', async () => {
    expect((await checkAsync({ gates: [{ id: 'x', kind: 'nonsense', satisfiedBy: { approvedBy: 'owner' } }] })).code).toBe(1);
  });
});

it('requires documented council revisions and twenty consecutive physical successes', () => {
  expect(gatesFile.gates.some(g => g.id === 'zq310-field-validation')).toBe(true);
  const gate = (consecutive: number, evidence = 'report') => check({ gates: [{ id: 'zq310-field-validation', kind: 'notice-approval',
    satisfiedBy: { approvedBy: 'owner', matrixRevision: '1', stockRevision: '2', commit: 'a'.repeat(40), consecutive, evidence } }] });
  expect(gate(19)).toBe(1);
  expect(gate(20, '')).toBe(1);
  expect(gate(20)).toBe(0);
});

it('uses the web version for the Android release and lockfile', () => {
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  expect(lock.version).toBe(version);
  expect(lock.packages[''].version).toBe(version);
  expect(readFileSync('android/app/build.gradle', 'utf8').match(/^\s*versionName "([^"]+)"/m)?.[1]).toBe(version);
});

describe('the ZQ310 gate blocks live issuance, not field-test releases (owner 15/12/2026)', () => {
  const zq = (satisfiedBy: unknown, blocks: unknown = 'live-issuance') => ({ id: 'zq310-field-validation', kind: 'notice-approval', blocks, requires: 'x', satisfiedBy });
  const record = { approvedBy: 'owner', matrixRevision: '1', stockRevision: '2', commit: 'a'.repeat(40), consecutive: 20, evidence: 'report' };

  it('is recorded as blocking live issuance', () => {
    expect(gatesFile.gates.find((g) => g.id === 'zq310-field-validation')?.blocks).toBe('live-issuance');
  });

  it('while open it does not hold up a release, but any other open gate still does', () => {
    expect(check({ gates: [zq(null)] })).toBe(0);
    expect(check({ gates: [zq(null), { id: GATE, requires: 'x', satisfiedBy: null }] })).toBe(1);
    // Without "blocks" (or "release") it holds up the release as before.
    expect(check({ gates: [zq(null, 'release')] })).toBe(1);
    expect(check({ gates: [{ ...zq(null), blocks: undefined }] })).toBe(1);
  });

  it('a record that closes it is still checked in full, and an unknown "blocks" is refused', () => {
    expect(check({ gates: [zq({ ...record, consecutive: 19 })] })).toBe(1);
    expect(check({ gates: [zq(record)] })).toBe(0);
    expect(check({ gates: [zq(null, 'nothing')] })).toBe(1);
  });

  it('while it is open the app refuses every live issue: only an isolated loopback test server', () => {
    if (gatesFile.gates.find((g) => g.id === 'zq310-field-validation')?.satisfiedBy) return;
    expect(() => requireTestBackend('https://platewatch.civicmaps.com.au')).toThrow(/Live issue is blocked/);
    expect(isTestBackend('https://platewatch.civicmaps.com.au')).toBe(false);
    expect(isTestBackend('http://127.0.0.1:8787')).toBe(true);
  });

  it('a server in test issue mode takes test notices; a test notice may be printed on the street', () => {
    // Owner 15/12/2026: the signed release tests the whole workflow against a test server.
    expect(() => requireTestBackend('https://platewatch.civicmaps.com.au', true)).not.toThrow();
    expect(() => requireTestBackend('https://platewatch.civicmaps.com.au', false)).toThrow(/Connect to a server in test mode/);
    expect(() => checkService('https://platewatch.civicmaps.com.au', 'hand', 1, true)).not.toThrow();
    expect(() => checkService('https://platewatch.civicmaps.com.au', 'affix', 1, false)).toThrow(/Live issue is blocked/);
    expect(() => checkService('https://platewatch.civicmaps.com.au', 'post', 0, false)).not.toThrow();
    expect(() => checkService('https://platewatch.civicmaps.com.au', 'hand', 0, true)).toThrow(/Confirm the physical copy/);
  });
});

describe('release gates summary (review F7)', () => {
  const feature = { id: SERVER_GATE, kind: 'server-feature', server: 'http://127.0.0.1:9', feature: 'handoff-1.1', requires: 'x', satisfiedBy: deployed };
  const print = { id: 'zq310-field-validation', kind: 'notice-approval', blocks: 'live-issuance', requires: 'x', satisfiedBy: null };
  const last = (out: string) => out.trim().split('\n').at(-1)!;

  it('says live issuance stays blocked while a live-issuance gate is open, and names skipped live checks', async () => {
    const r = await checkAsync({ gates: [{ id: GATE, satisfiedBy: satisfied }, feature, print] }, '--offline');
    expect(r.code).toBe(0);
    expect(last(r.out)).toBe('Release gates: the release may go (2 of 3 satisfied, 1 without the live check (--offline)). LIVE ISSUANCE STAYS BLOCKED: zq310-field-validation open.');
    expect(last(r.out)).not.toMatch(/all \d+ satisfied/);
  });

  it('says so plainly when every gate is satisfied', async () => {
    const r = await checkAsync({ gates: [{ id: GATE, satisfiedBy: satisfied }] });
    expect(r.code).toBe(0);
    expect(last(r.out)).toBe('Release gates: the release may go (1 of 1 satisfied). Live issuance: no gate open.');
  });

  it('an unreachable server still blocks the release', async () => {
    const r = await checkAsync({ gates: [feature, print] });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/could not reach http:\/\/127\.0\.0\.1:9\/api\/health/);
  });
});
