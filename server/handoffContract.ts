/**
 * Server-side validation of infringement hand-offs against the versioned contract
 * (docs/INFRINGEMENT-CONTRACT.md, src/lib/handoffContract.ts).
 *
 * - `1.3` validates against the 1.3 schema (1.2 plus offence 621, owner 27/12/2026).
 * - `1.2` validates against the 1.2 schema (1.1 plus offence 728, owner 15/12/2026).
 * - `1.1` validates against the 1.1 schema.
 * - `1.0` validates against the frozen 1.0 schema (the CivicMaps embedded contract).
 * - `1.0` that fails 1.0 but passes the 1.1 rules is a standalone record labelled 1.0 before the
 *   versions were split (PlateWatch 1.4–1.6). It is accepted as profile `1.0-standalone`, but only
 *   where the caller allows it (`allowStandalone1_0`): the signed-bundle path that standalone
 *   handsets use. Elsewhere 1.0 means strict 1.0. The record itself is never relabelled or
 *   rewritten: it is signed, and its hash must still match.
 *
 * Nothing here allocates or signs a number; that stays with the issuing authority's verifier.
 */
import Ajv2020 from 'ajv/dist/2020.js';
import v1_0 from '../schemas/platewatch-infringement-handoff.v1.schema.json';
import v1_1 from '../schemas/platewatch-infringement-handoff.v1.1.schema.json';
import v1_2 from '../schemas/platewatch-infringement-handoff.v1.2.schema.json';
import v1_3 from '../schemas/platewatch-infringement-handoff.v1.3.schema.json';

const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
const validate1_0 = ajv.compile(v1_0);
const validate1_1 = ajv.compile(v1_1);
const validate1_2 = ajv.compile(v1_2);
const validate1_3 = ajv.compile(v1_3);

export type HandoffProfile = '1.0' | '1.1' | '1.2' | '1.3' | '1.0-standalone';
export type HandoffCheck = { ok: true; profile: HandoffProfile } | { ok: false; errors: string[] };
export interface HandoffCheckOptions {
  /** Accept standalone records labelled 1.0 that carry 1.1 fields. Only the signed-bundle path that standalone handsets use sets this. */
  allowStandalone1_0?: boolean;
}

const messages = (errs: typeof validate1_0.errors): string[] =>
  (errs ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}${e.params && 'additionalProperty' in e.params ? ` ${String(e.params.additionalProperty)}` : ''}`);
/** a0, b0, a1, b1, …: the first few errors shown in a rejection then cover both checks. */
const interleave = (a: string[], b: string[]): string[] => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]).flat().filter((x): x is string => x !== undefined);

export function checkHandoff(h: unknown, options: HandoffCheckOptions = {}): HandoffCheck {
  const version = h && typeof h === 'object' ? (h as { schemaVersion?: unknown }).schemaVersion : undefined;
  if (version === '1.3') return validate1_3(h) ? { ok: true, profile: '1.3' } : { ok: false, errors: messages(validate1_3.errors) };
  if (version === '1.2') return validate1_2(h) ? { ok: true, profile: '1.2' } : { ok: false, errors: messages(validate1_2.errors) };
  if (version === '1.1') return validate1_1(h) ? { ok: true, profile: '1.1' } : { ok: false, errors: messages(validate1_1.errors) };
  if (version === '1.0') {
    if (validate1_0(h)) return { ok: true, profile: '1.0' };
    const as1_0 = messages(validate1_0.errors);
    if (!options.allowStandalone1_0) return { ok: false, errors: as1_0 };
    // A copy carries the 1.1 label for the check only; the signed record is left as it is.
    if (validate1_1({ ...(h as object), schemaVersion: '1.1' })) return { ok: true, profile: '1.0-standalone' };
    // Report the record's own 1.0 errors first, labelled, with the standalone (1.1 rules) errors.
    return { ok: false, errors: interleave(as1_0.map((m) => `as 1.0: ${m}`), messages(validate1_1.errors).map((m) => `as standalone 1.0 (1.1 rules): ${m}`)) };
  }
  return { ok: false, errors: [`/schemaVersion must be one of 1.0, 1.1, 1.2, 1.3 (got ${JSON.stringify(version ?? null)})`] };
}

/**
 * Position check rules, applied by the verifier after the contract check (owner decisions,
 * 13/12/2026; docs/INFRINGEMENT-CONTRACT.md):
 *
 * - Any hand-off whose officer answered "Same position? (tyre/valve)" with No (`samePosition` not
 *   true) is refused: the vehicle moved, so there is no overstay. The client never opens the wizard
 *   on that answer; the verifier does not trust the client.
 * - A 1.1 (or 1.2) overstay (offence 701) must carry the position check. The client always asks on an
 *   overstay before the wizard, so a genuine 1.1 701 always has it. So must a No Parking 621 (1.3),
 *   which also rests on the vehicle not having moved between two sightings.
 * - A standalone record labelled 1.0 (`1.0-standalone`) may omit it: some were signed before the
 *   check existed. A plain 1.0 record never carries it.
 *
 * Returns the reason for refusal, or null.
 */
export function positionCheckRefusal(h: unknown, issued: { offenceCode: string; profile: HandoffProfile }): string | null {
  const pos = (h as { sighting?: { positionCheck?: { samePosition?: unknown } } } | null)?.sighting?.positionCheck;
  if (pos !== undefined && pos !== null && pos.samePosition !== true) return 'The officer recorded that the vehicle had moved.';
  if ((pos === undefined || pos === null) && issued.offenceCode === '701' && (issued.profile === '1.1' || issued.profile === '1.2'))
    return `A ${issued.profile} overstay (701) needs the position check (tyre/valve).`;
  if ((pos === undefined || pos === null) && issued.offenceCode === '621') return 'A No Parking infringement (621) needs the position check (tyre/valve).';
  return null;
}
