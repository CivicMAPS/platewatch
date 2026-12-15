/**
 * Travel cost for the patrol route planner (owner, 15/12/2026): two modes, walking and vehicle.
 *
 * Walking follows the street's gradient with Tobler's hiking function: walking speed falls on a
 * climb, rises a little on a gentle descent (about 3 % down is the fastest) and falls again on a
 * steep descent. It is scaled so flat ground is the officer's base walking pace, so only the hills
 * change the times. Vehicle times use the road's speed class and ignore gradient; each vehicle
 * stop adds time to park and walk to the kerb.
 */

export type TravelMode = 'walking' | 'vehicle';

/** Base walking pace on flat ground, km/h (a patrol pace, slower than a commute). */
export const WALK_KMH = 4.8;
/** Grades steeper than this (rise over run) are treated as this: steps and data spikes. */
export const MAX_GRADE = 0.3;
/** Time spent at each stop before moving on, seconds: checking the kerb on foot, or parking and walking to it. */
export const STOP_SECONDS: Readonly<Record<TravelMode, number>> = { walking: 30, vehicle: 120 };
/** Vehicle speed when the road has no class, km/h (urban patrol driving, with lights and turns). */
export const DRIVE_KMH = 25;
/** Straight lines between stops understate street distance; used only when no street data is loaded. */
export const DETOUR_FACTOR = 1.3;

const tobler = (grade: number) => 6 * Math.exp(-3.5 * Math.abs(grade + 0.05));
const TOBLER_FLAT = tobler(0);

/** Walking speed in km/h on a grade (rise / run, positive uphill). */
export function walkingKmh(grade: number, baseKmh = WALK_KMH): number {
  const g = Number.isFinite(grade) ? Math.max(-MAX_GRADE, Math.min(MAX_GRADE, grade)) : 0;
  return baseKmh * tobler(g) / TOBLER_FLAT;
}

/** Seconds to walk `metres` (horizontal) while rising `rise` metres (negative = descending). */
export function walkSeconds(metres: number, rise: number, baseKmh = WALK_KMH): number {
  if (!(metres > 0)) return 0;
  return metres / (walkingKmh(rise / metres, baseKmh) / 3.6);
}

/** Seconds to drive `metres` at `kmh` (the road's class speed). */
export function driveSeconds(metres: number, kmh = DRIVE_KMH): number {
  if (!(metres > 0)) return 0;
  return metres / ((kmh > 0 ? kmh : DRIVE_KMH) / 3.6);
}

/** Seconds for a straight-line distance when no street data is loaded (approximate). */
export function straightLineSeconds(metres: number, mode: TravelMode): number {
  const street = metres * DETOUR_FACTOR;
  return mode === 'walking' ? walkSeconds(street, 0) : driveSeconds(street);
}

/**
 * Patrol driving speed by OpenStreetMap road class, km/h. These are planning speeds for a patrol
 * vehicle in council streets, not legal limits.
 */
export const ROAD_KMH: Readonly<Record<string, number>> = {
  motorway: 60, trunk: 40, primary: 35, secondary: 30, tertiary: 28,
  unclassified: 25, residential: 22, living_street: 10, service: 12,
  motorway_link: 40, trunk_link: 30, primary_link: 25, secondary_link: 25, tertiary_link: 22,
};
