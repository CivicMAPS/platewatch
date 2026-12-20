import { describe, expect, it } from 'vitest';
import { PAGE_LABEL, SECTIONS, sectionOf, sectionPages, type PageKey } from '../console-app/src/app/nav';
import type { Auth } from '../console-app/src/lib/api';

const as = (role: Auth['role'], session = false): Auth => ({ role, ...(session ? { session: 's' } : {}) }) as Auth;
const shown = (a: Auth) => SECTIONS.filter((s) => sectionPages(a, s).length).map((s) => s.key);

describe('console navigation (owner approved 19/12/2026)', () => {
  it('puts every page in exactly one section, Live on its own', () => {
    const all = SECTIONS.flatMap((s) => s.pages);
    expect(all.sort()).toEqual((Object.keys(PAGE_LABEL) as PageKey[]).sort());
    expect(new Set(all).size).toBe(all.length);
    expect(SECTIONS.map((s) => s.key)).toEqual(['live', 'enforcement', 'payments', 'lists', 'staff', 'audit']);
    expect(sectionOf('live')?.pages).toEqual(['live']);
    expect(sectionOf('analytics')?.key).toBe('enforcement');
    expect(sectionOf('reviews')?.key).toBe('payments');
    expect(sectionOf('reports')?.pages).toEqual(['lists', 'tags', 'reports']);
  });

  it('shows Audit to managers and Accounts to a lead with an account', () => {
    expect(shown(as('dispatch'))).toEqual(['live', 'enforcement', 'payments', 'lists', 'staff']);
    expect(shown(as('team_supervisor'))).toContain('audit');
    const staff = SECTIONS.find((s) => s.key === 'staff')!;
    expect(sectionPages(as('compliance_lead'), staff)).not.toContain('accounts');
    expect(sectionPages(as('compliance_lead', true), staff)).toContain('accounts');
  });
});
