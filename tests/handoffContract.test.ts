/**
 * Infringement hand-off contract 1.0 / 1.1 / 1.2 (docs/INFRINGEMENT-CONTRACT.md).
 *
 * Fixtures (tests/fixtures/handoff):
 * - embedded-1.0: payloads from the CivicMaps embedded builder (CivicMaps-rebuild baa741b,
 *   apps/platewatch, PlateWatch 3d54c39), captured from its own tests.
 * - standalone-1.0: payloads from this builder before the split (1.6.0, ab564c1), labelled 1.0. Each
 *   is one of the five that the readiness review (13/12/2026) found failing the CivicMaps schema.
 * - v1.1: every 1.1 addition in one payload (schema coverage, not a realistic sighting).
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { checkHandoff, positionCheckRefusal } from '../server/handoffContract';

/** The signed-bundle path (standalone handsets): standalone records labelled 1.0 are allowed. */
const BUNDLE = { allowStandalone1_0: true } as const;
import { assertHostAcceptsHandoff, minimumHandoffVersion, V1_1_ADDITIONS, v1_1FeaturesUsed, V1_2_ADDITIONS, v1_2FeaturesUsed } from '../src/lib/handoffContract';
import { handoffVersionsFromFeatures } from '../src/lib/backend';

const SCHEMAS = new URL('../schemas/', import.meta.url);
const FIXTURES = new URL('./fixtures/handoff/', import.meta.url);
const raw = (name: string) => readFileSync(new URL(name, SCHEMAS));
const json = <T = Record<string, any>>(u: URL): T => JSON.parse(readFileSync(u, 'utf8')) as T;
const fixtures = (dir: string) => readdirSync(new URL(`${dir}/`, FIXTURES)).sort().map((f) => [f, json(new URL(`${dir}/${f}`, FIXTURES))] as const);

