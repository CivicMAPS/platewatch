/**
 * The officer's own infringements (owner 15/12/2026): every number this officer issued on this
 * handset, newest first, with what became of it. Voided numbers stay listed, linked to the number
 * that replaced them; cancelled numbers (never issued) are left out. Pure.
 */
import type { InfringementRecord, ScanRecord } from './types';

export type IssuedState = 'issued' | 'void_requested' | 'voided' | 'paid';

export interface IssuedEntry {
  number: string;
  scanId: string;
  plate: string;
  offenceCode: string;
  issuedAt: number;
  state: IssuedState;
  reissueOf?: string;
  replacedBy?: string;
  /** The statements still wait in the handset queue, or the server refused them. */
  sync: InfringementRecord['sync'];
}

const digits = (s: string | undefined) => (s ?? '').replace(/\D/g, '').replace(/^0+/, '');

export function issuedByOfficer(scans: readonly ScanRecord[], officer: string): IssuedEntry[] {
  const me = digits(officer);
  if (!me) return [];
  const out: IssuedEntry[] = [];
  for (const s of scans) {
    const all = [...(s.infringementHistory ?? []), ...(s.infringement ? [s.infringement] : [])];
    for (const i of all) {
      if (i.status === 'cancelled' || i.status === 'allocated' || digits(i.officerNumber) !== me) continue;
      const replacedBy = all.find((x) => x.reissueOf === i.number && x.status !== 'cancelled')?.number;
      out.push({
        number: i.number, scanId: s.id, plate: s.plate, offenceCode: i.offenceCode, issuedAt: i.issuedAt ?? i.timeFrom,
        state: i.paidAt ? 'paid' : i.status, sync: i.sync,
        ...(i.reissueOf ? { reissueOf: i.reissueOf } : {}), ...(replacedBy ? { replacedBy } : {}),
      });
    }
  }
  return out.sort((a, b) => b.issuedAt - a.issuedAt);
}

/** How many of the officer's infringements were issued since `since` (e.g. the start of today). */
export const issuedSince = (entries: readonly IssuedEntry[], since: number) => entries.filter((e) => e.issuedAt >= since && e.state !== 'voided').length;
