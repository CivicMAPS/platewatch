/** How a kerb is drawn wherever it is listed: name, between streets, signs, identifiers and status. */
import { html, nothing, type TemplateResult } from 'lit-html';
import { betweenText, controlColour, controlLine, partText, restrictionColour, restrictionLine, segmentName, sideCode, sideName, type SignColour } from '../lib/displayText';
import { paymentLines, type IdLine } from '../lib/payment';
import { permitZoneNow } from '../lib/listIndex';
import { isAllOtherTimes, nextRestrictionStart, restrictionInForce } from '../lib/restriction';
import { isPlaceholderList } from '../lib/restrictionReport';
import { formatUntil } from '../lib/time';
import { normStreet, type KerbList } from '../lib/segmentPosition';
import type { TimedList } from '../lib/types';
import { formatBays } from '../lib/segmentText';
import { statusPill } from './components';

export function segmentLabel(l: Pick<TimedList, 'segment'>): string {
  return `${l.segment.street} — between ${l.segment.fromStreet} & ${l.segment.toStreet}`;
}

/**
 * Owner 09/12/2026 (replaces the 07/12 three-line title): a Home kerb reads
 *   N                                 side of street, one-side kerbs only
 *   ASHLEY ST                         segment name, capitals
 *   clarendon st & halstead st        between streets, lower case
 *   2P / Mon-Fri / 0800-1800          each restriction, in its AS 2700 sign colour
 * From/to keep their stored order. Home only: the scan and list screens keep `segmentLabel`.
 */
export function kerbTitle(seg: Pick<TimedList['segment'], 'street' | 'fromStreet' | 'toStreet' | 'side'>): { side: string; title: string; between: string } {
  return { side: sideCode(seg.side), title: segmentName(seg.street), between: betweenText(seg.fromStreet, seg.toStreet) };
}

const SIGN_CLASS: Record<SignColour, string> = { green: 'text-sign-green border-sign-green', red: 'text-sign-red border-sign-red', blue: 'text-sign-blue border-sign-blue' };

/** A restriction drawn like its kerb sign: white face, AS 2700 coloured lettering and edge. */
export const signLine = (text: string, colour: SignColour | null) => html`<span class="inline-block rounded-sm border-2 bg-sign-face px-1.5 font-plate text-xs font-bold ${colour ? SIGN_CLASS[colour] : 'border-neutral-400 text-plate-ink'}"
  data-testid="kerb-restriction" data-sign=${colour ?? 'none'}>${text}</span>`;

/** Search-match fields the card already shows (kerb lines and identifier lines). */
export const SHOWN_ON_CARD = new Set(['Road segment', 'Between', 'And', 'Part from', 'Part to', 'RPA', 'Parking area', 'EasyPark area', 'PayStay zone', 'Meter ID']);

/** Provider names in their brand colour; every number, and the other labels, in black. */
const ID_LABEL_CLASS: Record<IdLine['label'], string> = {
  EasyPark: 'text-easypark', PayStay: 'text-secondary', 'Meter ID': 'text-neutral-900', ParkingArea: 'text-neutral-900', RPA: 'text-neutral-900',
};

/**
 * Owner 11/12/2026: the kerb's identifiers one per line, label then number, at a glance:
 * "PayStay 338851200001 / Meter ID GLP1 / RPA 25".
 */
export function idBlock(lines: readonly IdLine[]): TemplateResult | typeof nothing {
  if (!lines.length) return nothing;
  return html`<dl class="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 font-plate text-xs" data-testid="kerb-ids">
    ${lines.map((l) => html`<dt class="whitespace-nowrap ${ID_LABEL_CLASS[l.label]}" data-testid="kerb-id-label">${l.label}</dt><dd class="text-neutral-900 wrap-anywhere" data-testid="kerb-id-value">${l.value}</dd>`)}
  </dl>`;
}

/** The kerb's restrictions and signed controls, one sign line each. */
function kerbSigns(l: Pick<TimedList, 'restrictions' | 'untimedControls'>): TemplateResult | typeof nothing {
  const lines = [
    ...l.restrictions.map((r) => signLine(restrictionLine(r), restrictionColour(r))),
    ...(l.untimedControls ?? []).filter((c) => !isAllOtherTimes(c)).map((c) => signLine(controlLine(c), controlColour(c))),
    // Owner 11/12/2026: the worked-out "all other times" periods read as the one sign line they are.
    ...((l.untimedControls ?? []).some(isAllOtherTimes) ? [signLine('PERMIT ZONE / ALL OTHER TIMES', 'red')] : []),
  ];
  return lines.length ? html`<div class="mt-1 flex flex-wrap gap-1" data-testid="kerb-restrictions">${lines}</div>` : nothing;
}

/** Side (one-side kerbs only), name, between streets, any bay or address part, then the signs. */
export function kerbHead(seg: TimedList['segment'], size: 'row' | 'preview' = 'row'): TemplateResult {
  const k = kerbTitle(seg);
  return html`${k.side ? html`<p class="font-plate text-xs font-bold text-neutral-700" data-testid="kerb-side">${k.side}</p>` : nothing}
    <p class="wrap-anywhere ${size === 'preview' ? 'text-lg font-bold' : 'text-sm font-semibold'}" data-testid="kerb-title">${k.title}</p>`;
}

