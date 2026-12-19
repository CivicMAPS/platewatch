import type { Auth } from '../../lib/api';

/** Role checks, in plain TS so the nav and its tests can use them without React. */
export const isManager = (a: Auth | null) => a?.role === 'team_supervisor' || a?.role === 'compliance_lead';
export const isLead = (a: Auth | null) => !!a?.session && a.role === 'compliance_lead';
