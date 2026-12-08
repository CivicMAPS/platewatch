/** Field test 2026-12-08 item 3 (owner): make and colour on re-sightings and infringements. */
import { describe, expect, it } from 'vitest';
import makesData from '../src/data/vehicle-makes.json';
import { canonicalOption, COLOURS, complete, VEHICLE_MAKES } from '../src/lib/vehicle';
import { inheritVehicle, sightingVehicle } from '../src/lib/vehicleRead';

describe('8 Dec 3: re-sightings inherit make and colour', () => {
  it('rescanning 1WU6DL (first sighting Black Ford) shows Black / Ford whatever the new pixel read', () => {
    const first = { vehicleRead: { make: 'Ford', colour: 'Black', registrationState: 'VIC', stateSource: 'inferred' as const } };
    const read = inheritVehicle(first.vehicleRead, { colour: 'Silver', registrationState: 'VIC', stateSource: 'ocr' });
    expect(read).toEqual({ make: 'Ford', colour: 'Black', registrationState: 'VIC', stateSource: 'ocr' });
    expect(sightingVehicle({ vehicleRead: read, vehicleSource: 'inherited' }, first)).toMatchObject({ make: 'Ford', colour: 'Black' });
  });

  it('the automatic read only pre-fills a first sighting; a blank first sighting stays blank for the officer', () => {
    expect(inheritVehicle({}, { make: 'Toyota', colour: 'Grey' })).toBeUndefined();
    expect(sightingVehicle({ vehicleRead: { make: 'Toyota', colour: 'Grey' } })).toMatchObject({ make: 'Toyota', colour: 'Grey' });
    // A re-sighting saved before 1.3.0 (its own automatic read) shows the first sighting's values.
    expect(sightingVehicle({ vehicleRead: { colour: 'Silver' } }, { vehicleRead: { make: 'Ford', colour: 'Black' } })).toMatchObject({ make: 'Ford', colour: 'Black' });
    // The officer's values win.
    expect(sightingVehicle({ vehicleRead: { make: 'Kia', colour: 'Red' }, vehicleSource: 'officer' }, { vehicleRead: { make: 'Ford', colour: 'Black' } })).toMatchObject({ make: 'Kia', colour: 'Red' });
  });
});

describe('8 Dec 3: type-to-complete pickers', () => {
  it('typing "To" offers Toyota first; makes are best-selling first, from data', () => {
    expect(complete(VEHICLE_MAKES, 'To')[0]).toBe('Toyota');
    expect(complete(VEHICLE_MAKES, 'm').slice(0, 3)).toEqual(['Mazda', 'Mitsubishi', 'MG']);
    expect(VEHICLE_MAKES.slice(0, 5)).toEqual(['Toyota', 'Ford', 'Mazda', 'Kia', 'Hyundai']);
    expect(VEHICLE_MAKES.slice(0, makesData.makes.length)).toEqual(makesData.makes);
    expect(new Set(VEHICLE_MAKES).size).toBe(VEHICLE_MAKES.length);
    expect(VEHICLE_MAKES).toContain('Holden');
  });

  it('colours use the app colour names; typed text is spelled as on the list', () => {
    expect(complete(COLOURS, 'si')).toEqual(['Silver']);
    expect(complete(COLOURS, 'ey')).toEqual(['Grey']);
    expect(canonicalOption(COLOURS, 'black ')).toBe('Black');
    expect(canonicalOption(VEHICLE_MAKES, 'mercedes-benz')).toBe('Mercedes-Benz');
    expect(canonicalOption(COLOURS, 'Charcoal')).toBe('Charcoal');
    expect(complete(VEHICLE_MAKES, '', 3)).toEqual(['Toyota', 'Ford', 'Mazda']);
  });
});
