/**
 * Real-time patrol alerts (owner decision 12/12/2026, 1.6.0): in a multi-capture run every plate is
 * checked when it is read. A result needing action pauses the run on a banner low on the screen; a
 * dismissal, a valid permit or a disability time extension shows a brief confirmation only, and the
 * plate stays queued for end-of-run review. Pure: no storage, no UI.
 */
import { plateKey } from './plate';
import type { Decision, HotHit, PermitHit } from './engine';
import { offenceChipText, type OffenceOffer } from './offence';
import { CONFIRMED_LABEL, HOT_DISMISS_LABEL } from './hotlist';

/** Results that pause the run until the officer acts or decides. */
export type ActionKind = 'hot' | 'hot_possible' | 'expired_permit' | 'no_permit' | 'offence';
/** Results shown as a brief confirmation; the plate is reviewed at the end of the run. */
export type ConfirmKind = 'permit_valid' | 'exempt' | 'disability';

/**
 * Owner 14/12/2026: a permit zone in force (a PZ list, or a timed kerb that is a permit zone at this
 * time) and no permit on record that counts here: the officer is stopped at the car, to check for a
 * displayed or visitor permit, rather than finding out at the end of the run. Possible offence 728
 * (Road Safety Road Rules 2017 r 185(1)). Check vehicle opens the result, where the officer adds the
 * displayed permit (photo, read on the device) or, with none, issues the 728 (owner 15/12/2026;
 * hand-off contract 1.2).
 */
export const PERMIT_ZONE_CODE = '728';
export const PERMIT_ZONE_LABEL = 'Permit zone, no valid permit';

export type PatrolVerdict =
  | { level: 'action'; kind: ActionKind; offer?: OffenceOffer }
  | { level: 'confirm'; kind: ConfirmKind }
  | { level: 'none' };

export interface VerdictInput {
  decision: Decision;
  hotHits: readonly HotHit[];
  /** The offence the timing supports at the read (time first, then payment), if any. */
  offer: OffenceOffer | null;
}

/** A permit that applies here now: valid (or in its grace days) and not for another area. */
const appliesHere = (h: PermitHit) => h.validity === 'valid' && h.scope !== 'other_area' && !h.notYetValid;
const expiredHere = (h: PermitHit) => h.validity === 'expired' && h.scope !== 'other_area';

/** The permit hits behind a decision, through tag checks (as `expiredPermitOf`). */
function permitHits(d: Decision): PermitHit[] {
  if (d.kind === 'timed_permit' || d.kind === 'zone_permits') return d.hits;
  if (d.kind === 'timed_flag_check') return permitHits(d.then);
  return [];
}

const disability = (d: Decision): boolean =>
  ((d.kind === 'timed_new' || d.kind === 'timed_possible') && d.concession === 'disability') ||
  (d.kind === 'timed_resighting' && !!d.observation.concession);

/**
 * What the run does with a plate read now. Officer safety first: hot list (exact, then look-alike),
 * then an expired permit, then a permit zone with no permit counting here (728), then an offence
 * (701 / 702), then the brief confirmations.
 */
export function patrolVerdict({ decision: d, hotHits, offer }: VerdictInput): PatrolVerdict {
  if (hotHits.some((h) => h.strength === 'exact')) return { level: 'action', kind: 'hot' };
  if (hotHits.some((h) => h.strength === 'possible')) return { level: 'action', kind: 'hot_possible' };
  const permits = permitHits(d);
  // A current permit outranks an expired one held for the same plate (the officer is not stopped).
  if (permits.some(expiredHere) && !permits.some(appliesHere)) return { level: 'action', kind: 'expired_permit' };
  // Permit zone in force: no permit at all, or none that counts here (another area, not yet valid, undated).
  if (d.kind === 'permit_unconfirmed' || (d.kind === 'zone_permits' && !d.hits.some(appliesHere))) return { level: 'action', kind: 'no_permit' };
  if (offer) return { level: 'action', kind: 'offence', offer };
  if (permits.some(appliesHere)) return { level: 'confirm', kind: 'permit_valid' };
  if (d.kind === 'timed_exempt') return { level: 'confirm', kind: 'permit_valid' };
  if (d.kind === 'allow_member' && d.validNow) return { level: 'confirm', kind: 'permit_valid' };
  if (d.kind === 'timed_dismissed' || d.kind === 'timed_flag_exempt') return { level: 'confirm', kind: 'exempt' };
  if (disability(d)) return { level: 'confirm', kind: 'disability' };
  return { level: 'none' };
}

