import { ROLE_LABEL, type Role } from '../../lib/api';

type SoftRecipients = { roles?: string[]; fallback?: boolean; uncovered?: boolean } | null | undefined;

/**
 * Who a soft Code 1 was sent to, as notified when it was raised. Review F1 (owner 22/12/2026): only
 * staff on duty are notified, by name. Alerts raised before that went to "Dispatch" as a role; an
 * alert raised with nobody on duty went to every dispatcher and the compliance lead, and says so.
 */
export function softRecipients(rec: SoftRecipients, people: { name: string; role: Role }[]): string {
  const names = people.map((r) => `${r.name} (${ROLE_LABEL[r.role]})`);
  const roleWide = rec?.roles?.includes('dispatch') ? [rec.uncovered ? 'Every dispatcher' : 'Dispatch'] : [];
  const line = [...roleWide, ...names].join(' · ') || '—';
  if (rec?.uncovered) return `${line} — no one was on duty`;
  if (rec?.fallback) return `${line} — ${roleWide.length ? 'own supervisor not on shift' : 'no team supervisor on duty'}`;
  return line;
}
