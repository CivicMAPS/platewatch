import { describe, expect, it } from 'vitest';
import { actionLabel, entityCounts, filterAudit, toneOf, type AuditRow } from '../console-app/src/features/audit/auditLogic';

const row = (over: Partial<AuditRow>): AuditRow => ({ at: '2026-12-19T06:00:00.000Z', actor: 'Demo Lead (S1)', role: 'compliance_lead', action: 'x', entity: 'staff', entity_id: 'S2', data: null, ...over });

describe('console audit trail', () => {
  it('colours actions by what they do', () => {
    expect(toneOf('duty_sign_on')).toBe('active');
    expect(toneOf('duty_sign_off')).toBe('emergency');
    expect(toneOf('duty_code26')).toBe('alert');
    expect(toneOf('duty_code2')).toBe('active');
    expect(toneOf('login.device_refused')).toBe('emergency');
    expect(toneOf('pin.reset')).toBe('alert');
    expect(toneOf('device.claimed')).toBe('active');
    expect(toneOf('account.created')).toBe('pending');
    expect(toneOf('void_requested')).toBe('alert');
    expect(toneOf('something_else')).toBe('neutral');
  });

  it('writes the action in words, with its source', () => {
    expect(actionLabel(row({ action: 'duty_sign_on', data: { source: 'radio' } }))).toBe('duty sign on · radio');
    expect(actionLabel(row({ action: 'login.device_refused' }))).toBe('login device refused');
  });

  it('counts record types and filters by type and search', () => {
    const rows = [row({ action: 'duty_sign_on', data: { source: 'radio' } }), row({ action: 'tag_removed', entity: 'plate_tag', entity_id: 'ABC123' }), row({ action: 'duty_sign_off', actor: 'Sup (S9)' })];
    expect(entityCounts(rows)).toEqual([['staff', 2], ['plate_tag', 1]]);
    expect(filterAudit(rows, 'staff', '').length).toBe(2);
    expect(filterAudit(rows, '', 'radio').map((r) => r.action)).toEqual(['duty_sign_on']);
    expect(filterAudit(rows, '', 'abc1').map((r) => r.action)).toEqual(['tag_removed']);
    expect(filterAudit(rows, 'staff', 'sup (s9)').map((r) => r.action)).toEqual(['duty_sign_off']);
  });
});