const v1_0 = JSON.parse(raw('platewatch-infringement-handoff.v1.schema.json').toString('utf8'));
const v1_1 = JSON.parse(raw('platewatch-infringement-handoff.v1.1.schema.json').toString('utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
const strict1_0 = ajv.compile(v1_0);
const strict1_0Errors = (h: unknown) => (strict1_0(h) ? [] : (strict1_0.errors ?? []).map((e) => `${e.instancePath} ${e.message}${e.params && 'additionalProperty' in e.params ? ` ${e.params.additionalProperty}` : ''}`));

/**
 * SHA-256 of the 1.0 schema, pinned to TechCorp25/CivicMaps-rebuild baa741b0b58888a7898cc93a996610a5ee5abef1
 * (apps/platewatch/schemas/platewatch-infringement-handoff.v1.schema.json). CivicMaps took that file
 * from PlateWatch 3d54c390c2e3c0ae0e1614be993b51f5145a1368 unchanged: the hash is the same at both.
 */
const CIVICMAPS_1_0_SHA256 = '36008e501212354a24f2ce6ee56e248c11c40a87c06f8f5beb8bb7d65e37132b';

describe('1.0 is frozen as the CivicMaps embedded contract', () => {
  it('is byte-identical to the CivicMaps copy', () => {
    expect(createHash('sha256').update(raw('platewatch-infringement-handoff.v1.schema.json')).digest('hex')).toBe(CIVICMAPS_1_0_SHA256);
  });

  it.runIf(!!process.env.CIVICMAPS_REBUILD_DIR)('matches the CivicMaps checkout in CIVICMAPS_REBUILD_DIR', () => {
    const theirs = readFileSync(`${process.env.CIVICMAPS_REBUILD_DIR}/apps/platewatch/schemas/platewatch-infringement-handoff.v1.schema.json`);
    expect(theirs.equals(raw('platewatch-infringement-handoff.v1.schema.json'))).toBe(true);
  });
});

describe('1.1 is 1.0 plus exactly the listed additions', () => {
  it('removing the additions from 1.1 gives 1.0', () => {
    const s = structuredClone(v1_1);
    delete s.$comment;
    s.$id = v1_0.$id;
    s.title = v1_0.title;
    s.properties.schemaVersion = { const: '1.0' };
    delete s.properties.offence.properties.decisionRule;
    delete s.properties.payment.properties.method;
    delete s.properties.payment.properties.lastValidPayment;
    s.properties.evidence.items.properties.role.enum = s.properties.evidence.items.properties.role.enum.filter((r: string) => r !== 'payment_ticket');
    delete s.properties.sighting.properties.positionCheck;
    expect(s).toEqual(v1_0);
  });

  it('lists the five additions', () => {
    expect(V1_1_ADDITIONS.map((a) => a.path)).toEqual([
      '/offence/decisionRule', '/payment/method', '/payment/lastValidPayment', '/evidence/*/role=payment_ticket', '/sighting/positionCheck',
    ]);
  });
});

describe('legacy CivicMaps 1.0 payloads stay valid', () => {
  const all = fixtures('embedded-1.0');
  it('has the captured fixtures', () => expect(all.length).toBe(3));
  for (const [name, h] of all) {
    it(name, () => {
      expect(h.schemaVersion).toBe('1.0');
      expect(strict1_0Errors(h)).toEqual([]);
      expect(checkHandoff(h)).toEqual({ ok: true, profile: '1.0' });
      expect(minimumHandoffVersion(h)).toBe('1.0');
      // 1.1 is a superset: the same content is valid under the 1.1 label.
      expect(checkHandoff({ ...h, schemaVersion: '1.1' })).toEqual({ ok: true, profile: '1.1' });
    });
  }
});

describe('regression: the five standalone 1.0 payloads that failed the CivicMaps schema', () => {
  /** What the CivicMaps 1.0 schema reported for each (readiness review, 13/12/2026). */
  const FAILURE: Record<string, string[]> = {
    '1-schema-position-check.json': ['/sighting must NOT have additional properties positionCheck'],
    '2-overstay-position-check.json': ['/sighting must NOT have additional properties positionCheck'],
    '3-ticket-photo-payment-method.json': ['/payment must NOT have additional properties method', '/evidence/2/role must be equal to one of the allowed values'],
    '4-earlier-sighting-ticket-photo.json': ['/evidence/2/role must be equal to one of the allowed values'],
    '5-lookalike-position-check.json': ['/sighting must NOT have additional properties positionCheck'],
  };
  const all = fixtures('standalone-1.0');
  it('has all five', () => expect(all.map(([n]) => n)).toEqual(Object.keys(FAILURE)));
  for (const [name, h] of all) {
    it(`${name}: reproduces the failure against 1.0, then passes the upgraded contract`, () => {
      expect(h.schemaVersion).toBe('1.0');
      expect(strict1_0Errors(h)).toEqual(FAILURE[name]);
      // Already-signed records keep their label: accepted as a standalone 1.0 record, unchanged.
      const before = JSON.stringify(h);
      expect(checkHandoff(h, BUNDLE)).toEqual({ ok: true, profile: '1.0-standalone' });
      expect(JSON.stringify(h)).toBe(before);
      // Off the signed-bundle path, 1.0 means strict 1.0 (security review of #152, finding 2).
      expect(checkHandoff(h)).toEqual({ ok: false, errors: FAILURE[name] });
      // New hand-offs with the same content are labelled 1.1 and validate as 1.1.
      expect(minimumHandoffVersion(h)).toBe('1.1');
      expect(checkHandoff({ ...h, schemaVersion: '1.1' })).toEqual({ ok: true, profile: '1.1' });
    });
  }
});

describe('1.1 payloads', () => {
  const h = json(new URL('v1.1/all-additions.json', FIXTURES));
  it('validates as 1.1 and uses every addition', () => {
    expect(checkHandoff(h)).toEqual({ ok: true, profile: '1.1' });
    expect(v1_1FeaturesUsed(h)).toEqual(V1_1_ADDITIONS.map((a) => a.path));
  });

  it('is refused by the strict 1.0 schema, one error per addition', () => {
    expect(strict1_0Errors({ ...h, schemaVersion: '1.0' })).toEqual([
      '/offence must NOT have additional properties decisionRule',
      '/payment must NOT have additional properties method',
      '/payment must NOT have additional properties lastValidPayment',
      '/evidence/2/role must be equal to one of the allowed values',
      '/sighting must NOT have additional properties positionCheck',
    ]);
  });

  it('each addition alone makes a 1.0 payload need 1.1, and the detector agrees with the schema', () => {
    const [, base] = fixtures('embedded-1.0')[0]!;
    const ticket = { scanId: 's2', role: 'payment_ticket', capturedAt: base.times.scanAt, sha256: 'b'.repeat(64), mime: 'image/jpeg' };
    const variants = [
      { ...base, offence: { ...base.offence, decisionRule: 'time_first' } },
      { ...base, payment: { ...base.payment, method: 'lookup' } },
      { ...base, payment: { ...base.payment, lastValidPayment: { source: 'paystay', sourceRef: '33882598', paidFrom: base.times.timeFrom, paidTo: base.times.timeFrom } } },
      { ...base, evidence: [...base.evidence, ticket] },
      { ...base, sighting: { ...base.sighting, positionCheck: { samePosition: true, at: base.times.scanAt } } },
    ];
    for (const v of variants) {
      expect(minimumHandoffVersion(v)).toBe('1.1');
      expect(strict1_0(v)).toBe(false);
      expect(checkHandoff(v, BUNDLE)).toEqual({ ok: true, profile: '1.0-standalone' });
      expect(checkHandoff(v).ok).toBe(false);
    }
  });
});

describe('rejections', () => {
  const [, base] = fixtures('embedded-1.0')[0]!;
  const rejected = (h: unknown) => checkHandoff(h, BUNDLE).ok;
  it('an unknown or missing version', () => {
    expect(rejected({ ...base, schemaVersion: '1.4' })).toBe(false);
    expect(rejected({ ...base, schemaVersion: undefined })).toBe(false);
    expect(rejected(null)).toBe(false);
  });
  it('unknown properties under either label', () => {
    for (const schemaVersion of ['1.0', '1.1']) expect(rejected({ ...base, schemaVersion, sighting: { ...base.sighting, unexpected: 1 } })).toBe(false);
  });
  it('a 1.1-only evidence role that is still not allowed, and a 701 carrying a 702 variant', () => {
    expect(rejected({ ...base, evidence: [{ ...base.evidence[0], role: 'selfie' }] })).toBe(false);
    expect(rejected({ ...base, offence: { ...base.offence, suggestedCode: '701', internalVariant: 'no_payment', variantSource: 'derived' } })).toBe(false);
  });
  it('a 1.0-labelled record with a 1.1 field and an unknown property', () => {
    const h = { ...base, sighting: { ...base.sighting, positionCheck: { samePosition: true, at: base.times.scanAt }, unexpected: 1 } };
    expect(rejected(h)).toBe(false);
    expect(checkHandoff(h).ok).toBe(false);
  });
  it('a 1.0 record that fails both checks reports its own 1.0 errors first, labelled (finding 3)', () => {
    const h = { ...base, sighting: { ...base.sighting, unexpected: 1 } };
    const r = checkHandoff(h, BUNDLE);
    expect(r.ok).toBe(false);
    const errors = r.ok ? [] : r.errors;
    expect(errors[0]).toBe('as 1.0: /sighting must NOT have additional properties unexpected');
    expect(errors[1]).toBe('as standalone 1.0 (1.1 rules): /sighting must NOT have additional properties unexpected');
    // Without the standalone allowance only the 1.0 errors, unlabelled.
    expect(checkHandoff(h)).toEqual({ ok: false, errors: ['/sighting must NOT have additional properties unexpected'] });
  });
  it('a malformed 1.1 addition', () => {
    expect(rejected({ ...base, schemaVersion: '1.1', sighting: { ...base.sighting, positionCheck: { samePosition: 'yes' } } })).toBe(false);
    expect(rejected({ ...base, schemaVersion: '1.1', payment: { ...base.payment, method: 'guess' } })).toBe(false);
  });
});

describe('host version gate (before the wizard allocates a number)', () => {
  it('a host that declares nothing accepts 1.0 only', async () => {
    await expect(assertHostAcceptsHandoff({}, { schemaVersion: '1.0' })).resolves.toBeUndefined();
    await expect(assertHostAcceptsHandoff({}, { schemaVersion: '1.1' })).rejects.toThrow(/cannot take hand-off 1\.1/);
    await expect(assertHostAcceptsHandoff(undefined, { schemaVersion: '1.1' })).rejects.toThrow();
  });
  it('a host that declares only 1.0 refuses 1.1', async () => {
    await expect(assertHostAcceptsHandoff({ handoffVersions: ['1.0'] }, { schemaVersion: '1.1' })).rejects.toThrow(/accepts 1\.0\)/);
  });
  it('a host that declares 1.1 accepts both, as a list or a lookup', async () => {
    for (const v of ['1.0', '1.1']) {
      await expect(assertHostAcceptsHandoff({ handoffVersions: ['1.0', '1.1'] }, { schemaVersion: v })).resolves.toBeUndefined();
      await expect(assertHostAcceptsHandoff({ handoffVersions: async () => ['1.0', '1.1'] }, { schemaVersion: v })).resolves.toBeUndefined();
    }
  });
  it('a lookup that fails counts as 1.0 only', async () => {
    await expect(assertHostAcceptsHandoff({ handoffVersions: async () => { throw new Error('offline'); } }, { schemaVersion: '1.1' })).rejects.toThrow(/accepts 1\.0\)/);
  });
});

