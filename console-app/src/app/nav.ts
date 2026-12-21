import { Activity, CreditCard, FileText, List, ShieldCheck, Users, type IconNode } from 'lucide';
import { isLead, isManager } from '../features/auth/roles';
import type { Auth } from '../lib/api';

/**
 * The console's pages: the old console's tabs (server/console/console.js TABS, removed at the switchover), each at its own
 * address. The keys stay the same so old `#tab` links map across.
 *
 * Navigation approved by the owner, 19/12/2026 (docs/plans/console-2027/ws1/designs): the
 * CommandMAPS top bar of flat sections, with the section's pages as tabs below it. Live stays one
 * click on its own, for officer safety. "Payments" is a working name: the owner expects the section
 * to be renamed for the notice's life cycle after issue (reviews, court, payment), with Payments
 * one page inside it.
 */
export type PageKey = 'live' | 'infringements' | 'posting' | 'sightings' | 'analytics' | 'payments' | 'reviews' | 'online' | 'pay' | 'roster' | 'lists' | 'tags' | 'reports' | 'devices' | 'duty' | 'accounts' | 'audit';

export const PAGE_LABEL: Record<PageKey, string> = {
  live: 'Live', infringements: 'Infringements', posting: 'To post', sightings: 'Sightings', analytics: '701 / 702',
  payments: 'Paid sessions (test)', reviews: 'Review requests', online: 'Online payments', pay: 'Pay portal', roster: 'Roster',
  lists: 'Kerb lists', tags: 'Tagged vehicles', reports: 'Reports', devices: 'Devices', duty: 'Duty', accounts: 'Accounts', audit: 'Audit trail',
};

export type Section = { key: string; label: string; icon: IconNode; pages: PageKey[] };
export const SECTIONS: Section[] = [
  { key: 'live', label: 'Live', icon: Activity, pages: ['live'] },
  { key: 'enforcement', label: 'Enforcement', icon: FileText, pages: ['infringements', 'posting', 'sightings', 'analytics'] },
  { key: 'payments', label: 'Payments', icon: CreditCard, pages: ['reviews', 'online', 'pay', 'payments'] },
  { key: 'lists', label: 'Lists', icon: List, pages: ['lists', 'tags', 'reports'] },
  { key: 'staff', label: 'Staff', icon: Users, pages: ['roster', 'duty', 'devices', 'accounts'] },
  { key: 'audit', label: 'Audit', icon: ShieldCheck, pages: ['audit'] },
];

/** The section a page sits in. */
export const sectionOf = (k: PageKey): Section | undefined => SECTIONS.find((s) => s.pages.includes(k));

/** A section's pages this person may open; a section with none is not shown. */
export const sectionPages = (auth: Auth | null, s: Section): PageKey[] => s.pages.filter((k) => allowed(auth, k));

/** Audit is for managers; accounts for a compliance lead signed in with an account. */
export const allowed = (auth: Auth | null, k: PageKey) => (k !== 'audit' || isManager(auth)) && (k !== 'accounts' || isLead(auth));

export type Summary = { alerts_active?: number; void_requests?: number; devices_pending?: number; reports_open?: number; [k: string]: unknown };
/** Counts shown beside a page in the nav. */
export const pageCount = (s: Summary | undefined, k: PageKey): number =>
  Number((k === 'live' ? s?.alerts_active : k === 'infringements' ? s?.void_requests : k === 'devices' ? s?.devices_pending : k === 'reports' ? s?.reports_open : 0) ?? 0) || 0;
