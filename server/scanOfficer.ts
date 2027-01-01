/**
 * Review R06: a scan's officer and where it came from (scans.officer_source).
 *
 * - 'capture': recorded at the shutter by a 1.6.7 handset (meta.officerNumber) and, with a signed-in
 *   officer, that same officer.
 * - 'claimed': recorded at the shutter, but another officer is signed in to send it (a shared handset),
 *   or the authenticated sender holds no officer number: the capturing officer is kept apart as
 *   `claimed` (not verified, never the scan's officer); the sender is uploaded_by.
 * - 'upload': an older handset sends only the officer at send time: kept, marked as such.
 * - null: no officer (meta.officerNumber sent empty: captured before 1.6.7; or none at all). The
 *   sender is not taken for the capture officer (R06: the capturing officer or explicitly unknown);
 *   it is kept as uploaded_by.
 */
import { officerDigits } from '../src/lib/inNumber';
import { str } from './http';

export type OfficerSource = 'capture' | 'claimed' | 'upload';

/** One officer written two ways ('123', '00123'): compared as officer numbers where both are digits. */
export function sameOfficer(a: string, b: string): boolean {
  try { return officerDigits(a) === officerDigits(b); } catch { return a.trim() === b.trim(); }
}

/**
 * The officer the server knows is sending: the first known number. null: a sender is authenticated
 * (an OIDC device, a session) but holds no number ('unknown' or blank), so no capture officer can be
 * verified. undefined: no authenticated sender (development), so the capture officer is taken as sent.
 */
export function verifiedOfficer(...candidates: (string | undefined)[]): string | null | undefined {
  if (candidates.every((v) => v === undefined)) return undefined;
  for (const v of candidates) {
    const t = v?.trim();
    if (t && t.toLowerCase() !== 'unknown') return t;
  }
  return null;
}

export function scanOfficer(meta: { officerNumber?: unknown } | undefined, legacy: unknown, signedIn: string | null | undefined): { officer: string | null; source: OfficerSource | null; claimed?: string } {
  if (meta?.officerNumber !== undefined) {
    const value = str(meta.officerNumber, 12).trim();
    if (!value) return { officer: null, source: null };
    if (signedIn === undefined || (signedIn !== null && sameOfficer(signedIn, value))) return { officer: value, source: 'capture' };
    return { officer: null, source: 'claimed', claimed: value };
  }
  if (signedIn === null) {
    // An authenticated sender with no number: the handset's officer cannot be verified.
    const value = str(legacy, 12).trim();
    return value ? { officer: null, source: 'claimed', claimed: value } : { officer: null, source: null };
  }
  const sent = (signedIn ?? str(legacy, 12).trim()) || null;
  return { officer: sent, source: sent ? 'upload' : null };
}

/**
 * Who tagged a vehicle. A tag made at the capture is the photographer's, recorded at the shutter: another
 * officer may have been signed in when the handset sent it. A permit added later from the record is the
 * officer's who added it, and only when the server knows that officer (they sent the tag, or took the
 * photo); otherwise it is not known.
 */
export function taggingOfficer(t: {
  created_at: Date; tag_source: string | null; officer_number: string | null;
  scan_officer: string | null; scan_officer_source: string | null;
  field_permit: { addedAt?: unknown; officerNumber?: unknown; afterScan?: unknown } | null;
}): string | null {
  const sender = t.officer_number?.trim() || null;
  const photographer = t.scan_officer_source === 'capture' ? t.scan_officer : null;
  if (t.tag_source === 'manual' && t.field_permit?.afterScan === true) {
    // The scan keeps its last permit only: a tag from another moment has no record of who added it.
    const adder = t.field_permit.addedAt === t.created_at.getTime() ? str(t.field_permit.officerNumber, 12).trim() : '';
    return adder ? [sender, photographer].find((o) => o && sameOfficer(o, adder)) ?? null : null;
  }
  return photographer ?? sender ?? t.scan_officer;
}
