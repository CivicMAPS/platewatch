import { describe, expect, it } from 'vitest';
import { compactVehicle, describeVehicle, handoffVehicleFrom, plateReentry, vehicleComplete, vehicleOf } from '../src/lib/vehicle';

describe('vehicle details (infringement structure)', () => {
  it('requires registration type, make, type and colour before the plate is entered again', () => {
    expect(vehicleComplete({ registrationType: 'Standard', make: 'Holden', bodyType: 'Hatchback', colour: 'White' })).toBe(true);
    expect(vehicleComplete({ registrationType: '', make: 'Holden', bodyType: 'Hatchback', colour: 'White' })).toBe(false);
  });

  it('checks the second licence plate entry exactly against the first (no look-alike tolerance)', () => {
    expect(plateReentry('QXS987', '')).toBe('pending');
    expect(plateReentry('QXS987', 'qxs 987')).toBe('match');
    expect(plateReentry('QXS987', 'QX5987')).toBe('mismatch');
  });

  it('describes and stores the details', () => {
    expect(describeVehicle({ registrationType: 'private', make: 'Holden', bodyType: 'hatchback', colour: 'White' })).toBe('White Holden Hatchback · Private');
    expect(describeVehicle({ registrationType: 'commercial', make: 'Isuzu', bodyType: 'light_truck', colour: 'White', registrationState: 'NSW' })).toBe('White Isuzu Light truck · Commercial · NSW');
    expect(compactVehicle({ make: ' Holden ', colour: '' })).toEqual({ make: 'Holden' });
    expect(vehicleOf({ make: 'Holden' })).toEqual({ registrationType: '', make: 'Holden', bodyType: '', colour: '', registrationState: 'VIC' });
  });
});

describe('the infringement form starts filled in (owner 09/12/2026)', () => {
  it('no list entry: make, colour and state from the scan, registration type Private; all named for checking', () => {
    const r = handoffVehicleFrom(undefined, { make: 'honda', colour: 'white', registrationState: 'VIC' });
    expect(r.vehicle).toMatchObject({ make: 'Honda', colour: 'White', registrationState: 'VIC', registrationType: 'private', bodyType: '' });
    expect(r.fromScan).toEqual(['make', 'colour', 'registrationState', 'registrationType']);
  });
  it('an exact entry wins over the scan and is not flagged', () => {
    const entry = { registrationType: 'commercial', make: 'Toyota', bodyType: 'ute', colour: 'Silver', registrationState: 'NSW' };
    const r = handoffVehicleFrom(entry, { make: 'Honda', colour: 'White', registrationState: 'VIC' });
    expect(r.vehicle).toMatchObject(entry);
    expect(r.fromScan).toEqual([]);
  });
  it('nothing read: blanks stay blank except the Private default', () => {
    const r = handoffVehicleFrom(undefined, {});
    expect(r.vehicle).toMatchObject({ make: '', colour: '', registrationType: 'private', registrationState: 'VIC' });
    expect(r.fromScan).toEqual(['registrationType']);
  });
});
