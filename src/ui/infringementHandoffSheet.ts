import { html, nothing } from 'lit-html';
import { offenceChipText, type OffenceOffer } from '../lib/offence';
import { formatClock } from '../lib/time';
import type { VehicleDetails } from '../lib/types';
import { plateReentry, vehicleComplete, type FromScanKey } from '../lib/vehicle';
import { banner, decisionSheet, icon, plateBadge } from './components';
import { vehicleFields } from './vehicleFields';

/** Confirm the vehicle and enter its plate twice before starting the existing issuance wizard. */
export function infringementHandoffSheet({ first, offer, handoffVehicle, plateSecond, fromScan = [], onVehicle, onPlate, onStart, onCancel }: {
  first: string;
  offer: OffenceOffer;
  handoffVehicle: VehicleDetails;
  plateSecond: string;
  fromScan?: readonly FromScanKey[];
  onVehicle: (patch: Partial<VehicleDetails>) => void;
  onPlate: (plate: string) => void;
  onStart: () => void;
  onCancel: () => void;
}) {
  const complete = vehicleComplete(handoffVehicle);
  const check = plateReentry(first, plateSecond);
  return decisionSheet({
    testid: 'handoff-sheet',
    pill: html`<span class="chip border-2 border-alert bg-surface font-plate text-xs font-semibold text-alert-strong">${offenceChipText(offer)}</span>`,
    title: `Start infringement for ${first}`,
    onClose: onCancel,
    body: html`<p>Offence time <span class="font-plate">${formatClock(offer.offenceAt)}</span></p>
      <h3 class="mt-3 font-semibold text-neutral-900">Vehicle details</h3>
      <dl class="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-sm"><dt class="text-neutral-600">Licence plate</dt><dd>${plateBadge(first, 'sm')}</dd></dl>
      ${fromScan.length
        ? html`<p class="mt-1 text-xs text-neutral-700" data-testid="handoff-read-from-scan">${fromScan.map((key) => ({ make: 'Make', colour: 'Colour', registrationState: 'State', registrationType: 'Registration type (Private)' })[key]).join(', ').replace(/, ([^,]*)$/, ' and $1')} filled in for you: check on the vehicle.</p>`
        : nothing}
      <div class="mt-2">${vehicleFields({ id: 'handoff', value: handoffVehicle, required: true, onChange: onVehicle })}</div>
      <label class="mt-3 block"><span class="field-label">Licence plate — enter again${complete ? '' : ' (after the vehicle details)'}</span>
        <input class="field font-plate text-xl tracking-widest uppercase ${check === 'mismatch' ? 'field-invalid' : ''}" data-testid="handoff-plate-again" maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false"
          ?disabled=${!complete} .value=${plateSecond} @input=${(e: Event) => { onPlate((e.target as HTMLInputElement).value.toUpperCase().replace(/[^A-Z0-9]/g, '')); }} /></label>
      ${check === 'mismatch'
        ? html`<div class="mt-2">${banner('alert', 'Licence plate entries do not match', html`First entry <span class="font-plate">${first}</span>, second entry <span class="font-plate">${plateSecond}</span>. Check the plate on the vehicle and enter it again.`, 'handoff-plate-mismatch')}</div>`
        : check === 'match'
          ? html`<p class="mt-2 flex items-center gap-1 text-sm font-semibold text-active-strong" data-testid="handoff-plate-match">${icon('check', 'h-4 w-4')} Licence plate entries match</p>`
          : nothing}
      <p class="mt-3 font-semibold">Nothing is issued until you press Issue in the wizard.</p>`,
    actions: html`<button type="button" class="btn-primary" data-testid="handoff-start" ?disabled=${!complete || check !== 'match'} @click=${onStart}>Start infringement</button>
      <button type="button" class="btn-ghost" @click=${onCancel}>Cancel</button>`,
  });
}
