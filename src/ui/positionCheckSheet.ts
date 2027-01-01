import { html, type TemplateResult } from 'lit-html';
import type { OffenceOffer } from '../lib/offence';
import { decisionSheet, icon, statusPill } from './components';

/** "Same position? (tyre/valve)" before an overstay goes on to the infringement: on the scan result and on the record. */
export function positionCheckSheet({ offer, onAnswer, onClose }: {
  offer: OffenceOffer;
  onAnswer: (same: boolean) => void;
  onClose: () => void;
}): TemplateResult {
  return decisionSheet({
    testid: 'position-check',
    pill: statusPill('overstay', offer.code === '621' ? '621 · No Parking' : `${offer.code} · Overstay`),
    title: 'Same position? (tyre/valve)',
    onClose,
    body: html`<p>Check the tyre valve (or chalk) against the first sighting photo. Only a vehicle in the same position goes on to the infringement.</p>`,
    actions: html`<button type="button" class="btn-primary" data-testid="position-same" @click=${() => onAnswer(true)}>${icon('check')} Yes — same position</button>
      <button type="button" class="btn-secondary" data-testid="position-moved" @click=${() => onAnswer(false)}>${icon('x')} No — it has moved</button>`,
  });
}
