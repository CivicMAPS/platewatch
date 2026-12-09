/**
 * Owner 09/12/2026 (replaces 07/12): a Home kerb reads side (one-side kerbs only), segment name in
 * capitals, then the between streets in lower case.
 */
import { describe, expect, it } from 'vitest';
import { kerbTitle } from '../src/ui/views/home';
import type { StreetSide } from '../src/lib/types';

const ashley = (side: StreetSide) => ({ street: 'Ashley Street', fromStreet: 'Clarendon Street', toStreet: 'Halstead Street', side });

describe('Home kerb title', () => {
  it('Ashley St, one side and both sides, exactly as the owner specified', () => {
    expect(kerbTitle(ashley('north'))).toEqual({ side: 'N', title: 'ASHLEY ST', between: 'clarendon st & halstead st' });
    expect(kerbTitle(ashley('both'))).toEqual({ side: '', title: 'ASHLEY ST', between: 'clarendon st & halstead st' });
  });

  it('each one-side kerb has its side code; both sides has none', () => {
    expect((['north', 'south', 'east', 'west', 'odd', 'even', 'centre', 'both'] as StreetSide[]).map((s) => kerbTitle(ashley(s)).side))
      .toEqual(['N', 'S', 'E', 'W', 'ODD', 'EVEN', 'C', '']);
  });

  it('already abbreviated names stay short; stored from/to order is kept; endpoints such as Dead End', () => {
    expect(kerbTitle({ street: 'Rosamond St', fromStreet: 'Woodstock St', toStreet: 'Chapel St', side: 'west' }))
      .toEqual({ side: 'W', title: 'ROSAMOND ST', between: 'woodstock st & chapel st' });
    expect(kerbTitle({ street: 'Woodstock Street', fromStreet: 'Rosamond Street', toStreet: 'Dead End', side: 'east' }))
      .toEqual({ side: 'E', title: 'WOODSTOCK ST', between: 'rosamond st & dead end' });
    expect(kerbTitle({ street: 'Beaconsfield Parade', fromStreet: 'Little Lane', toStreet: 'Kerferd Road', side: 'south' }))
      .toEqual({ side: 'S', title: 'BEACONSFIELD PDE', between: 'little ln & kerferd rd' });
  });
});
