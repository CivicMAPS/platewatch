import type { Tone } from '../../components/ui';

/** Labels as the old console had them (server/console/console.js, removed at the switchover). */
export const INF_PILL: Record<string, [Tone, string]> = {
  allocated: ['pending', 'Allocated'], issued: ['issued', 'PIN issued'], cancelled: ['inactive', 'Cancelled'], void_requested: ['alert', 'Void requested'],
  voided: ['inactive', 'Voided'], paid: ['active', 'Paid'], rejected: ['alert', 'Rejected'],
};
export const infPill = (s: string): [Tone, string] => INF_PILL[s] ?? ['inactive', s];
/** Review R07: a notice's class, fixed when issued; only the server's mode class is acted on. */
export const CASE_CLASS: Record<string, string> = {
  operational: 'Operational', test: 'Test notice (not valid)', unknown: 'Unknown (not acted on)',
  legacy: 'From before classes (not acted on until a supervisor classes it)',
};
export const SERVICE_LABEL: Record<string, string> = { hand: 'Handed to the driver', affix: 'Affixed to the vehicle', post: 'Post' };
export const PHOTO_ROLE: Record<string, string> = {
  vehicle: 'Vehicle', plate: 'Number plate', signage: 'Signage', tyre_valve: 'Tyre valve', context: 'Position in the space',
  notice_affixed: 'Notice on the windscreen', other: 'Photo',
};
export const VOID_LABEL: Record<string, string> = {
  officer_error: 'Officer error', permit_displayed: 'Permit displayed', incorrect_offence: 'Incorrect offence',
  incorrect_vehicle_details: 'Incorrect vehicle details', non_conforming_signage: 'Non-conforming signage', other: 'Other',
};
export const VARIANT_LABEL: Record<string, string> = { no_payment: 'No valid payment', expired_session: 'Paid session expired (702e)', unknown: 'Unknown (no payment check)', '': '—' };
export const GROUNDS_LABEL: Record<string, string> = {
  incorrect_details: 'Details on the notice are wrong', not_an_offence: 'No offence committed', exceptional_circumstances: 'Exceptional circumstances',
  person_unaware: 'Not aware of the notice', other: 'Other',
};
export const money = (cents: number | null | undefined) => (cents === null || cents === undefined ? '—' : `$${(cents / 100).toFixed(2)}`);
