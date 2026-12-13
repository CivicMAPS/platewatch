/**
 * Owner review of workstream 1 (13/12/2026): no PlateWatch release with hand-off contract 1.1 ships
 * before CivicMaps adopts the 1.1 verifier (docs/INFRINGEMENT-CONTRACT.md, step 1). The gate lives in
 * release-gates.json; CI and `npm run android:release` refuse to release while it is open.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');
const gatesFile = JSON.parse(read('release-gates.json')) as { gates: { id: string; satisfiedBy: unknown }[] };
const check = (gates: unknown) => {
  const dir = mkdtempSync(join(tmpdir(), 'platewatch-gates-'));
  const file = join(dir, 'release-gates.json');
  writeFileSync(file, JSON.stringify(gates));
  return spawnSync(process.execPath, [new URL('scripts/check-release-gates.mjs', root).pathname, file], { encoding: 'utf8' }).status;
};
const GATE = 'civicmaps-verifier-handoff-1.1';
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
    const open = gatesFile.gates.some((g) => !g.satisfiedBy);
    expect(spawnSync(process.execPath, [new URL('scripts/check-release-gates.mjs', root).pathname], { encoding: 'utf8' }).status).toBe(open ? 1 : 0);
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
