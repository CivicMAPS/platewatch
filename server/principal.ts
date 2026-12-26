/**
 * Who is making a request (WS4 S1b, D34). One shape for both ways PlateWatch runs:
 * - standalone: the front router resolves a PlateWatch session and attaches it to the request;
 * - hosted: the CivicMAPS host passes its principal (apps/platewatch/server/host.ts `Principal`).
 * With no principal the request is on a legacy path (D25, D31): device token plus
 * X-Officer-Number, or console token plus roster pick.
 */
import type { IncomingMessage } from 'node:http';
import type { StaffRole } from './http';

export type AccountRole = 'OFFICER' | 'SUPERVISOR' | 'DISPATCHER';
export type RoleTier = 'TEAM_SUPERVISOR' | 'COMPLIANCE_LEAD';

export interface Principal {
  /** Account ID (standalone) or CivicMAPS user ID (hosted). */
  userId: string;
  contextId: string;
  name: string;
  /** Badge number; '' for staff without one. */
  officerNumber: string;
  role: AccountRole;
  roleTier?: RoleTier | string;
  team?: string | null;
  /** Standalone: the session, so duty sign-off can end it (D32). */
  session?: { tokenHash: string; deviceKeyId: string | null };
  /** Hosted: the context's staff with their duty (D34: duty comes from the host). */
  staff?: { id: string; name: string; role: string; team: string | null; officer_number: string | null; on_duty: boolean }[];
}

/** WS4-S1-plan.md §3: an account's role and tier onto the per-context staff role. */
export function staffRoleOf(role: AccountRole | string, tier?: string | null): StaffRole {
  if (role === 'SUPERVISOR') return tier === 'COMPLIANCE_LEAD' ? 'compliance_lead' : 'team_supervisor';
  if (role === 'DISPATCHER') return 'dispatch';
  return 'officer';
}

const KEY = Symbol.for('platewatch.principal');
type WithPrincipal = IncomingMessage & { [KEY]?: Principal };

export function attachPrincipal(req: IncomingMessage, p: Principal): void {
  (req as WithPrincipal)[KEY] = p;
}

export function principalOf(req: IncomingMessage): Principal | undefined {
  return (req as WithPrincipal)[KEY];
}

const OWN_ONLY = Symbol.for('platewatch.ownAlertsOnly');

/** Nobody is signed in and this council's handsets must be: the handset reads only what it raised. */
export function limitToOwnAlerts(req: IncomingMessage): void {
  (req as IncomingMessage & { [OWN_ONLY]?: true })[OWN_ONLY] = true;
}

export const ownAlertsOnly = (req: IncomingMessage): boolean => !!(req as IncomingMessage & { [OWN_ONLY]?: true })[OWN_ONLY];
