/** Tagged vehicles (WS3 4.3): how a tag reads on the console. Plain TS so Vitest can test it. */

export type TagWhere = { council?: string; rpa?: string; street?: string };
export type TagPermit = { number?: string; state?: string; expires?: string; validFrom?: string; types?: string[]; invalidDate?: boolean };
export type Tag = {
  key: string; plate: string; kind: string; where: TagWhere | null; permit: TagPermit | null; source: string | null;
  createdAt: number | null; confirmedDay: string | null; officerNumber: string | null; sourceScanId: string | null;
  /** The sighting it came from is on the server, under this plate. */
  hasSighting: boolean;
  removedAt: number | null; removedBy: string | null; removalReason: string | null; removalNote: string | null;
};
export type TagsResponse = { tags: Tag[]; reasons: Record<string, string> };
export type TagShow = 'active' | 'removed' | 'all';

export const TAG_KIND: Record<string, string> = { disability: 'Disability permit', px2: 'PX2 permit', emergency: 'Emergency services', permit: 'Resident permit', visitor: 'Visitor permit' };
/** Removals made on a handset (the console's own reasons come from the server). */
export const DEVICE_REASON: Record<string, string> = { not_confirmed: 'Not confirmed at a vehicle check', removed_on_device: 'Removed on the handset (development)' };

const permitDetails = (t: Tag) => {
  const p = t.permit;
  return [p?.state, p?.number, p?.validFrom ? `from ${p.validFrom}` : '', p?.expires ? `exp ${p.expires}` : ''];
};

/**
 * Where a tag applies and its permit, as the old console showed it: a resident permit's council and
 * RPA (else its street); a disability / PX2 permit's state, number and dates; how it was added.
 */
export function tagPlace(t: Tag): string {
  return [tagDetails(t), t.source === 'manual' ? (t.where ? 'added at the vehicle' : 'added on handset') : ''].filter(Boolean).join(' · ');
}

/** `tagPlace` without how it was added (the tag's panel says that on its own). */
export function tagDetails(t: Tag): string {
  if (t.where) {
    const where = [t.where.council, t.where.rpa ? `RPA ${t.where.rpa}` : '', t.where.rpa ? '' : t.where.street].filter(Boolean).join(' ');
    return [where, ...(t.source === 'manual' || t.kind === 'visitor' ? permitDetails(t) : [])].filter(Boolean).join(' · ');
  }
  return permitDetails(t).filter(Boolean).join(' · ');
}

/** The tag's kind in words. */
export const kindLabel = (kind: string) => TAG_KIND[kind] ?? kind;

/** The tag's kind, then where it applies. */
export function tagLine(t: Tag): string {
  const kind = kindLabel(t.kind);
  const place = tagPlace(t);
  return place ? `${kind} · ${place}` : kind;
}

/** Why and by whom a tag was removed (the time is shown on its own). */
export function removalLine(t: Tag, reasons: Record<string, string>): string {
  const reason = t.removalReason ? reasons[t.removalReason] ?? DEVICE_REASON[t.removalReason] ?? t.removalReason : '';
  return [[reason, t.removalNote].filter(Boolean).join(' — '), t.removedBy ?? ''].filter(Boolean).join(' · ');
}

const plateKeyOf = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Tags matching the search (plate, kind, place, officer) and the Show choice. */
export function filterTags(tags: Tag[], search: string, show: TagShow, reasons: Record<string, string> = {}): Tag[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const plate = plateKeyOf(search);
  return tags.filter((t) => {
    if (show === 'active' && t.removedAt) return false;
    if (show === 'removed' && !t.removedAt) return false;
    if (!words.length) return true;
    if (plate && plateKeyOf(t.plate).includes(plate)) return true;
    const text = `${tagLine(t)} ${t.officerNumber ?? ''} ${t.removedAt ? removalLine(t, reasons) : ''}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** Tags of one type, or every tag. */
export const ofKind = (tags: Tag[], kind: string | null): Tag[] => (kind ? tags.filter((t) => t.kind === kind) : tags);

/** How a tag with no sighting to open came about. */
export function withoutSighting(t: Tag): string {
  if (t.sourceScanId) return `${t.source === 'manual' ? 'Added by hand at the vehicle. ' : ''}The sighting it came from is no longer held under this plate, or has not been sent yet.`;
  if (t.source === 'manual') return t.where ? 'Added by hand at the vehicle, not from a sighting.' : 'Added by hand on the handset, not from a sighting.';
  return 'No sighting was recorded with this tag.';
}

/** Counts for the Show choice. */
export const tagCounts = (tags: Tag[]) => {
  const removed = tags.filter((t) => t.removedAt).length;
  return { active: tags.length - removed, removed, all: tags.length };
};

/** A console removal: a reason, and a note when the reason is Other. Null when it may be sent. */
export function removalProblem(reason: string, note: string): string | null {
  if (!reason) return 'Choose a removal reason.';
  if (reason === 'other' && !note.trim()) return 'A note is required for Other.';
  return null;
}
