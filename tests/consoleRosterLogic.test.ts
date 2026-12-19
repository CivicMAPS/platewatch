import { describe, expect, it } from 'vitest';
import { filterStaff, formOf, patrolLabel, patrolProblem, staffProblem, type Staff } from '../console-app/src/features/roster/rosterLogic';

const staff = (o: Partial<Staff>): Staff => ({ id: 'S9', name: 'Demo Person', role: 'officer', officerNumber: '9001', team: 'A', branch: 'parking', active: true, onShift: false, patrolArea: null, ...o });

describe('new console roster logic (same checks as the server)', () => {
  it('labels a patrol area', () => {
    expect(patrolLabel(null)).toBe('Unassigned');
    expect(patrolLabel({ type: 'rpa', value: '9' })).toBe('RPA 9');
    expect(patrolLabel({ type: 'patrol_zone', value: 'North' })).toBe('Zone North');
  });

  it('checks a patrol area as the server does', () => {
    expect(patrolProblem('', '')).toBeNull();
    expect(patrolProblem('rpa', '12a')).toBeNull();
    expect(patrolProblem('rpa', '123')).not.toBeNull();
    expect(patrolProblem('patrol_zone', ' ')).not.toBeNull();
    expect(patrolProblem('patrol_zone', 'North')).toBeNull();
  });

  it('needs a staff number, a name and an officer number for officers', () => {
    const f = formOf(staff({ officerNumber: null }));
    expect(f.officerNumber).toBe('');
    expect(staffProblem(f)).toMatch(/officer number/);
    expect(staffProblem({ ...f, role: 'dispatch' })).toBeNull();
    expect(staffProblem({ ...f, id: ' ' })).toMatch(/staff number/);
    expect(staffProblem({ ...f, name: '' })).toMatch(/name/);
  });

  it('filters by words and by shift', () => {
    const all = [staff({ id: 'S1', name: 'Alex Smoke', onShift: true }), staff({ id: 'S2', name: 'Sam Test', role: 'team_supervisor', team: 'B', officerNumber: null, patrolArea: null }), staff({ id: 'S3', name: 'Jo Zone', patrolArea: { type: 'rpa', value: '9' } })];
    expect(filterStaff(all, '', 'on').map((s) => s.id)).toEqual(['S1']);
    expect(filterStaff(all, '', 'off').map((s) => s.id)).toEqual(['S2', 'S3']);
    expect(filterStaff(all, 'team b', '').map((s) => s.id)).toEqual(['S2']);
    expect(filterStaff(all, 'supervisor', '').map((s) => s.id)).toEqual(['S2']);
    expect(filterStaff(all, 'rpa 9', '').map((s) => s.id)).toEqual(['S3']);
  });
});