describe('position check (security review of #152 finding 1; owner decision 13/12/2026)', () => {
  const [, base] = fixtures('embedded-1.0')[0]!;
  const same = { samePosition: true, at: base.times.scanAt };
  const sighting = (positionCheck?: unknown) => ({ ...base.sighting, ...(positionCheck === undefined ? {} : { positionCheck }) });
  const v1_1 = (positionCheck?: unknown) => ({ ...base, schemaVersion: '1.1', sighting: sighting(positionCheck) });
  const refusal = (h: unknown, offenceCode: '701' | '702', profile: '1.0' | '1.1' | '1.0-standalone') => positionCheckRefusal(h, { offenceCode, profile });

  it('"moved" validates against the schema but is refused, for any offence and label', () => {
    const moved = v1_1({ samePosition: false, at: base.times.scanAt });
    expect(checkHandoff(moved)).toEqual({ ok: true, profile: '1.1' });
    for (const code of ['701', '702'] as const) {
      expect(refusal(moved, code, '1.1')).toMatch(/moved/);
      expect(refusal({ ...moved, schemaVersion: '1.0' }, code, '1.0-standalone')).toMatch(/moved/);
    }
  });
  it('a 1.1 overstay (701) without a position check is refused', () => {
    expect(refusal(v1_1(), '701', '1.1')).toMatch(/needs the position check/);
    expect(refusal(v1_1(same), '701', '1.1')).toBeNull();
  });
  it('a 1.0-standalone 701 may omit it; a 702 and a plain 1.0 record are not affected', () => {
    expect(refusal({ ...base, sighting: sighting() }, '701', '1.0-standalone')).toBeNull();
    expect(refusal({ ...base, sighting: sighting(same) }, '701', '1.0-standalone')).toBeNull();
    expect(refusal(v1_1(), '702', '1.1')).toBeNull();
    expect(refusal(base, '701', '1.0')).toBeNull();
    expect(refusal(null, '701', '1.1')).toMatch(/needs the position check/);
  });
});