/**
 * Owner 15/12/2026: a valid permit that applies here needs no confirmation or action screen. The
 * permit recorded at the read, or null when the officer still has something to check:
 *
 * - a permit pop-up only (`timed_permit` / `zone_permits`), not a known-vehicle check, which asks
 *   the officer to look at the vehicle;
 * - valid today, not in its grace days after the end date (shown, so the officer sees it ended);
 * - applies here outright (not a foreshore payment-only right: timing still runs);
 * - a resident permit (RP) on a timed kerb applies outside its registered address only: recorded only
 *   when the GPS fix matches the address (`rpAtAddress`), otherwise the officer confirms it.
 *
 * Hot-list hits are checked before this by the caller: a hot-list plate is never recorded quietly.
 */
export function outrightPermit(d: Decision, rpAtAddress: (h: PermitHit) => boolean = () => false): PermitHit | null {
  if (d.kind !== 'timed_permit' && d.kind !== 'zone_permits') return null;
  for (const h of d.hits) {
    if (h.validity !== 'valid' || h.notYetValid || h.inGrace || h.scope !== 'applies') continue;
    if (d.kind === 'timed_permit' && h.basis === 'RP' && !rpAtAddress(h)) continue;
    return h;
  }
  return null;
}

/** The brief card for a permit recorded at the read. */
export const PERMIT_RECORDED_TEXT = 'Permit valid · recorded';

/** The running timing a decision rests on, for the offence check at the read. */
export function timingOf(d: Decision): Extract<Decision, { kind: 'timed_resighting' }>['observation'] | undefined {
  return d.kind === 'timed_resighting' ? d.observation : undefined;
}

/* ───────────── What the banner shows ───────────── */

export type ButtonId = 'code1' | 'confirmed' | 'hot_dismiss' | 'check' | 'issue' | 'dismiss_offence' | 'check_permit' | 'not_exempt' | 'check_vehicle' | 'dismiss_no_permit' | 'drtv' | 'warning';
export type ButtonStyle = 'emergency' | 'primary' | 'secondary';
export interface AlertButton { id: ButtonId; label: string; style: ButtonStyle }

export interface AlertSpec {
  /** Ties the officer's answer to this alert. */
  id: string;
  plate: string;
  /** One short line: what was found. */
  title: string;
  /** One short line, or empty: what it is about (never repeats the title). */
  detail: string;
  /** hot = amber with the alarm sound; alert = amber; both pause the run. */
  tone: 'hot' | 'alert';
  buttons: AlertButton[];
}

export interface ConfirmSpec {
  plate: string;
  text: string;
}

