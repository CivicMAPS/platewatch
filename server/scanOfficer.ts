/**
 * Review R06: a scan's officer and where it came from (scans.officer_source).
 *
 * - 'capture': recorded at the shutter by a 1.6.7 handset (meta.officerNumber) and, with a signed-in
 *   officer, that same officer.
 * - 'claimed': recorded at the shutter, but another officer is signed in to send it (a shared handset):
 *   the capturing officer is kept apart as `claimed` (not verified, never the scan's officer); the
 *   signed-in sender is uploaded_by.
 * - 'upload': an older handset sends only the officer at send time: kept, marked as such.
 * - null: no officer (meta.officerNumber sent empty: captured before 1.6.7; or none at all).
 */
import { officerDigits } from '../src/lib/inNumber';
import { str } from './http';

export type OfficerSource = 'capture' | 'claimed' | 'upload';

/** One officer written two ways ('123', '00123'): compared as officer numbers where both are digits. */
export function sameOfficer(a: string, b: string): boolean {
  try { return officerDigits(a) === officerDigits(b); } catch { return a.trim() === b.trim(); }
}

/** The first officer the server knows is sending; 'unknown' (no number held) and blanks are none. */
export function verifiedOfficer(...candidates: (string | undefined)[]): string | undefined {
  for (const v of candidates) {
    const t = v?.trim();
    if (t && t.toLowerCase() !== 'unknown') return t;
  }
  return undefined;
}

export function scanOfficer(meta: { officerNumber?: unknown } | undefined, legacy: unknown, signedIn: string | undefined): { officer: string | null; source: OfficerSource | null; claimed?: string } {
  if (meta?.officerNumber !== undefined) {
    const value = str(meta.officerNumber, 12).trim();
    if (!value) return { officer: null, source: null };
    return signedIn === undefined || sameOfficer(signedIn, value) ? { officer: value, source: 'capture' } : { officer: null, source: 'claimed', claimed: value };
  }
  const sent = (signedIn ?? str(legacy, 12).trim()) || null;
  return { officer: sent, source: sent ? 'upload' : null };
}
