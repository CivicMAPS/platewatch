/** Audit (managers), modelled on the CommandMAPS Audit Trail. Plain TS so Vitest can test it. */

export type AuditRow = { at: string; actor: string; role: string; action: string; entity: string; entity_id: string; data: Record<string, unknown> | null };
export type Tone = 'pending' | 'active' | 'alert' | 'emergency' | 'neutral';

/** The action's colour, as CommandMAPS colours CREATE / ASSIGN / REASSIGN / END: by what the action does. */
export function toneOf(action: string): Tone {
  const a = action.toLowerCase();
  // A request awaits a decision (amber), even a request to void.
  if (a.endsWith('_requested')) return 'alert';
  if (/(refused|failed|locked|revoke|void|disabled|deleted|removed|rejected|cancel|sign_off|refund)/.test(a)) return 'emergency';
  if (/(reset|code26|reassign|merged|edited)/.test(a)) return 'alert';
  if (/(approved|claimed|sign_on|code2(?!6)|enabled|given|recorded|closed|posted|unlock)/.test(a)) return 'active';
  if (/(created|issued|published|allocated|saved|request|lookup|checkout|package)/.test(a)) return 'pending';
  return 'neutral';
}

/** "duty sign on · radio": the action in words, with where it came from when the record says. */
export function actionLabel(r: Pick<AuditRow, 'action' | 'data'>): string {
  const words = r.action.replace(/[_.]+/g, ' ').replace(/\bcode(\d+)\b/g, 'code $1').trim();
  const source = typeof r.data?.source === 'string' ? r.data.source : null;
  return source ? `${words} · ${source}` : words;
}

/** "Demo Lead": the actor's name without the record id the server adds in brackets (the full text stays searchable). */
export function actorName(actor: string): string {
  return actor.replace(/\s*\([^()]*\)\s*$/, '').trim() || actor;
}

/** The record types present, with counts, for the type filter (most first, then by name). */
export function entityCounts(rows: AuditRow[]): [string, number][] {
  const m = new Map<string, number>();
  for (const r of rows) if (r.entity) m.set(r.entity, (m.get(r.entity) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Rows of one type (or all), matching a search over who, action and record. */
export function filterAudit(rows: AuditRow[], entity: string, search: string): AuditRow[] {
  const q = search.trim().toLowerCase();
  return rows.filter((r) => (!entity || r.entity === entity) && (!q || [r.actor, r.action, actionLabel(r), r.entity_id].some((v) => v.toLowerCase().includes(q))));
}

/** The action types in a trail, with counts, for its type filter (most first, then by name): [action, words, count]. */
export function actionCounts(rows: Pick<AuditRow, 'action'>[]): [string, string, number][] {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.action, (m.get(r.action) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([a, n]) => [a, actionLabel({ action: a, data: null }), n]);
}