describe('1.2 is 1.1 plus exactly offence 728 (owner 15/12/2026)', () => {
  const v1_2 = JSON.parse(raw('platewatch-infringement-handoff.v1.2.schema.json').toString('utf8'));

  it('removing the 728 additions from 1.2 gives 1.1', () => {
    const s = structuredClone(v1_2);
    s.$comment = v1_1.$comment;
    s.$id = v1_1.$id;
    s.title = v1_1.title;
    s.properties.schemaVersion = { const: '1.1' };
    const o = s.properties.offence;
    o.properties.suggestedCode.enum = o.properties.suggestedCode.enum.filter((c: string) => c !== '728');
    o.properties.basis.enum = o.properties.basis.enum.filter((c: string) => c !== 'no_valid_permit');
    o.properties.spaceType.enum = o.properties.spaceType.enum.filter((c: string) => c !== 'permit_zone');
    delete o.properties.permitCheck;
    o.allOf = o.allOf.slice(0, -1);
    s.properties.sighting.properties.observationId = { type: 'string' };
    delete s.allOf;
    expect(s).toEqual(v1_1);
  });

  it('lists the five additions', () => {
    expect(V1_2_ADDITIONS.map((a) => a.path)).toEqual([
      '/offence/suggestedCode=728', '/offence/basis=no_valid_permit', '/offence/spaceType=permit_zone', '/offence/permitCheck', '/sighting/observationId=null',
    ]);
  });

  it('every 1.0 and 1.1 payload is still valid relabelled 1.2, and keeps its own label', () => {
    const all = [...fixtures('embedded-1.0').map(([, h]) => h), json(new URL('v1.1/all-additions.json', FIXTURES))];
    for (const h of all) {
      expect(checkHandoff({ ...h, schemaVersion: '1.2' })).toEqual({ ok: true, profile: '1.2' });
      expect(minimumHandoffVersion(h)).not.toBe('1.2');
    }
  });

  describe('a 728 hand-off', () => {
    const [, base] = fixtures('embedded-1.0')[0]!;
    const h728 = {
      ...base,
      schemaVersion: '1.2',
      offence: { suggestedCode: '728', basis: 'no_valid_permit', restrictionCode: 'PZ', spaceType: 'permit_zone', permitCheck: { permitsOnRecord: 0, checkedAt: base.times.scanAt, zone: { councilCode: 'com', rpa: '7' } } },
      times: { timeFrom: base.times.scanAt, timeTo: base.times.scanAt, scanAt: base.times.scanAt },
      sighting: { observationId: null, scanId: base.sighting.scanId, scanCount: 1 },
    };
    delete (h728 as Record<string, unknown>).payment;

    it('validates as 1.2 and is labelled 1.2', () => {
      expect(checkHandoff(h728)).toEqual({ ok: true, profile: '1.2' });
      expect(minimumHandoffVersion({ ...h728, schemaVersion: undefined })).toBe('1.2');
      expect(v1_2FeaturesUsed(h728)).toEqual(V1_2_ADDITIONS.map((a) => a.path));
    });

    it('is refused under 1.1 and 1.0', () => {
      expect(checkHandoff({ ...h728, schemaVersion: '1.1' }).ok).toBe(false);
      expect(checkHandoff({ ...h728, schemaVersion: '1.0' }, BUNDLE).ok).toBe(false);
    });

    it('needs its permit check, the 728 basis and space, and no 702 classification or time-first rule', () => {
      const { permitCheck: _p, ...noCheck } = h728.offence;
      expect(checkHandoff({ ...h728, offence: noCheck }).ok).toBe(false);
      expect(checkHandoff({ ...h728, offence: { ...h728.offence, basis: 'allowance_exceeded' } }).ok).toBe(false);
      expect(checkHandoff({ ...h728, offence: { ...h728.offence, spaceType: 'timed' } }).ok).toBe(false);
      expect(checkHandoff({ ...h728, offence: { ...h728.offence, internalVariant: 'no_payment', variantSource: 'derived' } }).ok).toBe(false);
      expect(checkHandoff({ ...h728, offence: { ...h728.offence, decisionRule: 'time_first' } }).ok).toBe(false);
    });

    it('701 and 702 still need a timing; only 728 carries the permit check', () => {
      expect(checkHandoff({ ...base, schemaVersion: '1.2', sighting: { ...base.sighting, observationId: null } }).ok).toBe(false);
      expect(checkHandoff({ ...base, schemaVersion: '1.2', offence: { ...base.offence, permitCheck: h728.offence.permitCheck } }).ok).toBe(false);
      expect(checkHandoff({ ...base, schemaVersion: '1.2', offence: { ...base.offence, basis: 'no_valid_permit' } }).ok).toBe(false);
    });

    it('a host that has not adopted 1.2 stops it before the wizard; one that has takes it', async () => {
      await expect(assertHostAcceptsHandoff({ handoffVersions: ['1.0', '1.1'] }, h728)).rejects.toThrow(/cannot take hand-off 1\.2/);
      await expect(assertHostAcceptsHandoff({ handoffVersions: ['1.0', '1.1', '1.2'] }, h728)).resolves.toBeUndefined();
    });

    it('the verifier asks no position check of a 728, and still asks it of a 1.2 overstay', () => {
      expect(positionCheckRefusal(h728, { offenceCode: '728', profile: '1.2' })).toBeNull();
      expect(positionCheckRefusal({ ...base, schemaVersion: '1.2' }, { offenceCode: '701', profile: '1.2' })).toMatch(/1\.2 overstay/);
    });
  });
});