export function kerbRest(seg: TimedList['segment'], signs?: Pick<TimedList, 'restrictions' | 'untimedControls'>): TemplateResult {
  const k = kerbTitle(seg);
  return html`${k.between ? html`<p class="wrap-anywhere text-sm text-neutral-800" data-testid="kerb-between">${k.between}</p>` : nothing}
    ${partText(seg) ? html`<p class="wrap-anywhere text-xs text-neutral-700" data-testid="kerb-sub">${partText(seg)}</p>` : nothing}
    ${signs ? kerbSigns(signs) : nothing}`;
}

export function kerbLines(seg: TimedList['segment'], size: 'row' | 'preview' = 'row', signs?: Pick<TimedList, 'restrictions' | 'untimedControls'>): TemplateResult {
  return html`${kerbHead(seg, size)}${kerbRest(seg, signs)}`;
}

/** In force now and until when, a permit zone in force, or when a time limit next applies. */
export function statusText(l: TimedList, now: number): { kind: 'in_force' | 'not_in_force'; text: string } {
  const inst = restrictionInForce(l, now);
  if (inst) return { kind: 'in_force', text: `${inst.restriction.code} until ${formatUntil(inst.end, now)}` };
  // PR 158 review: a permit-only period is a restriction too, never "Not in force".
  if (permitZoneNow(l, now)) return { kind: 'in_force', text: `Permit zone${l.rpa ? ` · RPA ${l.rpa}` : ''}` };
  const next = nextRestrictionStart(l, now);
  if (!next && l.noTimedRestrictions) return { kind: 'not_in_force', text: 'No time limit' };
  return { kind: 'not_in_force', text: `Not in force${next ? ` · from ${new Intl.DateTimeFormat('en-AU', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(next.start)}` : ''}` };
}

export function statusChip(l: TimedList, now: number): TemplateResult {
  const s = statusText(l, now);
  return statusPill(s.kind, s.text);
}

/** One pill for any kerb list: its restriction now, permit zone, or that its restrictions are still to enter. */
export function kerbStatus(l: KerbList, now: number): TemplateResult {
  if (l.type === 'permit_zone') return permitZoneNow(l, now) ? statusPill('in_force', `Permit zone · RPA ${l.rpa}`) : statusPill('not_in_force', 'Not in force');
  return isPlaceholderList(l) ? statusPill('restrictions_to_enter') : statusChip(l, now);
}

export interface KerbLabel {
  title: string;
  side: string;
  /** Cross streets, with the suburb when another in `among` has the same names in a different one. */
  between: string;
  /** Bay or address range. */
  part: string;
  /** What tells this list from others in `among` that read the same: its name, else its payment or segment number. */
  name: string;
}

const labelOf = (l: KerbList) => ({
  title: segmentName(l.segment.street), side: sideName(l.segment.side), between: betweenText(l.segment.fromStreet, l.segment.toStreet),
  part: partText(l.segment),
});

/** A list's own identifiers, the most familiar first. */
const identifiers = (l: KerbList): string[] => l.type === 'permit_zone' ? [`RPA ${l.rpa}`] : [
  ...paymentLines(l.payment),
  ...(l.bays?.length ? [`Bays ${formatBays(l.bays)}`] : []),
  ...(l.displayId || l.roadSegmentId ? [`Segment ${l.displayId ?? l.roadSegmentId}`] : []),
  ...(l.rpa ? [`RPA ${l.rpa}`] : []),
];

/** The list's name when no twin has it, else the first identifier no twin has, else the name. */
function distinct(l: KerbList, twins: readonly KerbList[]): string {
  if (!twins.length) return '';
  const name = l.name.trim();
  if (name && twins.every((t) => t.name.trim() !== name)) return name;
  const theirs = new Set(twins.flatMap(identifiers));
  return identifiers(l).find((x) => !theirs.has(x)) ?? name;
}

/** A kerb list in words where the officer picks one: no two in `among` read the same (PR 158 review). */
export function kerbLabel(l: KerbList, among: readonly KerbList[]): KerbLabel {
  const mine = labelOf(l);
  const start = (o: KerbList) => o.segment.street.trim().slice(0, 3).toLowerCase();
  const own = start(l), suburb = l.segment.suburb?.trim() ?? '';
  let elsewhere = false;
  const twins: KerbList[] = [];
  for (const o of among) {
    // Cheap test first: `among` can be every list on the device.
    if (o.id === l.id || start(o) !== own) continue;
    const its = labelOf(o);
    if (its.title !== mine.title || its.between !== mine.between) continue;
    if (suburb && normStreet(o.segment.suburb) !== normStreet(suburb)) elsewhere = true;
    else if (its.side === mine.side && its.part === mine.part) twins.push(o);
  }
  return { ...mine, between: elsewhere ? `${mine.between} · ${suburb}` : mine.between, name: distinct(l, twins) };
}
