import { describe, expect, it } from 'vitest';
import { actionCounts, actionLabel, actorName, entityCounts, filterAudit, toneOf, type AuditRow } from '../console-app/src/features/audit/auditLogic';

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
    expect(actionLabel(row({ action: 'duty_code26', data: { source: 'handset' } }))).toBe('duty code 26 · handset');
  });

  it('shows who by name, without the id in brackets', () => {
    expect(actorName('Demo Lead (6a4253ed-3c4d-49ad-b854-18dab0d850bc)')).toBe('Demo Lead');
    expect(actorName('Demo Supervisor A (S1)')).toBe('Demo Supervisor A');
    expect(actorName('system')).toBe('system');
  });

  it('counts record types and filters by type and search', () => {
    const rows = [row({ action: 'duty_sign_on', data: { source: 'radio' } }), row({ action: 'tag_removed', entity: 'plate_tag', entity_id: 'ABC123' }), row({ action: 'duty_sign_off', actor: 'Sup (S9)' })];
    expect(entityCounts(rows)).toEqual([['staff', 2], ['plate_tag', 1]]);
    expect(filterAudit(rows, 'staff', '').length).toBe(2);
    expect(filterAudit(rows, '', 'radio').map((r) => r.action)).toEqual(['duty_sign_on']);
    expect(filterAudit(rows, '', 'abc1').map((r) => r.action)).toEqual(['tag_removed']);
    expect(filterAudit(rows, 'staff', 'sup (s9)').map((r) => r.action)).toEqual(['duty_sign_off']);
  });
  it('lists a trail\'s action types with counts for its type filter, most first', () => {
    expect(actionCounts([{ action: 'duty_sign_on' }, { action: 'duty_code26' }, { action: 'duty_sign_on' }])).toEqual([
      ['duty_sign_on', 'duty sign on', 2], ['duty_code26', 'duty code 26', 1]]);
    expect(actionCounts([])).toEqual([]);
  });
});
