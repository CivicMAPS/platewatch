import { describe, expect, it } from 'vitest';
import { softRecipients } from '../console-app/src/features/live/recipients';

const people = [{ name: 'Dispatcher Kim', role: 'dispatch' as const }, { name: 'Sgt Lee', role: 'team_supervisor' as const }];

describe('soft Code 1 recipients on the Live page (review F1)', () => {
  it('names the staff on duty who were notified, without a blanket "Dispatch"', () => {
    expect(softRecipients({ roles: [], fallback: false }, people)).toBe('Dispatcher Kim (Dispatch) · Sgt Lee (Team supervisor)');
    expect(softRecipients({ roles: [], fallback: true }, [{ name: 'Lead Rao', role: 'compliance_lead' }])).toBe('Lead Rao (Compliance lead) — no team supervisor on duty');
  });
  it('says when nobody was on duty and it went to every dispatcher', () => {
    expect(softRecipients({ roles: ['dispatch'], fallback: true, uncovered: true }, [{ name: 'Lead Rao', role: 'compliance_lead' }])).toBe('Every dispatcher · Lead Rao (Compliance lead) — no one was on duty');
  });
  it('reads alerts raised before the change as before', () => {
    expect(softRecipients({ roles: ['dispatch'], fallback: false }, [people[1]!])).toBe('Dispatch · Sgt Lee (Team supervisor)');
    expect(softRecipients({ roles: ['dispatch'], fallback: true }, [])).toBe('Dispatch — own supervisor not on shift');
  });
});
