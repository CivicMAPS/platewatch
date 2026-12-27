/**
 * The infringement hand-off contract versions (docs/INFRINGEMENT-CONTRACT.md).
 *
 * 1.0 is frozen: `schemas/platewatch-infringement-handoff.v1.schema.json` is byte-identical to the
 * copy CivicMaps embeds (PlateWatch 3d54c39) and is never edited again.
 * 1.1 (`…v1.1.schema.json`) is 1.0 plus the fields listed in V1_1_ADDITIONS.
 * 1.2 (`…v1.2.schema.json`, owner 15/12/2026) is 1.1 plus offence 728 (permit zone, no valid
 * permit): the values listed in V1_2_ADDITIONS. Only a 728 hand-off uses them, so 701 and 702 stay
 * 1.1 and a host that has not adopted 1.2 loses nothing: a 728 is stopped before its wizard opens.
 * 1.3 (`…v1.3.schema.json`, owner 27/12/2026) is 1.2 plus offence 621 (No Parking): the values
 * listed in V1_3_ADDITIONS. Only a 621 hand-off uses them.
 *
 * A hand-off is labelled with the lowest version that describes it, so one that uses none of the
 * 1.1 fields still validates against a host that only knows 1.0. Hosts say which versions they
 * accept (`EnforcementMapsHost.handoffVersions`); a host that says nothing predates versioning and
 * accepts 1.0 only. The check runs before the wizard opens, so no infringement number is allocated
 * for a hand-off the host would reject at confirmation.
 *
 * This module has no schema validator in it so it can ship in the client; the server validates
 * with `server/handoffContract.ts`.
 */

export const HANDOFF_VERSIONS = ['1.0', '1.1', '1.2', '1.3'] as const;
export type HandoffVersion = (typeof HANDOFF_VERSIONS)[number];

/** Versions accepted by a host that does not declare any (CivicMaps embedded PlateWatch 1.0.0). */
export const UNDECLARED_HOST_VERSIONS: readonly HandoffVersion[] = ['1.0'];

type Loose = Record<string, unknown> | undefined;
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/** What 1.1 adds to 1.0. `path` is a JSON pointer into the hand-off (`*` = any array item). */
export const V1_1_ADDITIONS: readonly { path: string; why: string; present(h: unknown): boolean }[] = [
  { path: '/offence/decisionRule', why: 'Time-first offence decision (701 before 702).', present: (h) => obj(obj(h)?.offence)?.decisionRule !== undefined },
  { path: '/payment/method', why: 'Automatic lookup or officer check (WF-S30 rev B).', present: (h) => obj(obj(h)?.payment)?.method !== undefined },
  { path: '/payment/lastValidPayment', why: 'Latest payment found for another area, segment or side (WF-S30 30i).', present: (h) => obj(obj(h)?.payment)?.lastValidPayment !== undefined },
  {
    path: '/evidence/*/role=payment_ticket',
    why: 'Photo of an expired dashboard ticket (OQ30-3).',
    present: (h) => Array.isArray(obj(h)?.evidence) && (obj(h)!.evidence as unknown[]).some((e) => obj(e)?.role === 'payment_ticket'),
  },
  { path: '/sighting/positionCheck', why: 'Same position? (tyre/valve) on an overstay (field test 2026-12-07 1.4).', present: (h) => obj(obj(h)?.sighting)?.positionCheck !== undefined },
];

/** The 1.1 additions a hand-off uses (their paths). */
export function v1_1FeaturesUsed(h: unknown): string[] {
  return V1_1_ADDITIONS.filter((a) => a.present(h)).map((a) => a.path);
}

/** What 1.2 adds to 1.1: offence 728 at a permit-zone check (owner 15/12/2026). */
export const V1_2_ADDITIONS: readonly { path: string; why: string; present(h: unknown): boolean }[] = [
  { path: '/offence/suggestedCode=728', why: 'Parked in a permit zone without a valid permit (Road Safety Road Rules 2017 r 185(1)).', present: (h) => obj(obj(h)?.offence)?.suggestedCode === '728' },
  { path: '/offence/basis=no_valid_permit', why: 'No permit counting here; the vehicle checked for a displayed permit.', present: (h) => obj(obj(h)?.offence)?.basis === 'no_valid_permit' },
  { path: '/offence/spaceType=permit_zone', why: 'The space is a permit zone (or a timed kerb that is one at the time).', present: (h) => obj(obj(h)?.offence)?.spaceType === 'permit_zone' },
  { path: '/offence/permitCheck', why: 'Permits held for the plate and when the vehicle was checked.', present: (h) => obj(obj(h)?.offence)?.permitCheck !== undefined },
  { path: '/sighting/observationId=null', why: 'A permit-zone check starts no timing.', present: (h) => { const s = obj(obj(h)?.sighting); return !!s && 'observationId' in s && s.observationId === null; } },
];

/** The 1.2 additions a hand-off uses (their paths). */
export function v1_2FeaturesUsed(h: unknown): string[] {
  return V1_2_ADDITIONS.filter((a) => a.present(h)).map((a) => a.path);
}

/** What 1.3 adds to 1.2: offence 621 in No Parking (owner 27/12/2026). */
export const V1_3_ADDITIONS: readonly { path: string; why: string; present(h: unknown): boolean }[] = [
  { path: '/offence/suggestedCode=621', why: 'Stopped contrary to a no parking sign (Road Safety Road Rules 2017 r 168(1)).', present: (h) => obj(obj(h)?.offence)?.suggestedCode === '621' },
  { path: '/offence/basis=no_parking', why: 'Still there after the time allowed to stop.', present: (h) => obj(obj(h)?.offence)?.basis === 'no_parking' },
  { path: '/offence/spaceType=no_parking', why: 'No Parking was in force on the kerb.', present: (h) => obj(obj(h)?.offence)?.spaceType === 'no_parking' },
];

/** The 1.3 additions a hand-off uses (their paths). */
export function v1_3FeaturesUsed(h: unknown): string[] {
  return V1_3_ADDITIONS.filter((a) => a.present(h)).map((a) => a.path);
}

/** The lowest contract version that describes this hand-off. */
export function minimumHandoffVersion(h: unknown): HandoffVersion {
  if (v1_3FeaturesUsed(h).length) return '1.3';
  if (v1_2FeaturesUsed(h).length) return '1.2';
  return v1_1FeaturesUsed(h).length ? '1.1' : '1.0';
}

/** How a host declares the versions it accepts: a fixed list, or asked when needed (the development backend asks its server). */
export type HostHandoffVersions = readonly string[] | (() => Promise<readonly string[]>);

/** The versions a host accepts. A host that declares nothing, or cannot say, accepts 1.0 only. */
export async function hostHandoffVersions(host: { handoffVersions?: HostHandoffVersions } | undefined): Promise<readonly string[]> {
  const declared = host?.handoffVersions;
  if (!declared) return UNDECLARED_HOST_VERSIONS;
  if (typeof declared !== 'function') return declared;
  try {
    return await declared();
  } catch {
    return UNDECLARED_HOST_VERSIONS;
  }
}

/** Throws, before the wizard opens, when the host would reject this hand-off's version. */
export async function assertHostAcceptsHandoff(host: { handoffVersions?: HostHandoffVersions } | undefined, handoff: { schemaVersion: string }): Promise<void> {
  const accepted = await hostHandoffVersions(host);
  if (accepted.includes(handoff.schemaVersion)) return;
  throw new Error(`the infringement service cannot take hand-off ${handoff.schemaVersion} yet (it accepts ${accepted.join(', ') || 'none'}). No number was used. It must be updated before issuing.`);
}
