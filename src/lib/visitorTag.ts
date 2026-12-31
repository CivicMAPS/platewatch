/**
 * Visitor permit tags (owner 29/12/2026). A visitor permit belongs to the address, not the vehicle, so
 * a plate seen with one is tagged: in that parking area its next 728 alert asks for a check. The tag is
 * a prompt, never proof. It lasts as long as that permit is valid or, with no expiry entered, 12
 * months from the last time it was seen. Pure: no storage, no UI.
 */
import { plateKey } from './plate';
import { validPermitDate } from './permit';
import { localDateString } from './time';
import type { FlagPermit, PlateFlag } from './types';

/** The day the vehicle was last seen with what its tag is for. */
export const tagSeenDay = (f: Pick<PlateFlag, 'confirmedDay' | 'createdAt'>): string => f.confirmedDay || localDateString(f.createdAt);

/** Last day a visitor tag prompts ("YYYY-MM-DD"). */
export function visitorTagEnds(f: Pick<PlateFlag, 'confirmedDay' | 'createdAt' | 'permit'>): string {
  if (f.permit?.expires) return f.permit.expires;
  const seen = tagSeenDay(f);
  const next = `${Number(seen.slice(0, 4)) + 1}${seen.slice(4)}`;
  return validPermitDate(next) ? next : `${next.slice(0, 8)}28`;
}

const samePlace = (a: PlateFlag['where'], b: PlateFlag['where']) =>
  a?.council === b?.council && a?.rpa === b?.rpa && (!!a?.rpa || a?.street === b?.street);

/**
 * The tag after a visitor permit was seen displayed. It keeps the permit entered before for the same
 * place while that is valid; `permit` replaces it. Null when the plate has a tag of another kind
 * still in use (one tag per plate): an emergency vehicle or a held permit is not forgotten for it.
 */
export function visitorTag(args: {
  plate: string; scanId: string; capturedAt: number; now: number;
  where: NonNullable<PlateFlag['where']>; existing?: PlateFlag; permit?: FlagPermit;
}): PlateFlag | null {
  const { existing } = args;
  const day = localDateString(args.capturedAt);
  const ended = !!existing?.permit?.expires && existing.permit.expires < day;
  if (existing && existing.kind !== 'visitor' && !ended) return null;
  const permit = args.permit ?? (existing?.kind === 'visitor' && !ended && samePlace(existing.where, args.where) && !existing.permit?.invalidDate ? existing.permit : undefined);
  return {
    key: plateKey(args.plate), plate: args.plate, kind: 'visitor', createdAt: args.now, sourceScanId: args.scanId, confirmedDay: day,
    where: args.where, ...(permit ? { permit } : {}),
  };
}

/** Why the visitor permit's details cannot be saved, or null. `today`: YYYY-MM-DD on the device. */
export function visitorPermitError(p: { number: string; expires: string }, today: string): string | null {
  if (!validPermitDate(p.expires)) return 'Enter the expiry date on the permit.';
  if (p.expires < today) return 'This permit has expired.';
  return p.number.trim().length > 40 ? 'The permit number is too long.' : null;
}
