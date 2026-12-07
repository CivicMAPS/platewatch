/**
 * Owner, 2026-12-07: Home kerb rows lead with the compass letter of their kerb side, as three lines.
 */
import { describe, expect, it } from 'vitest';
import { kerbTitle } from '../src/ui/views/home';
import type { StreetSide } from '../src/lib/types';

const rosamond = (side: StreetSide) => ({ street: 'Rosamond Street', fromStreet: 'Chapel Street', toStreet: 'Woodstock Street', side });

describe('Home kerb title', () => {
  it('Rosamond St west and east sides read exactly as the owner specified', () => {
    expect(kerbTitle(rosamond('west'))).toEqual({ title: 'W Rosamond St', between: 'From Chapel St → Woodstock St', side: 'west side' });
    expect(kerbTitle(rosamond('east'))).toEqual({ title: 'E Rosamond St', between: 'From Chapel St → Woodstock St', side: 'east side' });
  });

  it('north and south lead with N and S', () => {
    expect(kerbTitle(rosamond('north'))).toMatchObject({ title: 'N Rosamond St', side: 'north side' });
    expect(kerbTitle(rosamond('south'))).toMatchObject({ title: 'S Rosamond St', side: 'south side' });
  });

  it('both sides, centre, odd and even: no prefix, full side label on line three', () => {
    expect(kerbTitle(rosamond('both'))).toMatchObject({ title: 'Rosamond St', side: 'both sides' });
    expect(kerbTitle(rosamond('centre'))).toMatchObject({ title: 'Rosamond St', side: 'centre' });
    expect(kerbTitle(rosamond('odd'))).toMatchObject({ title: 'Rosamond St', side: 'odd-numbered side' });
    expect(kerbTitle(rosamond('even'))).toMatchObject({ title: 'Rosamond St', side: 'even-numbered side' });
  });

  it('already abbreviated names stay as they are; stored from/to order is kept; endpoints such as Dead End', () => {
    expect(kerbTitle({ street: 'Rosamond St', fromStreet: 'Woodstock St', toStreet: 'Chapel St', side: 'west' }))
      .toEqual({ title: 'W Rosamond St', between: 'From Woodstock St → Chapel St', side: 'west side' });
    expect(kerbTitle({ street: 'Woodstock Street', fromStreet: 'Rosamond Street', toStreet: 'Dead End', side: 'east' }))
      .toEqual({ title: 'E Woodstock St', between: 'From Rosamond St → Dead End', side: 'east side' });
    expect(kerbTitle({ street: 'Little Bourke Street', fromStreet: 'Swanston Street', toStreet: 'Elizabeth Street', side: 'south' }))
      .toMatchObject({ title: 'S Little Bourke St', between: 'From Swanston St → Elizabeth St' });
  });
});
