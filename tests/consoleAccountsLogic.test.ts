import { describe, expect, it } from 'vitest';
import {
  grantChanges, groupAccounts, headline, newAccountBody, newAccountProblem, pinState, roleBadge, roleLabel, type Account, type NewAccount,
} from '../console-app/src/features/accounts/accountsLogic';

const acct = (over: Partial<Account>): Account => ({
  id: 'a', email: 'x@example.gov.au', badgeNumber: null, name: 'X', role: 'OFFICER', roleTier: null, team: null,
  mustChangePassword: false, active: true, pinSet: false, lastEmailSignInAt: null, grants: [], ...over,
});

describe('console accounts directory', () => {
  it('groups as CommandMAPS does: management, supervisors, officers; active first, then by name', () => {
    const list = [
      acct({ id: '1', name: 'Zed Officer', badgeNumber: '4471' }),
      acct({ id: '2', name: 'Amy Officer', badgeNumber: '4472', active: false }),
      acct({ id: '3', name: 'Bea Officer', badgeNumber: '4473' }),
      acct({ id: '4', name: 'Lead', role: 'SUPERVISOR', roleTier: 'COMPLIANCE_LEAD' }),
      acct({ id: '5', name: 'Disp', role: 'DISPATCHER' }),
      acct({ id: '6', name: 'Sup', role: 'SUPERVISOR', roleTier: 'TEAM_SUPERVISOR' }),
    ];
    expect(groupAccounts(list).map((g) => [g.label, g.items.map((a) => a.id)])).toEqual([
      ['Management', ['5', '4']], ['Supervisors', ['6']], ['Officers', ['3', '1', '2']],
    ]);
  });

  it('searches name, email, officer number and team, and drops empty groups', () => {
    const list = [acct({ id: '1', name: 'Jane', badgeNumber: '4471', team: 'North' }), acct({ id: '2', name: 'Lead', role: 'SUPERVISOR', roleTier: 'COMPLIANCE_LEAD', email: 'lead@x.gov.au' })];
    expect(groupAccounts(list, '447').map((g) => g.label)).toEqual(['Officers']);
    expect(groupAccounts(list, 'north')[0]!.items[0]!.id).toBe('1');
    expect(groupAccounts(list, 'LEAD@').map((g) => g.label)).toEqual(['Management']);
    expect(groupAccounts(list, 'nobody')).toEqual([]);
  });

  it('labels roles and badges, and heads an officer by number', () => {
    expect(roleLabel(acct({ role: 'SUPERVISOR', roleTier: 'COMPLIANCE_LEAD' }))).toBe('Compliance lead');
    expect(roleBadge(acct({ role: 'DISPATCHER' }))).toBe('DSP');
    expect(roleBadge(acct({ role: 'SUPERVISOR', roleTier: 'TEAM_SUPERVISOR' }))).toBe('TS');
    expect(headline(acct({ badgeNumber: '4471', name: 'Jane' }))).toEqual({ number: '4471', name: 'Jane' });
    expect(headline(acct({ name: 'Disp' }))).toEqual({ number: null, name: 'Disp' });
    expect(pinState(acct({ badgeNumber: '4471' }))).toBe('Not set');
    expect(pinState(acct({ badgeNumber: '4471', pinSet: true }))).toBe('Set');
    expect(pinState(acct({}))).toBe('—');
  });

  it('checks a new account and sends supervisors as a tier', () => {
    const f: NewAccount = { name: ' Jane ', email: ' Jane@Example.gov.au ', badgeNumber: '', role: 'OFFICER', team: '', contextIds: ['c1'] };
    expect(newAccountProblem(f)).toBe('An officer needs an officer number.');
    expect(newAccountProblem({ ...f, badgeNumber: '44a' })).toBe('An officer number is 1 to 12 digits.');
    expect(newAccountProblem({ ...f, badgeNumber: '4471', contextIds: [] })).toBe('Choose at least one branch.');
    expect(newAccountProblem({ ...f, email: 'jane' })).toBe('Enter an email address.');
    expect(newAccountProblem({ ...f, badgeNumber: '4471' })).toBeNull();
    expect(newAccountProblem({ ...f, role: 'DISPATCHER' })).toBeNull();
    expect(newAccountBody({ ...f, badgeNumber: '4471' })).toEqual({ email: 'jane@example.gov.au', name: 'Jane', role: 'OFFICER', roleTier: undefined, badgeNumber: '4471', team: '', contextIds: ['c1'] });
    expect(newAccountBody({ ...f, role: 'COMPLIANCE_LEAD' })).toMatchObject({ role: 'SUPERVISOR', roleTier: 'COMPLIANCE_LEAD' });
    expect(newAccountBody({ ...f, role: 'TEAM_SUPERVISOR' })).toMatchObject({ role: 'SUPERVISOR', roleTier: 'TEAM_SUPERVISOR' });
  });

  it('turns wanted branches into grant and revoke calls', () => {
    const grants = [{ id: 'g1', contextId: 'c1', endsAt: null }, { id: 'g2', contextId: 'c2', endsAt: null }];
    expect(grantChanges(grants, ['c2', 'c3'])).toEqual({ add: ['c3'], revoke: [grants[0]] });
    expect(grantChanges(grants, ['c1', 'c2'])).toEqual({ add: [], revoke: [] });
  });
});
