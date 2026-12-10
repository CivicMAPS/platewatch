/**
 * Vehicle details fields in the infringement-issuance structure: Registration type, State, Make,
 * Type, Colour (the licence plate is entered separately). Registration type and Type are fixed
 * lists (permit schema); Make and Colour are type-to-complete pickers (8 Dec item 3). Shared by the hot-list and permit forms and the infringement hand-off.
 */
import { html, type TemplateResult } from 'lit-html';
import { COLOURS, REGISTRATION_STATES, REGISTRATION_TYPES, VEHICLE_MAKES, VEHICLE_TYPES } from '../lib/vehicle';
import type { VehicleDetails } from '../lib/types';
import { comboField } from './comboField';

/** One-tap picks shown under the fields (owner 09/12/2026: logo badges cannot be read as text, so the make is picked). */
export const QUICK_MAKES = VEHICLE_MAKES.slice(0, 10);
export const QUICK_COLOURS = ['White', 'Black', 'Silver', 'Grey', 'Blue', 'Red'] as const;
export const QUICK_TYPES = ['sedan', 'hatchback', 'suv', 'wagon', 'ute', 'van'] as const;

export function vehicleFields(opts: { id: string; value: VehicleDetails; onChange: (patch: Partial<VehicleDetails>) => void; required?: boolean }): TemplateResult {
  const { id, value: v, onChange } = opts;
  const req = opts.required ? html` <span class="text-neutral-600" aria-hidden="true">*</span>` : '';
  const select = (key: 'registrationType' | 'bodyType' | 'registrationState', label: string, options: readonly (readonly [string, string])[], blank = true) => {
    const value = v[key] ?? '';
    const opts2 = value && !options.some(([c]) => c === value) ? [...options, [value, value] as const] : options;
    return html`<div>
      <label class="field-label" for="${id}-${key}">${label}${req}</label>
      <select id="${id}-${key}" class="field" data-testid="${id}-${key}" @change=${(e: Event) => onChange({ [key]: (e.target as HTMLSelectElement).value })}>
        ${blank ? html`<option value="" ?selected=${!value}>—</option>` : ''}
        ${opts2.map(([c, l]) => html`<option value=${c} ?selected=${value === c}>${l}</option>`)}
      </select>
    </div>`;
  };
  const pairs = (xs: readonly string[]) => xs.map((x) => [x, x] as const);
  const typeLabel = (c: string) => VEHICLE_TYPES.find(([k]) => k === c)?.[1] ?? c;
  const chips = (key: 'make' | 'colour' | 'bodyType', label: string, values: readonly string[], shown: (x: string) => string = (x) => x) => html`<div class="col-span-2 -mt-1 flex flex-wrap gap-1.5" role="group" aria-label=${`Quick pick: ${label}`} data-testid="${id}-${key}-quick">
      ${values.map((x) => html`<button type="button" class="chip-button min-h-9 px-3 py-1 text-sm" aria-pressed=${String(v[key] === x)} data-testid="${id}-${key}-pick" @click=${() => onChange({ [key]: x })}>${shown(x)}</button>`)}
    </div>`;
  return html`<div class="grid grid-cols-2 gap-3" data-testid="${id}-vehicle">
    ${select('registrationType', 'Registration type', REGISTRATION_TYPES)}
    ${select('registrationState', 'State', pairs(REGISTRATION_STATES), false)}
    <div class="col-span-2">${comboField({ id: `${id}-make`, label: html`Make${req}`, value: v.make, options: VEHICLE_MAKES, placeholder: 'Type to search, or pick below', onChange: (make) => onChange({ make }) })}</div>
    ${chips('make', 'make', QUICK_MAKES)}
    <div class="col-span-2">${select('bodyType', 'Type', VEHICLE_TYPES)}</div>
    ${chips('bodyType', 'type', QUICK_TYPES, typeLabel)}
    <div class="col-span-2">${comboField({ id: `${id}-colour`, label: html`Colour${req}`, value: v.colour, options: COLOURS, placeholder: 'Type to search, or pick below', onChange: (colour) => onChange({ colour }) })}</div>
    ${chips('colour', 'colour', QUICK_COLOURS)}
  </div>`;
}
