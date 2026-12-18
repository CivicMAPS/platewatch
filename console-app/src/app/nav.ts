import { Activity, ClipboardList, FileText, ShieldCheck, Users, type IconNode } from 'lucide';
import { isLead, isManager } from '../features/auth/auth-context';
import type { Auth } from '../lib/api';

/**
 * The console's pages: the current console's tabs (server/console/console.js TABS), each at its own
 * address. The keys stay the same so old `#tab` links map across. Grouped as the current console
 * groups them (Live on its own, one click, for officer safety); the owner organises the navigation
 * on the copied shell later (WORKPLAN step 5).
 */
export type PageKey = 'live' | 'infringements' | 'posting' | 'sightings' | 'analytics' | 'payments' | 'reviews' | 'online' | 'pay' | 'roster' | 'lists' | 'tags' | 'devices' | 'duty' | 'accounts' | 'audit';

export const PAGE_LABEL: Record<PageKey, string> = {
  live: 'Live', infringements: 'Infringements', posting: 'To post', sightings: 'Sightings', analytics: '701 / 702',
  payments: 'Paid sessions (test)', reviews: 'Review requests', online: 'Online payments', pay: 'Pay portal', roster: 'Roster',
  lists: 'Lists', tags: 'Tagged vehicles', devices: 'Devices', duty: 'Duty', accounts: 'Accounts', audit: 'Audit',
};

export type NavGroup = { key: string; label: string; icon: IconNode; pages: PageKey[] };
export const LIVE_ICON = Activity;
export const GROUPS: NavGroup[] = [
  { key: 'operational', label: 'Operational', icon: ClipboardList, pages: ['infringements', 'posting', 'reviews', 'online', 'pay', 'sightings', 'lists', 'tags', 'payments'] },
  { key: 'staff', label: 'Staff', icon: Users, pages: ['roster', 'duty', 'accounts', 'devices'] },
  { key: 'review', label: 'Audit / review', icon: ShieldCheck, pages: ['analytics', 'audit'] },
];
export const PAGE_ICON = FileText;

/** Audit is for managers; accounts for a compliance lead signed in with an account. */
export const allowed = (auth: Auth | null, k: PageKey) => (k !== 'audit' || isManager(auth)) && (k !== 'accounts' || isLead(auth));

export type Summary = { alerts_active?: number; void_requests?: number; devices_pending?: number; [k: string]: unknown };
/** Counts shown beside a page in the nav. */
export const pageCount = (s: Summary | undefined, k: PageKey): number =>
  Number((k === 'live' ? s?.alerts_active : k === 'infringements' ? s?.void_requests : k === 'devices' ? s?.devices_pending : 0) ?? 0) || 0;
