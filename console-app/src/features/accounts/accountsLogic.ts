/**
 * Accounts (D18, D33, D51): the compliance lead's directory, modelled on the CommandMAPS Directory
 * (civicmaps-preview commandmaps/src/features/directory). Plain TS so Vitest can test it.
 */

export type AccountRole = 'OFFICER' | 'SUPERVISOR' | 'DISPATCHER';
export type RoleKey = 'OFFICER' | 'DISPATCHER' | 'TEAM_SUPERVISOR' | 'COMPLIANCE_LEAD';
export type Grant = { id: string; contextId: string; endsAt: string | null };
export type Account = {
  id: string; email: string; badgeNumber: string | null; name: string; role: AccountRole; roleTier: 'TEAM_SUPERVISOR' | 'COMPLIANCE_LEAD' | null;
  team: string | null; mustChangePassword: boolean; active: boolean; pinSet: boolean; lastEmailSignInAt: string | null; grants: Grant[];
};
export type Ctx = { id: string; councilName: string; branchName: string };

export const ROLE_CHOICES: [RoleKey, string][] = [['OFFICER', 'Officer'], ['DISPATCHER', 'Dispatch'], ['TEAM_SUPERVISOR', 'Team supervisor'], ['COMPLIANCE_LEAD', 'Compliance lead']];
const LABEL = Object.fromEntries(ROLE_CHOICES) as Record<RoleKey, string>;
/** The short badge on a directory card, as CommandMAPS shows it. */
const BADGE: Record<RoleKey, string> = { COMPLIANCE_LEAD: 'CL', DISPATCHER: 'DSP', TEAM_SUPERVISOR: 'TS', OFFICER: 'OFC' };
/** CommandMAPS ROLE_RANK: management ≤ 4, supervisors ≤ 7, officers 8. */
const RANK: Record<RoleKey, number> = { COMPLIANCE_LEAD: 2, DISPATCHER: 4, TEAM_SUPERVISOR: 5, OFFICER: 8 };

export const roleKey = (a: Pick<Account, 'role' | 'roleTier'>): RoleKey => (a.role === 'SUPERVISOR' ? a.roleTier ?? 'TEAM_SUPERVISOR' : a.role);
export const roleLabel = (a: Pick<Account, 'role' | 'roleTier'>) => LABEL[roleKey(a)];
export const roleBadge = (a: Pick<Account, 'role' | 'roleTier'>) => BADGE[roleKey(a)];
export const contextName = (contexts: Ctx[], id: string) => { const c = contexts.find((x) => x.id === id); return c ? `${c.councilName} · ${c.branchName}` : id; };

/** The directory's groups (Management, Supervisors, Officers), filtered by a search over name, email, officer number and team. */
export function groupAccounts(list: Account[], search = ''): { label: string; items: Account[] }[] {
  const q = search.trim().toLowerCase();
  const hit = (a: Account) => !q || [a.name, a.email, a.badgeNumber ?? '', a.team ?? ''].some((v) => v.toLowerCase().includes(q));
  const order = (a: Account, b: Account) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name);
  const groups: { label: string; items: Account[] }[] = [
    { label: 'Management', items: [] }, { label: 'Supervisors', items: [] }, { label: 'Officers', items: [] },
  ];
  for (const a of list.filter(hit)) {
    const r = RANK[roleKey(a)];
    groups[r <= 4 ? 0 : r <= 7 ? 1 : 2]!.items.push(a);
  }
  return groups.filter((g) => g.items.length).map((g) => ({ ...g, items: g.items.sort(order) }));
}

/** The detail header, as CommandMAPS writes it: "OFFICER 4471 / Name", or the name alone without an officer number. */
export const headline = (a: Pick<Account, 'badgeNumber' | 'name'>) => (a.badgeNumber ? { number: a.badgeNumber, name: a.name } : { number: null, name: a.name });

export const passwordState = (a: Pick<Account, 'mustChangePassword'>) => (a.mustChangePassword ? 'Temporary: change at sign-in' : 'Set');
export const pinState = (a: Pick<Account, 'pinSet' | 'badgeNumber'>) => (a.pinSet ? 'Set' : a.badgeNumber ? 'Not set' : '—');

export type NewAccount = { name: string; email: string; badgeNumber: string; role: RoleKey; team: string; contextIds: string[] };

/** What is wrong with the form, or null. The server checks the same rules again. */
export function newAccountProblem(f: NewAccount): string | null {
  if (!f.name.trim()) return 'Enter a name.';
  if (!/^[^@\s]+@[^@\s]+$/.test(f.email.trim())) return 'Enter an email address.';
  const badge = f.badgeNumber.trim();
  if (f.role === 'OFFICER' && !badge) return 'An officer needs an officer number.';
  if (badge && !/^\d{1,12}$/.test(badge)) return 'An officer number is 1 to 12 digits.';
  if (!f.contextIds.length) return 'Choose at least one branch.';
  return null;
}

/** The body of POST /api/accounts: supervisors' tiers travel as roleTier. */
export function newAccountBody(f: NewAccount) {
  const tier = f.role === 'TEAM_SUPERVISOR' || f.role === 'COMPLIANCE_LEAD' ? f.role : undefined;
  return {
    email: f.email.trim().toLowerCase(), name: f.name.trim(), role: tier ? 'SUPERVISOR' : f.role, roleTier: tier,
    badgeNumber: f.badgeNumber.trim(), team: f.team.trim(), contextIds: f.contextIds,
  };
}

/** The grant calls that turn an account's open grants into the wanted branches. */
export function grantChanges(grants: Grant[], wanted: Iterable<string>): { add: string[]; revoke: Grant[] } {
  const want = new Set(wanted);
  const have = new Set(grants.map((g) => g.contextId));
  return { add: [...want].filter((id) => !have.has(id)), revoke: grants.filter((g) => !want.has(g.contextId)) };
}
