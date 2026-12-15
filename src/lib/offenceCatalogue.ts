/**
 * The Victorian offence catalogue and penalties for the printed notice (owner 15/12/2026). Pure.
 *
 * Data: src/data/vic-offences.json, made from the owner's PlateWatch_VIC_Offence_Wording_Matrix and
 * PlateWatch_Council_Penalty_Configuration_2026-27 (draft, not approved for issuance; the owner
 * decided to print it anyway). The 702E alias is left out: it is never printed as a code.
 *
 * Owner decisions (15/12/2026):
 * - The notice prints the official (Schedule 6) wording and the code without its leading zero.
 * - The provision is printed as the section; Road Rules provisions read "RR-205(1)".
 * - Penalty = penalty units x the penalty unit value for the issue date, rounded to the nearest
 *   dollar. Council units replace the statutory units: City of Melbourne's candidate 0.5 units, and
 *   City of Port Phillip 701/702 at the council maximum, 0.5 units.
 * - Due date = issue date + 28 days.
 * - The resolved penalty is kept with the signed record and never recalculated for a reprint.
 */
import data from '../data/vic-offences.json';

export interface CatalogueOffence {
  /** Without the leading zero: "701". */
  code: string;
  wording: string;
  legislation: string;
  provision: string;
  units: number | null;
  maxUnits: number | null;
}

interface Register { id: string; unitCents: number; from: string; to: string }
interface CouncilUnits { profile: string; units: Record<string, number> }

const OFFENCES = new Map((data.offences as CatalogueOffence[]).map((o) => [o.code, o]));
const REGISTERS = data.registers as Register[];
const COUNCILS = data.councils as Record<string, CouncilUnits>;

const ROAD_RULES = /^Road Safety Road Rules 2017\b/;

export const catalogueOffence = (code: string): CatalogueOffence | undefined => OFFENCES.get(code.trim().replace(/^0+(?=\d)/, ''));

/** The section as printed: "r 205(1)" of the Road Rules → "RR-205(1)"; other instruments as given. */
export function sectionRef(o: Pick<CatalogueOffence, 'legislation' | 'provision'>): string {
  const rule = /^r\s+(\S+)$/.exec(o.provision.trim());
  return ROAD_RULES.test(o.legislation) && rule ? `RR-${rule[1]}` : o.provision.trim();
}

/** The heading lines under "INFRINGEMENT NOTICE": the instrument the offence is under. */
export function legislationLines(legislation: string): string[] {
  const name = legislation.replace(/\s*\(Vic\)\s*$/, '').trim().toUpperCase();
  const rules = /^ROAD SAFETY (ROAD RULES \d{4})$/.exec(name);
  return rules ? ['ROAD SAFETY', rules[1]!] : [name];
}

/** The local calendar date of an ISO time with offset ("2026-12-15T11:31:00+11:00" → "2026-12-15"). */
const localDate = (iso: string): string => /^(\d{4}-\d{2}-\d{2})/.exec(iso)?.[1] ?? new Date(iso).toISOString().slice(0, 10);

export const DUE_DAYS = 28;

/** The due date, yyyy-mm-dd: the issue date (local) plus 28 days. */
export function dueDate(issuedAt: string): string {
  const [y, m, d] = localDate(issuedAt).split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + DUE_DAYS)).toISOString().slice(0, 10);
}

export interface Penalty {
  cents: number;
  units: number;
  /** The penalty unit register used, e.g. VIC-2026-27. */
  register: string;
}

/**
 * The penalty for an offence issued for `council` on the local date of `issuedAt`, or undefined when
 * the offence has no prescribed units or no register covers the date.
 */
export function penaltyFor(code: string, council: string, issuedAt: string): Penalty | undefined {
  const o = catalogueOffence(code);
  const units = COUNCILS[council]?.units[o?.code ?? ''] ?? o?.units;
  const day = localDate(issuedAt);
  const reg = REGISTERS.find((r) => r.from <= day && day < r.to);
  if (units == null || !reg) return undefined;
  // Exact cents first (0.5 x 20910 = 10455), then the nearest dollar.
  const exact = Math.round(units * reg.unitCents);
  return { cents: Math.round(exact / 100) * 100, units, register: reg.id };
}

/** "$105.00". */
export const dollars = (cents: number): string =>
  `$${String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+$)/g, ',')}.${String(cents % 100).padStart(2, '0')}`;
