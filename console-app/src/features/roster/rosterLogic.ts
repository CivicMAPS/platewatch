/** Roster: staff, shifts and patrol areas. Plain TS so Vitest can test it. */

export type Role = 'officer' | 'dispatch' | 'team_supervisor' | 'compliance_lead';
export type PatrolArea = { type: 'patrol_zone' | 'rpa'; value: string };
export type Staff = {
  id: string; name: string; role: Role; officerNumber: string | null; team: string | null; branch: string;
  active: boolean; onShift: boolean; patrolArea: PatrolArea | null;
};
export type RosterResponse = { day: string; staff: Staff[] };
export type StaffForm = { id: string; name: string; role: Role; officerNumber: string; team: string; branch: string };

export const ROLES: [Role, string][] = [['officer', 'Officer'], ['dispatch', 'Dispatch'], ['team_supervisor', 'Team supervisor'], ['compliance_lead', 'Compliance lead']];

export const patrolLabel = (a: PatrolArea | null) => (a ? `${a.type === 'rpa' ? 'RPA' : 'Zone'} ${a.value}` : 'Unassigned');

/** As the server checks it: an RPA is a number of one or two digits with an optional letter (9, 09, 12A). */
export function patrolProblem(type: string, value: string): string | null {
  if (!type) return null;
  const v = value.trim();
  if ((type !== 'patrol_zone' && type !== 'rpa') || !v || v.length > 64 || (type === 'rpa' && !/^\d{1,2}[a-z]?$/i.test(v))) return 'Enter a patrol zone or residential parking area.';
  return null;
}

/** As the server checks it: a staff number, a name, and an officer number for officers. */
export function staffProblem(f: StaffForm): string | null {
  if (!f.id.trim()) return 'Enter a staff number.';
  if (!f.name.trim()) return 'Enter a name.';
  if (f.role === 'officer' && !f.officerNumber.trim()) return 'An officer needs an officer number.';
  return null;
}

/** The form filled from a roster row, to update it (the same staff number updates the record). */
export const formOf = (s: Staff): StaffForm => ({ id: s.id, name: s.name, role: s.role, officerNumber: s.officerNumber ?? '', team: s.team ?? '', branch: s.branch });

/** Staff matching the search (staff number, name, officer number, team, role, patrol area) and the shift choice. */
export function filterStaff(staff: Staff[], search: string, shift: '' | 'on' | 'off'): Staff[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const label = new Map(ROLES);
  return staff.filter((s) => {
    if (shift === 'on' && !s.onShift) return false;
    if (shift === 'off' && s.onShift) return false;
    const text = `${s.id} ${s.name} ${s.officerNumber ?? ''} team ${s.team ?? ''} ${label.get(s.role) ?? s.role} ${s.branch} ${patrolLabel(s.patrolArea)}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
