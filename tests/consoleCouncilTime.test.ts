import { afterEach, describe, expect, it } from 'vitest';
import { fromZonedInput, setDisplayTimeZone, toZonedInput, zonedClock as clock, zonedStamp as stamp } from '../console-app/src/lib/councilTime';
import { scannedWarning } from '../console-app/src/features/lists/listLogic';

// Review F8: the console's times are the council's, whatever the browser's zone (tests run in UTC or elsewhere).
describe('console times in the council zone (review F8)', () => {
  afterEach(() => setDisplayTimeZone(null));
  const t = Date.parse('2026-12-22T13:30:05Z'); // 00:30:05 on 23/12 in Melbourne (AEDT, +11)

  it('stamp and clock show the council wall clock', () => {
    setDisplayTimeZone('Australia/Melbourne');
    expect(stamp(t)).toBe('23/12/2026 00:30:05');
    expect(clock(t)).toBe('00:30:05');
    expect(scannedWarning(1, t)).toContain('(last 00:30)');
    setDisplayTimeZone('Australia/Perth');
    expect(stamp(t)).toBe('22/12/2026 21:30:05');
  });

  it('datetime-local values are the council wall clock both ways, across a DST change', () => {
    setDisplayTimeZone('Australia/Melbourne');
    expect(toZonedInput(t)).toBe('2026-12-23T00:30');
    expect(fromZonedInput('2026-12-23T00:30')).toBe(Date.parse('2026-12-22T13:30:00Z'));
    // Winter (AEST, +10).
    expect(fromZonedInput('2026-07-01T09:00')).toBe(Date.parse('2026-06-30T23:00:00Z'));
    expect(fromZonedInput('nonsense')).toBeNaN();
  });
});
