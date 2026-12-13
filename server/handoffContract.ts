/**
 * Server-side validation of infringement hand-offs against the versioned contract
 * (docs/INFRINGEMENT-CONTRACT.md, src/lib/handoffContract.ts).
 *
 * - `1.1` validates against the 1.1 schema.
 * - `1.0` validates against the frozen 1.0 schema (the CivicMaps embedded contract).
 * - `1.0` that fails 1.0 but passes the 1.1 rules is a standalone record labelled 1.0 before the
 *   versions were split (PlateWatch 1.4–1.6). It is accepted as profile `1.0-standalone`. The
 *   record itself is never relabelled or rewritten: it is signed, and its hash must still match.
 *
 * Nothing here allocates or signs a number; that stays with the issuing authority's verifier.
 */
import Ajv2020 from 'ajv/dist/2020.js';
import v1_0 from '../schemas/platewatch-infringement-handoff.v1.schema.json';
import v1_1 from '../schemas/platewatch-infringement-handoff.v1.1.schema.json';

const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
const validate1_0 = ajv.compile(v1_0);
const validate1_1 = ajv.compile(v1_1);

export type HandoffProfile = '1.0' | '1.1' | '1.0-standalone';
export type HandoffCheck = { ok: true; profile: HandoffProfile } | { ok: false; errors: string[] };

const messages = (errs: typeof validate1_0.errors): string[] => (errs ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`);

export function checkHandoff(h: unknown): HandoffCheck {
  const version = h && typeof h === 'object' ? (h as { schemaVersion?: unknown }).schemaVersion : undefined;
  if (version === '1.1') return validate1_1(h) ? { ok: true, profile: '1.1' } : { ok: false, errors: messages(validate1_1.errors) };
  if (version === '1.0') {
    if (validate1_0(h)) return { ok: true, profile: '1.0' };
    // A copy carries the 1.1 label for the check only; the signed record is left as it is.
    if (validate1_1({ ...(h as object), schemaVersion: '1.1' })) return { ok: true, profile: '1.0-standalone' };
    return { ok: false, errors: messages(validate1_1.errors) };
  }
  return { ok: false, errors: [`/schemaVersion must be one of 1.0, 1.1 (got ${JSON.stringify(version ?? null)})`] };
}