/** First line of a hot-list alert message, kept brief (UI rule: no stacking). */
const firstLine = (s: string | undefined, max = 60) => {
  const line = (s ?? '').split(/\r?\n/)[0]!.trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

export function alertSpec(id: string, plate: string, v: Extract<PatrolVerdict, { level: 'action' }>, hotHits: readonly HotHit[] = [], permitNo?: string, permitOnRecord = false): AlertSpec {
  switch (v.kind) {
    case 'hot': {
      const hit = hotHits.find((h) => h.strength === 'exact');
      return {
        id, plate, tone: 'hot',
        title: 'Hot list',
        detail: firstLine(hit?.entry.alertMessage) || (hit ? hit.list.name : ''),
        buttons: [
          { id: 'code1', label: 'Code 1', style: 'emergency' },
          { id: 'confirmed', label: CONFIRMED_LABEL, style: 'primary' },
          { id: 'hot_dismiss', label: HOT_DISMISS_LABEL, style: 'secondary' },
        ],
      };
    }
    case 'hot_possible':
      return { id, plate, tone: 'hot', title: 'Possible hot list', detail: 'Similar plate on the hot list', buttons: [{ id: 'check', label: 'Check plate', style: 'primary' }] };
    case 'expired_permit':
      return {
        id, plate, tone: 'alert',
        title: 'Permit expired',
        detail: permitNo ? `Permit ${permitNo}` : '',
        buttons: [
          // The permit pop-up's own choices: an expired permit is never exempt there, so the officer
          // checks it in the pop-up (and may dismiss from there) or carries on timing it.
          { id: 'check_permit', label: 'Check permit', style: 'secondary' },
          { id: 'not_exempt', label: 'Not exempt here — continue', style: 'primary' },
        ],
      };
    case 'no_permit':
      return {
        id, plate, tone: 'alert',
        title: `${PERMIT_ZONE_CODE} · ${PERMIT_ZONE_LABEL}`,
        detail: permitOnRecord ? 'Permit on record does not cover this zone now. Check the vehicle' : 'No permit on record. Check for a displayed or visitor permit',
        buttons: [
          { id: 'check_vehicle', label: 'Check vehicle', style: 'primary' },
          { id: 'dismiss_no_permit', label: 'Permit displayed — continue', style: 'secondary' },
        ],
      };
    case 'offence':
      return {
        id, plate, tone: 'alert',
        title: offenceChipText(v.offer!),
        detail: '',
        // Owner 15/12/2026: DRTV and an official warning straight from the banner (two rows of two).
        buttons: [
          { id: 'issue', label: 'Issue infringement', style: 'primary' },
          { id: 'warning', label: 'Official warning', style: 'secondary' },
          { id: 'drtv', label: 'DRTV', style: 'secondary' },
          { id: 'dismiss_offence', label: 'Dismiss alert', style: 'secondary' },
        ],
      };
  }
}

export function confirmSpec(plate: string, kind: ConfirmKind): ConfirmSpec {
  return { plate, text: kind === 'permit_valid' ? 'Permit valid' : kind === 'disability' ? 'Disability · 2 × time' : 'Exempt' };
}

/**
 * Owner 14/12/2026: a first sighting whose timing started at the read (no permit counting here, on a
 * timed kerb) shows a brief card, so the officer knows the car is now being timed.
 */
export function timingStartedSpec(plate: string, restrictionCode: string): ConfirmSpec {
  const code = restrictionCode.trim();
  return { plate, text: code ? `Timing started · ${code}` : 'Timing started' };
}

/**
 * Permit-zone plates the officer answered "Permit displayed — continue" for (owner 14/12/2026): a
 * later pass that day on the same list is not stopped again. One per app session, so it survives
 * leaving and reopening the scan screen (as `sessionDismissed`); a new day starts afresh.
 */
export class PermitDisplayedToday {
  private readonly seen = new Set<string>();
  private day = '';
  private static dayOf(at: number): string { return new Date(at).toDateString(); }
  private roll(at: number): string {
    const day = PermitDisplayedToday.dayOf(at);
    if (day !== this.day) { this.seen.clear(); this.day = day; }
    return day;
  }
  add(listId: string, plate: string, at: number): void {
    const day = this.roll(at);
    this.seen.add(`${listId}|${plateKey(plate)}|${day}`);
  }
  has(listId: string, plate: string, at: number): boolean {
    return this.seen.has(`${listId}|${plateKey(plate)}|${PermitDisplayedToday.dayOf(at)}`);
  }
}

export const sessionPermitDisplayed = new PermitDisplayedToday();

/** A permit is held for the plate (one that does not count here, for a 728 alert). */
export const permitOnRecord = (d: Decision): boolean => permitHits(d).length > 0;

/** The first expired permit number behind a decision, for the banner. */
export function expiredPermitNo(d: Decision): string | undefined {
  return permitHits(d).find(expiredHere)?.entry.permitNo || undefined;
}

/* ───────────── What each answer does ───────────── */

/**
 * - `end`: Code 1 (man down / duress, owner 12/12/2026): the patrol ends so the Code 1 banner is
 *   on screen; the plate stays queued for review.
 * - `resume`: the alert closes and the run carries on; the plate stays queued for review.
 * - `open`: the plate opens in the existing result screen (camera kept, hidden); the run resumes when
 *   that workflow ends, and the plate leaves the queue.
 */
export type AnswerEffect = { then: 'end' | 'resume'; note: string } | { then: 'open' };

export function answerEffect(button: ButtonId): AnswerEffect {
  switch (button) {
    case 'code1': return { then: 'end', note: 'Code 1 raised' };
    case 'hot_dismiss': return { then: 'resume', note: 'Hot list: SAFE & CLEAR' };
    case 'dismiss_offence': return { then: 'resume', note: 'Offence alert dismissed' };
    case 'dismiss_no_permit': return { then: 'resume', note: 'Permit zone: permit displayed' };
    case 'confirmed':
    case 'check':
    case 'issue':
    case 'check_permit':
    case 'not_exempt':
    case 'check_vehicle':
    // Owner 15/12/2026: recorded on the result screen (the warning is logged against the officer).
    case 'drtv':
    case 'warning':
      return { then: 'open' };
  }
}
