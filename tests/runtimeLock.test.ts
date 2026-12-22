// Review R5 (22/12/2026): the server image installs a locked runtime tree, the one CI tests, and a
// certificate bundle kept in the repository, so two builds of one commit install the same thing.
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain .mjs script
import { runtimeLock } from '../scripts/runtime-lock.mjs';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('server image inputs (review R5)', () => {
  it('server/runtime-package-lock.json is the tree package-lock.json installs (run node scripts/runtime-lock.mjs)', () => {
    const want = runtimeLock(JSON.parse(read('package-lock.json')), JSON.parse(read('server/runtime-package.json')));
    expect(JSON.parse(read('server/runtime-package-lock.json'))).toEqual(want);
    for (const [at, p] of Object.entries(want.packages as Record<string, { version?: string; integrity?: string }>)) {
      if (at) expect(p.integrity, at).toMatch(/^sha512-/);
    }
  });

  it('a runtime version that differs from package-lock.json is refused', () => {
    const pkg = JSON.parse(read('server/runtime-package.json'));
    expect(() => runtimeLock(JSON.parse(read('package-lock.json')), { ...pkg, dependencies: { ...pkg.dependencies, pg: '0.0.1' } })).toThrow(/pg: server\/runtime-package.json has 0.0.1/);
  });

  it('the image installs from the lock and copies the kept certificate bundle, fetching nothing by URL', () => {
    const docker = read('server/Dockerfile');
    expect(docker).toContain('npm ci --omit=dev');
    expect(docker).not.toMatch(/npm install/);
    expect(docker).not.toMatch(/^ADD\s+https?:/m);
    expect(docker).toContain('cp server/certs/rds-global-bundle.pem /out/rds-ca.pem');
  });

  it('the kept Amazon RDS bundle parses, has the ap-southeast-2 roots and none expires within a year', () => {
    const pems = read('server/certs/rds-global-bundle.pem').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
    expect(pems.length).toBeGreaterThan(50);
    const certs = pems.map((p) => new X509Certificate(p));
    expect(certs.filter((c) => c.subject.includes('Amazon RDS ap-southeast-2 Root CA')).length).toBeGreaterThanOrEqual(3);
    const soon = Date.now() + 365 * 86_400_000;
    expect(certs.filter((c) => Date.parse(c.validTo) < soon).map((c) => c.subject)).toEqual([]);
  });
});
