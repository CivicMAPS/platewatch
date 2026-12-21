/**
 * WS7: the republish of a boundary street's kerbs (owner 21/12/2026). Each kerb of the street keeps
 * its ID, external ID and own area; it gains the other areas its side accepts and links the
 * permit lists for those areas. Only the street's kerbs are written: no list is added or removed.
 * The input is the council's lists as exported from the server; it is never committed.
 */
import { permitStreet } from './streetName';
import type { AllowList, PlateList, TimedList } from './types';

export interface BorderStreetPlan {
  /** The council code of the kerbs (from their external or display ID), e.g. "copp". */
  council: string;
  street: string;
  /** By the kerb's own area: the other areas it accepts. Armstrong St: 23 → 24, 23B, 24B. */
  accepts: Record<string, string[]>;
  /** The permit (allow) lists to link, by name: COPP-RPA-23, -23B, -24, -24B. */
  permitLists: string[];
}

export interface BorderStreetResult {
  kerbs: TimedList[];
  /** Permit list names with their IDs, as linked. */
  linked: { name: string; id: string }[];
  problems: string[];
}

/** The kerb's council: from its display ID (which keeps the council code), else its external ID, as the engine does. */
const councilOf = (l: TimedList) => [l.displayId, l.externalId].map((x) => /^(?:\d+-)?([a-z]{2,8})-/.exec(x ?? '')?.[1]).find(Boolean);
const nameKey = (s: string) => s.trim().toUpperCase().replace(/\s+/g, ' ');

export function borderStreetKerbs(lists: readonly PlateList[], plan: BorderStreetPlan): BorderStreetResult {
  const problems: string[] = [];
  const street = permitStreet(plan.street);
  const linked: { name: string; id: string }[] = [];
  for (const name of plan.permitLists) {
    const found = lists.filter((l): l is AllowList => l.type === 'allow' && nameKey(l.name) === nameKey(name));
    if (found.length === 1) linked.push({ name, id: found[0]!.id });
    else problems.push(found.length ? `Permit list ${name}: ${found.length} lists have this name; merge them first.` : `Permit list ${name}: not found.`);
  }
  const kerbs: TimedList[] = [];
  for (const l of lists) {
    if (l.type !== 'timed' || councilOf(l) !== plan.council || permitStreet(l.segment.street) !== street) continue;
    const own = l.rpa?.trim().toUpperCase() ?? '';
    const accepts = plan.accepts[own];
    if (!accepts) {
      problems.push(`${l.displayId ?? l.externalId ?? l.id}: RPA "${l.rpa ?? ''}" is not one of ${Object.keys(plan.accepts).join(', ')}.`);
      continue;
    }
    if (l.noPermitRestrictions) {
      problems.push(`${l.displayId ?? l.externalId ?? l.id}: marked "no residential permit restrictions".`);
      continue;
    }
    kerbs.push({
      ...structuredClone(l),
      acceptedAreas: accepts.map((a) => a.toUpperCase()).filter((a) => a !== own),
      allowListIds: [...new Set([...l.allowListIds, ...linked.map((x) => x.id)])],
    });
  }
  if (!kerbs.length && !problems.length) problems.push(`No ${plan.council} kerbs on ${plan.street}.`);
  return { kerbs, linked, problems };
}

/** Armstrong Street, CoPP (owner decisions 1–3, 21/12/2026). */
export const ARMSTRONG_STREET: BorderStreetPlan = {
  council: 'copp',
  street: 'Armstrong Street',
  accepts: { '23': ['24', '23B', '24B'], '24': ['23', '23B', '24B'] },
  permitLists: ['COPP-RPA-23', 'COPP-RPA-23B', 'COPP-RPA-24', 'COPP-RPA-24B'],
};