describe('hand-off versions a server advertises', () => {
  it('handoff-1.2 → 1.0, 1.1 and 1.2; handoff-1.1 → 1.0 and 1.1; none → 1.0', () => {
    expect(handoffVersionsFromFeatures(['tag-permits', 'handoff-1.1', 'handoff-1.2'])).toEqual(['1.0', '1.1', '1.2']);
    expect(handoffVersionsFromFeatures(['tag-permits', 'handoff-1.1'])).toEqual(['1.0', '1.1']);
    expect(handoffVersionsFromFeatures(undefined)).toEqual(['1.0']);
  });
});

describe('1.3 is 1.2 plus exactly offence 621 (owner 27/12/2026)', () => {
  it('removing the 621 additions from 1.3 gives 1.2', () => {
    const v1_2 = JSON.parse(raw('platewatch-infringement-handoff.v1.2.schema.json').toString('utf8'));
    const s = JSON.parse(raw('platewatch-infringement-handoff.v1.3.schema.json').toString('utf8'));
    Object.assign(s, { $comment: v1_2.$comment, $id: v1_2.$id, title: v1_2.title });
    s.properties.schemaVersion = { const: '1.2' };
    const o = s.properties.offence;
    o.properties.suggestedCode.enum = o.properties.suggestedCode.enum.filter((c: string) => c !== '621');
    o.properties.basis.enum = o.properties.basis.enum.filter((c: string) => c !== 'no_parking');
    o.properties.spaceType.enum = o.properties.spaceType.enum.filter((c: string) => c !== 'no_parking');
    o.allOf = o.allOf.slice(0, -1);
    // 621 rests on a timing too, so it needs its observation as 701 and 702 do.
    expect(JSON.parse(JSON.stringify(s).replace('"702","621"', '"702"'))).toEqual(v1_2);
  });
});
