/**
 * Review 95a76e4, R04: a disability or PX2 tag that comes with an impossible date (restore, backend
 * import, another device) is quarantined: kept for review, never applied. A tag with no date applies.
 */
import { expect, it } from 'vitest';
import { flagApplies } from '../src/lib/engine';
import { flagPermit, manualPermitFlag, permitDateInvalid } from '../src/lib/permitList';
import { BACKUP_SCHEMA, parseBackup } from '../src/lib/backup';
import { timed } from './fixtures';

const at = new Date(2026, 11, 16).getTime();
const base = manualPermitFlag({ kind: 'px2', plate: 'ABC123' }, at);

it('keeps a real date, marks an impossible one, and leaves an undated tag as it is', () => {
  expect(flagPermit({ expires: '2027-02-28' })).toEqual({ permit: { expires: '2027-02-28' } });
  // An impossible date in the date shape is kept as written (handsets before 1.6.7 compare the text) and marked.
  expect(flagPermit({ number: 'P1', expires: '2027-02-31' })).toEqual({ permit: { number: 'P1', expires: '2027-02-31', invalidDate: true } });
  expect(flagPermit({ expires: '2026-02-29' })).toEqual({ permit: { expires: '2026-02-29', invalidDate: true } });
  expect(flagPermit({ validFrom: '2026-13-01' })).toEqual({ permit: { validFrom: '2026-13-01', invalidDate: true } });
  expect(flagPermit({ expires: 'soon' })).toEqual({ permit: { invalidDate: true } });
  expect(flagPermit({ invalidDate: true })).toEqual({ permit: { invalidDate: true } });
  expect(flagPermit({ number: 'P1', expires: '' })).toEqual({ permit: { number: 'P1' } });
  expect(flagPermit({})).toEqual({});
});

it('does not apply a quarantined tag at a scan; an undated or validly dated one applies', () => {
  expect(flagApplies({ ...base, ...flagPermit({ expires: '2027-02-31' }) }, timed(), at)).toBe(false);
  expect(flagApplies({ ...base, ...flagPermit({ expires: '2027-02-28' }) }, timed(), at)).toBe(true);
  expect(flagApplies(base, timed(), at)).toBe(true);
  expect(permitDateInvalid({ ...base, ...flagPermit({ expires: '2027-02-31' }) })).toBe(true);
});

it('a restored backup keeps the tag, quarantined; an undated one stays undated', () => {
  const { flags } = parseBackup(JSON.stringify({ schema: BACKUP_SCHEMA, version: 1, lists: [], observations: [], scans: [], flags: [
    { plate: 'ABC123', kind: 'px2', source: 'manual', permit: { number: 'P1', expires: '2027-02-31' } },
    { plate: 'XYZ789', kind: 'disability', source: 'manual' },
  ] }));
  expect(flags?.map((f) => f.permit)).toEqual([{ number: 'P1', expires: '2027-02-31', invalidDate: true }, undefined]);
  expect(flagApplies(flags![0]!, timed(), at)).toBe(false);
  expect(flagApplies(flags![1]!, timed(), at)).toBe(true);
});

it('a field permit with an impossible start date is not held, though its expiry is real', async () => {
  const { fieldPermitList, isFieldPermit } = await import('../src/lib/fieldPermit');
  const tag = { key: 'FLD1', plate: 'FLD1', kind: 'permit' as const, createdAt: at, sourceScanId: '', confirmedDay: '', source: 'manual' as const, where: { council: 'com', rpa: '7' },
    ...flagPermit({ number: 'RPA-1', expires: '2027-03-31', validFrom: '2027-02-31' }) };
  expect(tag.permit).toEqual({ number: 'RPA-1', expires: '2027-03-31', validFrom: '2027-02-31', invalidDate: true });
  expect(isFieldPermit(tag)).toBe(false);
  expect(fieldPermitList([tag])).toEqual([]);
  expect(flagApplies(tag, timed(), at)).toBe(false);
});

it('a tag stored before the mark existed, with an impossible date, does not apply either', () => {
  const stored = { ...base, permit: { ...base.permit, expires: '2027-02-31' } };
  expect(flagApplies(stored, timed(), at)).toBe(false);
  expect(permitDateInvalid(stored)).toBe(true);
  expect(permitDateInvalid({ ...base, permit: { ...base.permit, validFrom: '2026-13-01' } })).toBe(true);
});
