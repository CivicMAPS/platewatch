import { cleanSign, hasSignMinutes, moveRedSignRows, newSign, OTHER_SIGNS, signEffect, signOfRedRow, signProblems, withControl } from '../../lib/untimedSigns';
import { RED_SIGNS, redSignOf } from '../../lib/restriction';
import { isPlaceholderList } from '../../lib/restrictionReport';
import type { KerbSection, UntimedControl } from '../../lib/types';
import { endsToPlace, pointOrigin, sectionAccuracy, sectionPlaceName, SITE_ACCURACY_M, siteFix } from '../../lib/kerbSection';
import { geo } from '../../lib/geo';
import { officerNumber } from '../../lib/host';
import { sectionMap } from '../sectionMap';
import { html, nothing, type TemplateResult } from 'lit-html';
import { getAllowLists, getList, getTimedLists, putList, uid } from '../../lib/db';
import { patrolZones, zoneNames } from '../../lib/listIndex';
import { formatBays, parseBays } from '../../lib/segmentText';
import { isValidPlate, normalisePlate, plateKey } from '../../lib/plate';
import { paymentConfigurationError, normalisePayment, paidByLabel, prunePaidBy, withPrunedPaidBy } from '../../lib/payment';
import { allOtherTimes, allOtherTimesText, describeRestriction, isAllOtherTimes, isPermitZoneCode, minutesFromCode, redSignOfCode, SPACE_TYPE_LABEL, spaceTypeOf, summariseDays, validateRestriction } from '../../lib/restriction';
import {
  RISK_LEVEL_LABELS,
  RISK_TAG_LABELS,
  RISK_TAGS,
  type AllowEntry,
  type VehicleDetails,
  type AllowList,
  type HotEntry,
  type ListType,
  type PermitZoneList,
  type PlateList,
  type RiskLevel,
  type RiskTag,
  type SpaceType,
  type PaidBy,
  type PaymentAreas,
  type StreetSegment,
  type StreetSide,
  type TimedList,
  type TimedRestriction,
  type Weekday,
} from '../../lib/types';
import { formatIsoDate, localDateString } from '../../lib/time';
import type { App, View } from '../app';
import { banner, header, icon, LIST_TYPE_META, page, plateBadge, riskPill, typeChip } from '../components';
import { allowsPaidParking, creatableListTypes, listPermissions, officerSource, policyContext } from '../../lib/listPolicy';
import { compactVehicle, describeVehicle, EMPTY_VEHICLE, hasVehicle, vehicleComplete, vehicleOf } from '../../lib/vehicle';
import { parsePermitNumber } from '../../lib/permit';
import { vehicleFields } from '../vehicleFields';
import { autoSegmentName } from '../../lib/displayText';
import { keepPointsIfSameSegment, segmentNameKey, segmentPoints } from '../../lib/segmentPosition';

export const SIDES: { value: StreetSide; label: string }[] = [
  { value: 'both', label: 'Both sides' },
  { value: 'north', label: 'North side' },
  { value: 'south', label: 'South side' },
  { value: 'east', label: 'East side' },
  { value: 'west', label: 'West side' },
  { value: 'centre', label: 'Centre (median)' },
  { value: 'odd', label: 'Odd numbers' },
  { value: 'even', label: 'Even numbers' },
];
const DAYS: { d: Weekday; label: string }[] = [
  { d: 1, label: 'Mon' },
  { d: 2, label: 'Tue' },
  { d: 3, label: 'Wed' },
  { d: 4, label: 'Thu' },
  { d: 5, label: 'Fri' },
  { d: 6, label: 'Sat' },
  { d: 0, label: 'Sun' },
];

function newRestriction(): TimedRestriction {
  return {
    id: uid(),
    code: '2P',
    limitMinutes: 120,
    graceMinutes: 0,
    days: [1, 2, 3, 4, 5],
    startTime: '08:00',
    endTime: '18:00',
    allDay: false,
    description: '',
  };
}

function emptyList(type: ListType): PlateList {
  // Created on the device: the officer's own list (a daily chalking list in EnforcementMAPS).
  const base = { id: uid(), name: '', notes: '', createdAt: Date.now(), updatedAt: Date.now(), source: officerSource() };
  const segment: StreetSegment = { street: '', fromStreet: '', toStreet: '', side: 'both', suburb: '' };
  switch (type) {
    case 'permit_zone':
      return { ...base, type, segment, councilCode: '', rpa: '' };
    case 'allow':
      return { ...base, type, entries: [] };
    case 'hot':
      return { ...base, type, entries: [] };
    case 'timed':
      return {
        ...base,
        type,
        segment,
        restrictions: [newRestriction()],
        allowListIds: [],
      };
  }
}

interface AllowDraft {
  plate: string;
  label: string;
  permitNo: string;
  validFrom: string;
  validTo: string;
  vehicle: VehicleDetails;
  rpa: string;
  /** Issuing council code (com, copp) and CivicMAPS linking ID once onboarded. */
  council: string;
  linkingId: string;
  streetNumber: string;
  street: string;
}
const emptyAllowDraft = (): AllowDraft => ({ plate: '', label: '', permitNo: '', validFrom: '', validTo: '', vehicle: { ...EMPTY_VEHICLE }, rpa: '', council: '', linkingId: '', streetNumber: '', street: '' });

type HotDraft = Omit<HotEntry, 'id' | 'key' | 'addedAt'> & { id: string | null };
const emptyHotDraft = (): HotDraft => ({
  id: null,
  plate: '',
  risks: [],
  riskLevel: 'high',
  registrationType: '',
  make: '',
  bodyType: '',
  colour: '',
  notes: '',
  alertMessage: '',
  ownerDescription: '',
});

export function listFormView(params: Record<string, string>, app: App): View {
  const editingId = params.id ?? null;
  const policy = policyContext();
  const query = new URLSearchParams(location.hash.split('?')[1] ?? '');
  const prefillPlate = query.get('plate') ?? '';
  /** WS3 3.2: an officer list for the shift, from a placeholder segment (its segment and reported side). */
  const fromListId = query.get('from') ?? '';
  /** Words after the segment in an automatic name: an officer's shift list keeps its date. */
  let nameSuffix = '';
  const fromSide = query.get('side') ?? '';
  let list: PlateList | null = null;
  /** The street and cross streets the segment's published points belong to, as loaded. */
  let pointsFor: string | null = null;
  let allowLists: AllowList[] = [];
  /** Patrol zones and RPAs already used, offered as suggestions so the same zone is typed one way. */
  let knownZones: string[] = [];
  let knownZoneNames = new Map<string, string>();
  /** Bays as typed ("58-72;80"); parsed on save. */
  let bayDraft: string | null = null;
  let knownRpas: string[] = [];
  let errors: Record<string, string> = {};
  let saving = false;
  let allowDraft = emptyAllowDraft();
  let bulkText = '';
  let showBulk = false;
  let hotDraft = emptyHotDraft();
  let hotEditorOpen = false;
  /** Owner 11/12/2026: "All other times" ticked or unticked in this edit (else imported PZ periods are kept as they are). */
  let pzOtherTouched = false;
  /** Restrictions whose allowance the officer chose to type instead of taking it from the sign code. */
  const allowanceOpen = new Set<string>();

  const set = (fn: () => void) => {
    fn();
    app.update();
  };

  /**
   * Owner 09/12/2026: a new street segment is named from what is entered (side, street, between
   * streets), not typed. The name is read only and stays grey until street and both cross streets
   * are in. Lists being edited keep their stored name.
   */
  const autoName = (l: PlateList): boolean => !editingId && (l.type === 'timed' || l.type === 'permit_zone');
  const syncAutoName = (l: PlateList) => {
    if (!autoName(l) || (l.type !== 'timed' && l.type !== 'permit_zone')) return;
    const base = autoSegmentName(l.segment);
    l.name = base ? `${base}${nameSuffix}` : '';
  };
  const segmentNameField = (l: TimedList | PermitZoneList) => {
    const complete = !!(l.segment.street.trim() && l.segment.fromStreet.trim() && l.segment.toStreet.trim());
    return html`<div>
      <label class="field-label" for="name">Segment name</label>
      <input id="name" class="${fieldCls('name')} bg-surface-sunken ${complete ? 'text-neutral-900' : 'text-neutral-500'}" type="text" readonly aria-readonly="true"
        data-testid="segment-name" data-complete=${complete ? 'true' : 'false'} .value=${l.name} placeholder="Filled in from the street segment below" tabindex="-1" />
      <p class="mt-1 text-xs text-neutral-600">Filled in from the side, street and between streets.</p>
      ${err('name')}
    </div>`;
  };

  /* ───────────────────────── Validation / save ───────────────────────── */

  const validate = (l: PlateList): Record<string, string> => {
    const e: Record<string, string> = {};
    if (!l.name.trim()) e.name = autoName(l) ? 'Enter the street segment below to name this list.' : 'List name is required.';
    if (l.type === 'permit_zone') {
      if (!/^[a-z]{2,8}$/.test(l.councilCode)) e.councilCode = 'Enter the council code, for example copp.';
      if (!/^\d{1,2}[A-Z]?$/.test(l.rpa)) e.rpa = 'Enter a residential area such as 7 or 4B.';
    }
    if (l.type === 'timed' || l.type === 'permit_zone') {
      if (!l.segment.street.trim()) e.street = 'Street / segment name is required.';
      if (!l.segment.fromStreet.trim()) e.fromStreet = 'Required.';
      if (!l.segment.toStreet.trim()) e.toStreet = 'Required.';
    }
    if (l.type === 'timed') {
      const paymentError = paymentConfigurationError(l.payment);
      if (paymentError) e.payment = paymentError;
      if (isPlaceholderList(l)) e.restrictions = 'Add at least one parking restriction or sign, or tick No timed restrictions.';
      l.untimedControls?.forEach((c, i) => {
        const errs = c.control === 'permit_zone' ? [] : signProblems(c);
        if (errs.length) e[`s-${i}`] = errs.join(' ');
      });
      l.restrictions.forEach((r) => {
        // A red sign typed as a row (NS, CW, NP) has no allowance: it is checked as the sign it is saved as.
        const sign = signOfRedRow(r);
        const errs = sign ? signProblems(sign) : validateRestriction(r);
        if (errs.length) e[`r-${r.id}`] = errs.join(' ');
      });
    }
    return e;
  };

  const save = async () => {
    if (!list || saving) return;
    syncAutoName(list);
    // A permit typed but not yet added would otherwise be discarded silently, and the vehicle
    // would then be enforced as if it had no permit.
    if (list.type === 'allow' && allowDraft.plate.trim()) {
      addAllowEntry();
      if (errors.allowPlate) {
        app.toast('Finish or clear the permit being added.', 'error');
        document.getElementById('allow-plate')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
    }
    // Blank payment numbers and meter IDs are reported before cleaning would drop them.
    if (list.type === 'timed') {
      const payErr = validate(list).payment;
      if (payErr) {
        errors = { ...errors, payment: payErr };
        app.toast('Fix the highlighted fields.', 'error');
        app.update();
        return;
      }
    }
    const cleaned: PlateList = { ...list, name: list.name.trim(), notes: list.notes.trim() } as PlateList;
    if (cleaned.type === 'permit_zone') {
      cleaned.councilCode = cleaned.councilCode.trim().toLowerCase();
      cleaned.rpa = cleaned.rpa.trim().toUpperCase();
    }
    if (cleaned.type === 'timed' || cleaned.type === 'permit_zone') {
      cleaned.segment = {
        ...cleaned.segment,
        street: cleaned.segment.street.trim(),
        fromStreet: cleaned.segment.fromStreet.trim(),
        toStreet: cleaned.segment.toStreet.trim(),
        suburb: cleaned.segment.suburb.trim(),
      };
      // Points placed for another street or cross street would put the kerb in the wrong place.
      cleaned.segment = keepPointsIfSameSegment(cleaned.segment, pointsFor);
    }
    if (cleaned.type === 'timed') {
      if (cleaned.payment) {
        const pay = normalisePayment(cleaned.payment);
        // Meters keep only links to numbers still on the segment (none left = whole segment).
        if (pay.meters) pay.meters = pay.meters.map((m) => ({ id: m.id, ...(prunePaidBy(m, pay) ?? { easyPark: [], payStay: [] }) }));
        cleaned.payment = pay;
      }
      // Officer chalking lists in EnforcementMAPS are for segments not linked to paid parking.
      if (!allowsPaidParking(cleaned, policy)) delete cleaned.payment;
      const payment = cleaned.payment;
      cleaned.restrictions = cleaned.restrictions.map((r) => {
        const { paidBy, ...rest } = withPrunedPaidBy(r, payment);
        return { ...rest, code: r.code.trim().toUpperCase(), ...(paidBy ? { paidBy } : {}) };
      });
      if (cleaned.untimedControls) cleaned.untimedControls = cleaned.untimedControls.map((c) => withPrunedPaidBy(c.control === 'permit_zone' ? c : cleanSign(c), payment));
      const subFrom = cleaned.segment.subFrom?.trim();
      const subTo = cleaned.segment.subTo?.trim();
      const { subFrom: _f, subTo: _t, ...segRest } = cleaned.segment;
      cleaned.segment = { ...segRest, ...(subFrom ? { subFrom } : {}), ...(subTo ? { subTo } : {}) };
      if (bayDraft !== null) {
        const bays = bayDraft.trim() ? parseBays(bayDraft) : [];
        if (bays === null) {
          errors = { ...errors, bays: 'Bays must be numbers or ranges, e.g. 58-72;80.' };
          app.toast('Fix the highlighted fields.', 'error');
          app.update();
          return;
        }
        cleaned.bays = bays;
      }
      if (!cleaned.bays?.length) delete cleaned.bays;
      for (const k of ['patrolZone', 'patrolZoneName', 'rpa', 'roadSegmentId'] as const) {
        const v = cleaned[k]?.trim();
        if (v) cleaned[k] = v;
        else delete cleaned[k];
      }
      // Owner 11/12/2026: a segment checked as having none keeps its place in the coverage, without rules.
      if (cleaned.noTimedRestrictions) cleaned.restrictions = [];
      else delete cleaned.noTimedRestrictions;
      // The other accepted areas (WS7, edited in the console) go with the RPA.
      if (cleaned.noPermitRestrictions || !cleaned.rpa) delete cleaned.acceptedAreas;
      if (cleaned.noPermitRestrictions) {
        delete cleaned.rpa;
        cleaned.allowListIds = [];
      } else delete cleaned.noPermitRestrictions;
      // "All other times" follows the restrictions as saved; imported PZ periods left untouched are kept.
      const pz = (cleaned.untimedControls ?? []).filter((c) => c.control === 'permit_zone');
      if (pz.length && (pzOtherTouched || pz.every(isAllOtherTimes))) {
        const others = [...(cleaned.untimedControls ?? []).filter((c) => c.control !== 'permit_zone'), ...allOtherTimes(cleaned.restrictions)];
        if (others.length) cleaned.untimedControls = others;
        else delete cleaned.untimedControls;
      }
    }
    errors = validate(cleaned);
    if (Object.keys(errors).length) {
      app.toast('Fix the highlighted fields.', 'error');
      app.update();
      document.querySelector('.field-invalid, [data-error]')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    // Field report 03/01/2027: rows coded NS, CW or NP are saved as the kerb's signs, not time limits.
    if (cleaned.type === 'timed' && !cleaned.noTimedRestrictions) {
      const moved = moveRedSignRows(cleaned.restrictions, cleaned.untimedControls);
      cleaned.restrictions = moved.restrictions;
      if (moved.untimedControls) cleaned.untimedControls = moved.untimedControls;
    }
    saving = true;
    app.update();
    try {
      await putList(cleaned);
      app.toast(`${LIST_TYPE_META[cleaned.type].label} saved.`, 'success', { lists: [cleaned.id] });
      app.navigate(`/list/${cleaned.id}`, true);
    } catch (e) {
      app.toast(`Save failed: ${(e as Error).message}`, 'error');
    } finally {
      saving = false;
      app.update();
    }
  };

  /* ───────────────────────────── Field helpers ───────────────────────────── */

  /** Field error: amber (interaction required) + icon + text; red is reserved for Code 1. */
  const err = (k: string) => (errors[k] ? html`<p class="mt-1 flex items-start gap-1 text-sm font-medium text-alert-strong" data-error>${icon('alert', 'h-4 w-4 mt-0.5')}<span>${errors[k]}</span></p>` : nothing);
  const fieldCls = (k: string) => `field ${errors[k] ? 'field-invalid' : ''}`;

  const text = (opts: {
    id: string;
    label: string;
    value: string;
    onInput: (v: string) => void;
    placeholder?: string;
    required?: boolean;
    errKey?: string;
    type?: string;
    autocap?: string;
    list?: string;
    maxlength?: number;
  }) => html`<div>
    <label class="field-label" for=${opts.id}>${opts.label}${opts.required ? html` <span class="text-neutral-600" aria-hidden="true">*</span>` : nothing}</label>
    <input
      id=${opts.id}
      class=${fieldCls(opts.errKey ?? '')}
      type=${opts.type ?? 'text'}
      .value=${opts.value}
      placeholder=${opts.placeholder ?? ''}
      autocapitalize=${opts.autocap ?? 'words'}
      list=${opts.list ?? ''}
      maxlength=${opts.maxlength ?? 200}
      @input=${(e: Event) => opts.onInput((e.target as HTMLInputElement).value)}
    />
    ${opts.errKey ? err(opts.errKey) : nothing}
  </div>`;

  /* ───────────────────────────── Timed list ───────────────────────────── */

  const restrictionEditor = (r: TimedRestriction, idx: number): TemplateResult => {
    if (list?.type !== 'timed') return html``;
    const l = list;
    const update = (patch: Partial<TimedRestriction>) =>
      set(() => {
        l.restrictions = l.restrictions.map((x) => (x.id === r.id ? { ...x, ...patch } : x));
      });
    const redSign = redSignOfCode(r.code);
    // Every row can be removed, the first too (field report 03/01/2027): a kerb with signs only, such as No Stopping.
    return html`<div class="rounded-md border ${errors[`r-${r.id}`] ? 'border-2 border-alert-strong' : 'border-neutral-300'} bg-neutral-50 p-3">
      <div class="mb-3 flex items-center justify-between">
        <p class="text-sm font-bold text-neutral-800">Restriction ${idx + 1}</p>
        <button type="button" class="btn-ghost min-h-11 px-2 py-1 text-sm" data-testid="restriction-remove" @click=${() => set(() => (l.restrictions = l.restrictions.filter((x) => x.id !== r.id)))}>
          ${icon('trash', 'h-4 w-4')} Remove
        </button>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="field-label" for="code-${r.id}">Sign code <span class="text-neutral-600" aria-hidden="true">*</span></label>
          <input id="code-${r.id}" class="field font-plate uppercase" .value=${r.code} placeholder="2P" autocapitalize="characters" maxlength="12"
            @input=${(e: Event) => {
              const code = (e.target as HTMLInputElement).value.toUpperCase();
              // A PZ row is a permit zone, not a time limit (field report 22/12/2026): no allowance to type.
              // A red sign (NS, CW, NP) has none either (field report 03/01/2027).
              // The allowance left from the code before is cleared: it is not the time on a No Parking sign.
              if (redSignOfCode(code)) return update(redSignOfCode(r.code) ? { code } : { code, limitMinutes: Number.NaN });
              const mins = isPermitZoneCode(code) ? 1440 : minutesFromCode(code);
              update(mins ? { code, limitMinutes: mins } : { code });
            }} />
        </div>
        ${redSign?.sign === 'no_parking'
          ? html`<div>
              <label class="field-label" for="limit-${r.id}">Time on sign (min)</label>
              <input id="limit-${r.id}" class="field" type="number" inputmode="numeric" min="1" max="60" placeholder="2" data-testid="red-sign-minutes"
                .value=${Number.isFinite(r.limitMinutes) ? String(r.limitMinutes) : ''}
                @input=${(e: Event) => { const v = (e.target as HTMLInputElement).value.trim(); update({ limitMinutes: v ? Math.round(Number(v)) : Number.NaN }); }} />
            </div>`
          : redSign
          ? html`<div>
              <p class="field-label">Allowance</p>
              <p class="min-h-12 text-sm text-neutral-800" data-testid="allowance-red-sign">${redSign.label} · no time allowance.</p>
            </div>`
          : isPermitZoneCode(r.code)
          ? html`<div>
              <p class="field-label">Allowance</p>
              <p class="min-h-12 text-sm text-neutral-800" data-testid="allowance-permit-zone">Permit zone · no timer. A vehicle with no permit for the area is checked for 728.</p>
            </div>`
          : minutesFromCode(r.code) === r.limitMinutes && !allowanceOpen.has(r.id)
          // Owner 11/12/2026: the allowance follows the sign code (2P = 120 min); typed only when the code does not give it.
          ? html`<div>
              <p class="field-label">Allowance</p>
              <p class="flex min-h-12 items-center justify-between gap-2 text-neutral-800" data-testid="allowance-from-code">${r.limitMinutes} min
                <button type="button" class="link text-sm" @click=${() => set(() => allowanceOpen.add(r.id))}>Change</button></p>
            </div>`
          : html`<div>
              <label class="field-label" for="limit-${r.id}">Allowance (min) <span class="text-neutral-600" aria-hidden="true">*</span></label>
              <input id="limit-${r.id}" class="field" type="number" inputmode="numeric" min="1" max="1440" .value=${String(r.limitMinutes)}
                @input=${(e: Event) => update({ limitMinutes: Math.round(Number((e.target as HTMLInputElement).value)) })} />
            </div>`}
      </div>
      <fieldset class="mt-3">
        <legend class="field-label">Days</legend>
        <div class="flex flex-wrap gap-2">
          ${DAYS.map(({ d, label }) => {
            const on = r.days.includes(d);
            return html`<button type="button" aria-pressed=${on ? 'true' : 'false'}
              class="chip-button"
              @click=${() => update({ days: on ? r.days.filter((x) => x !== d) : [...r.days, d] })}>${label}</button>`;
          })}
        </div>
      </fieldset>
      <label class="mt-3 flex items-center gap-3 text-sm text-neutral-800">
        <input type="checkbox" class="h-5 w-5 accent-primary" .checked=${r.allDay} @change=${(e: Event) => update({ allDay: (e.target as HTMLInputElement).checked })} />
        Applies at all times on these days
      </label>
      ${r.allDay
        ? nothing
        : html`<div class="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label class="field-label" for="start-${r.id}">From</label>
              <input id="start-${r.id}" class="field" type="time" .value=${r.startTime} @input=${(e: Event) => update({ startTime: (e.target as HTMLInputElement).value })} />
            </div>
            <div>
              <label class="field-label" for="end-${r.id}">To</label>
              <input id="end-${r.id}" class="field" type="time" .value=${r.endTime === '24:00' ? '23:59' : r.endTime} @input=${(e: Event) => update({ endTime: (e.target as HTMLInputElement).value })} />
            </div>
          </div>`}
      <div class="mt-3 grid grid-cols-2 gap-3">
        ${redSign ? nothing : html`<div>
          <label class="field-label" for="grace-${r.id}">Grace (min)</label>
          <input id="grace-${r.id}" class="field" type="number" inputmode="numeric" min="0" max="120" .value=${String(r.graceMinutes)}
            @input=${(e: Event) => update({ graceMinutes: Math.round(Number((e.target as HTMLInputElement).value)) })} />
        </div>
        <div>
          <label class="field-label" for="space-${r.id}">Space type</label>
          <select id="space-${r.id}" class="field" data-testid="space-type" .value=${spaceTypeOf(r)}
            @change=${(e: Event) => update({ spaceType: (e.target as HTMLSelectElement).value as SpaceType })}>
            ${(Object.keys(SPACE_TYPE_LABEL) as SpaceType[]).map((k) => html`<option value=${k} ?selected=${spaceTypeOf(r) === k}>${SPACE_TYPE_LABEL[k]}</option>`)}
          </select>
        </div>`}
        <div>
          <label class="field-label" for="desc-${r.id}">Notes</label>
          <input id="desc-${r.id}" class="field" .value=${r.description} placeholder="e.g. Permit zone 12 excepted" maxlength="120"
            @input=${(e: Event) => update({ description: (e.target as HTMLInputElement).value })} />
        </div>
      </div>
      ${redSign ? nothing : paidWith(l, r, update)}
      ${redSign ? html`<p class="mt-2 text-xs text-neutral-800" data-testid="red-sign-effect">Saved under Signs without a time limit, on the whole kerb: ${signEffect(signOfRedRow(r)!)}.</p>` : nothing}
      <p class="mt-2 text-xs text-neutral-600">${describeRestriction(r)}${!redSign && r.graceMinutes ? ` · +${r.graceMinutes}m grace` : ''}${paidByLabel(r.paidBy) ? ` · paid with ${paidByLabel(r.paidBy)}` : ''}</p>
      ${err(`r-${r.id}`)}
    </div>`;
  };

  /* Where a sign for part of the kerb starts and ends (design approved 27/12/2026). */
  let geoOn = false;
  let geoUnsub: (() => void) | null = null;
  const watchGps = () => {
    if (geoOn) return;
    geoOn = true;
    geoUnsub = geo.subscribe(() => { if (mounted) app.update(); });
    geo.start();
  };
  let mounted = false;
  const maps = new Map<number, ReturnType<typeof sectionMap>>();
  /** The end whose position was not good enough, by sign. */
  const refused = new Map<string, string>();
  const placedBy = () => { const officer = officerNumber(app.settings.officerNumber); return { at: Date.now(), ...(officer ? { officer } : {}) }; };

  const sectionEditor = (l: TimedList, c: UntimedControl, i: number, update: (patch: Partial<UntimedControl>) => void): TemplateResult => {
    const s: KerbSection = c.section ?? {};
    const put = (section: KerbSection) => update({ extent: 'part', section });
    const here = geo.bestRecent();
    const line = segmentPoints(l.segment);
    const record = (k: 'a' | 'b') => {
      const fix = siteFix(geo.bestRecent(), Date.now());
      if (!fix) {
        refused.set(`${i}-${k}`, geo.state.status === 'fix' && here ? `GPS is ±${Math.round(here.accuracy)} m.` : 'No GPS position yet.');
        app.update();
        return;
      }
      refused.delete(`${i}-${k}`);
      put({ ...s, [k]: { lat: fix.latitude, lng: fix.longitude, accuracy: Math.round(fix.accuracy * 10) / 10, source: 'site', ...placedBy() } });
    };
    const place = () => {
      const next = endsToPlace(s, line, here ? { lat: here.latitude, lng: here.longitude } : null, placedBy());
      if (next) put(next);
      else app.toast('No position for this kerb yet: wait for GPS.', 'warn');
    };
    const card = (k: 'a' | 'b', name: string, action: string) => {
      const p = s[k];
      const no = refused.get(`${i}-${k}`);
      return html`<div class="rounded-md border border-neutral-300 bg-surface p-3" data-testid=${`section-${k}`}>
        <div class="flex items-center justify-between gap-2"><p class="font-semibold">${k.toUpperCase()} · ${name}</p>
          ${p ? html`<span class="inline-flex items-center gap-1 text-sm font-semibold text-active-strong">${icon('check', 'h-4 w-4')} ±${Math.round(sectionAccuracy(p))} m</span>` : nothing}</div>
        <p class="text-sm text-neutral-600">${p ? pointOrigin(p) : 'Not set'}</p>
        ${no ? html`<p class="mt-1 text-sm font-semibold text-alert-strong" role="alert">${no} Not recorded.</p>` : nothing}
        <button type="button" class="${p || k === 'b' ? 'btn-secondary' : 'btn-primary'} mt-2 w-full" data-testid=${`section-${k}-here`} @click=${() => record(k)}>${p ? `${action} instead` : action}</button>
      </div>`;
    };
    if (!maps.has(i)) maps.set(i, sectionMap(() => app.update()));
    return html`<div class="mt-3 grid gap-3" data-testid="section-editor">
      ${s.a || s.b ? maps.get(i)!.render({ section: s, line, fix: here, name: sectionPlaceName(c), testId: 'section-map',
        move: (k, p) => put({ ...s, [k]: { lat: p.lat, lng: p.lng, source: 'map', ...placedBy() } }) }) : nothing}
      ${card('a', 'Starts', 'Starts here')}
      ${card('b', 'Ends', 'Ends here')}
      ${s.a && s.b ? nothing : html`<button type="button" class="btn-secondary w-full" data-testid="section-place" @click=${place}>${s.a || s.b ? 'Place the other end on the map' : 'Place both on the map'}</button>`}
      <div><label class="field-label" for="section-label-${i}">Label (optional)</label>
        <input id="section-label-${i}" class="field" maxlength="80" placeholder="Address, bay or landmark" data-testid="section-label" .value=${s.label ?? ''} @input=${(e: Event) => put({ ...s, label: (e.target as HTMLInputElement).value })} /></div>
      <p class="text-xs text-neutral-600">Above ±${SITE_ACCURACY_M} m the position is not taken: wait for GPS, or place the pin on the map.</p>
    </div>`;
  };

  /** A sign without a time limit (design approved 27/12/2026): Clearway, No Stopping, No Parking or another type. */
  const signEditor = (l: TimedList, c: UntimedControl, i: number): TemplateResult => {
    const put = (next: UntimedControl) => set(() => { l.untimedControls = (l.untimedControls ?? []).map((x, n) => (n === i ? next : x)); });
    const update = (patch: Partial<UntimedControl>) => put({ ...c, ...patch });
    const other = !redSignOf(c.control);
    return html`<div class="rounded-md border ${errors[`s-${i}`] ? 'border-2 border-alert-strong' : 'border-neutral-300'} bg-neutral-50 p-3" data-testid="sign-editor">
      <div class="mb-2 flex items-center justify-between">
        <p class="field-label mb-0">Sign</p>
        <button type="button" class="btn-ghost min-h-11 px-2 py-1 text-sm" data-testid="sign-remove" @click=${() => set(() => (l.untimedControls = (l.untimedControls ?? []).filter((_, n) => n !== i), refused.clear()))}>${icon('trash', 'h-4 w-4')} Remove</button>
      </div>
      <div class="flex flex-wrap gap-2" role="group" aria-label="Sign">
        ${RED_SIGNS.map((s) => toggleChip(`${s.code} ${s.label}`, c.control === s.sign, () => put(withControl(c, s.sign)), `sign-${s.code}`))}
        ${toggleChip('Other', other, () => { if (!other) { watchGps(); put({ ...withControl(c, 'loading_zone'), extent: 'part' }); } }, 'sign-other')}
      </div>
      ${other
        ? html`<select class="field mt-2" aria-label="Other sign" data-testid="sign-other-type" @change=${(e: Event) => put(withControl(c, (e.target as HTMLSelectElement).value as UntimedControl['control']))}>
            ${c.control in OTHER_SIGNS ? nothing : html`<option value=${c.control} selected>${c.label}</option>`}
            ${Object.entries(OTHER_SIGNS).map(([k, label]) => html`<option value=${k} ?selected=${c.control === k}>${label}</option>`)}
          </select>`
        : nothing}
      <fieldset class="mt-3">
        <legend class="field-label">Days</legend>
        <div class="flex flex-wrap gap-2">${DAYS.map(({ d, label }) => toggleChip(label, c.days.includes(d), () => update({ days: c.days.includes(d) ? c.days.filter((x) => x !== d) : [...c.days, d] })))}</div>
      </fieldset>
      <label class="mt-3 flex items-center gap-3 text-sm text-neutral-800">
        <input type="checkbox" class="h-5 w-5 accent-primary" data-testid="sign-all-day" .checked=${c.allDay}
          @change=${(e: Event) => { const allDay = (e.target as HTMLInputElement).checked; update({ allDay, ...(allDay || c.endTime !== '24:00' ? {} : { startTime: '07:00', endTime: '09:30' }) }); }} />
        Applies at all times on these days
      </label>
      ${c.allDay ? nothing : html`<div class="mt-3 grid grid-cols-2 gap-3">
        <div><label class="field-label" for="sign-start-${i}">From</label>
          <input id="sign-start-${i}" class="field" type="time" .value=${c.startTime} @input=${(e: Event) => update({ startTime: (e.target as HTMLInputElement).value })} /></div>
        <div><label class="field-label" for="sign-end-${i}">To</label>
          <input id="sign-end-${i}" class="field" type="time" .value=${c.endTime === '24:00' ? '23:59' : c.endTime} @input=${(e: Event) => update({ endTime: (e.target as HTMLInputElement).value })} /></div>
      </div>`}
      <p class="field-label mt-3">Applies to</p>
        <div class="flex flex-wrap gap-2" role="group" aria-label="Applies to">
          ${toggleChip('Whole kerb', c.extent === 'whole', () => update({ extent: 'whole' }), 'sign-whole')}
          ${toggleChip('Part of kerb', c.extent !== 'whole', () => { watchGps(); update({ extent: 'part' }); }, 'sign-part')}
        </div>
        <p class="mt-1 text-xs text-neutral-600" data-testid="sign-effect">${signEffect(c)}.</p>
      ${c.extent === 'whole' ? nothing : sectionEditor(l, c, i, update)}
      <div class="mt-3 grid ${hasSignMinutes(c.control, c.extent) ? 'grid-cols-2' : ''} gap-3">
        ${hasSignMinutes(c.control, c.extent) ? html`<div><label class="field-label" for="sign-min-${i}">Time on the sign (min)</label>
          <input id="sign-min-${i}" class="field" type="number" inputmode="numeric" min="1" max=${c.control === 'no_parking' ? 60 : 1440} placeholder=${c.control === 'no_parking' ? '2' : ''} data-testid="sign-minutes" .value=${c.signMinutes === undefined ? '' : String(c.signMinutes)}
            @input=${(e: Event) => { const v = (e.target as HTMLInputElement).value; const { signMinutes: _, ...rest } = c; put(v ? { ...rest, signMinutes: Number(v) } : rest); }} /></div>` : nothing}
        <div><label class="field-label" for="sign-notes-${i}">Notes</label>
          <input id="sign-notes-${i}" class="field" maxlength="120" .value=${c.description ?? ''} @input=${(e: Event) => update({ description: (e.target as HTMLInputElement).value })} /></div>
      </div>
      ${err(`s-${i}`)}
    </div>`;
  };

  const signsSection = (l: TimedList): TemplateResult => html`<section class="card mt-4 grid gap-3" data-testid="signs-section">
    <h2 class="section-title">Signs without a time limit</h2>
    ${(l.untimedControls ?? []).map((c, i) => (c.control === 'permit_zone' ? nothing : signEditor(l, c, i)))}
    <button type="button" class="btn-secondary" data-testid="add-sign" @click=${() => set(() => (l.untimedControls = [...(l.untimedControls ?? []), newSign()]))}>${icon('plus')} Add sign</button>
  </section>`;

  /**
   * Owner 11/12/2026: "Permit zone at all other times" is one tick; the periods are worked out from
   * the restrictions (the week minus their hours) and shown, nothing to type.
   */
  const pzOtherBox = (l: TimedList): TemplateResult => {
    const pz = (l.untimedControls ?? []).filter((c) => c.control === 'permit_zone');
    const on = pz.length > 0;
    const worked = on && (pzOtherTouched || pz.every(isAllOtherTimes));
    const hours = (c: (typeof pz)[number]) => `${summariseDays(c.days)} ${c.allDay ? 'all day' : `${c.startTime}–${c.endTime}`}`;
    const text = worked ? allOtherTimesText(l.noTimedRestrictions ? [] : l.restrictions) : pz.map(hours).join(' · ');
    return html`<div class="rounded-md border border-neutral-300 bg-neutral-50 p-3">
      <label class="flex items-center gap-3 text-sm font-semibold text-neutral-800">
        <input type="checkbox" class="h-5 w-5 accent-primary" data-testid="pz-other-times" .checked=${on}
          @change=${(e: Event) => set(() => {
            pzOtherTouched = true;
            const rest = (l.untimedControls ?? []).filter((c) => c.control !== 'permit_zone');
            const next = (e.target as HTMLInputElement).checked ? [...rest, ...allOtherTimes(l.noTimedRestrictions ? [] : l.restrictions)] : rest;
            if (next.length) l.untimedControls = next;
            else delete l.untimedControls;
          })} />
        Permit zone at all other times
      </label>
      ${on ? html`<p class="mt-1 text-xs text-neutral-600" data-testid="pz-other-hours">${text ? `PZ ${text}` : 'No other times: restrictions cover the week.'}</p>` : nothing}
    </div>`;
  };

  /* Paid parking: numbers on the segment, meters, and which numbers pay for each restriction. */

  /** Toggle chip, as for days. */
  const toggleChip = (label: string, on: boolean, onClick: () => void, testId?: string) =>
    html`<button type="button" aria-pressed=${on ? 'true' : 'false'} data-testid=${testId ?? nothing}
      class="chip-button"
      @click=${onClick}>${label}</button>`;

  const toggle = (xs: string[], x: string) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

  /** The segment's payment numbers that can be tied to a restriction or meter. */
  const payNumbers = (pay: PaymentAreas | undefined) => [
    ...(pay?.easyPark ?? []).filter(Boolean).map((v) => ({ kind: 'easyPark' as const, v, label: `EasyPark ${v}` })),
    ...[...new Set((pay?.payStay ?? []).map((p) => p.zone).filter(Boolean))].map((v) => ({ kind: 'payStay' as const, v, label: `PayStay ${v}` })),
  ];

  /** "Paid with" on a restriction: which of the segment's EasyPark areas and PayStay zones pay for it. */
  const paidWith = (l: TimedList, r: TimedRestriction, update: (patch: Partial<TimedRestriction>) => void): TemplateResult | typeof nothing => {
    const numbers = payNumbers(l.payment);
    if (!numbers.length) return nothing;
    const paid: PaidBy = r.paidBy ?? { easyPark: [], payStay: [] };
    return html`<fieldset class="mt-3">
      <legend class="field-label">Paid with</legend>
      <div class="flex flex-wrap gap-2">
        ${numbers.map((n) =>
          toggleChip(n.label, paid[n.kind].includes(n.v), () => update({ paidBy: { ...paid, [n.kind]: toggle(paid[n.kind], n.v) } }), `paid-${r.id}-${n.v}`),
        )}
      </div>
      <p class="mt-1 text-xs text-neutral-600">Choose the numbers that pay for this restriction. None chosen: not tied to a payment number.</p>
    </fieldset>`;
  };

  /** Editing a payment number carries its links on restrictions and meters with it. */
  const renameNumber = (l: TimedList, kind: 'easyPark' | 'payStay', from: string, to: string) => {
    if (from === to || !from) return;
    const swap = (xs: string[]) => (xs.includes(from) ? [...new Set(xs.map((x) => (x === from ? to : x)).filter(Boolean))] : xs);
    const moved = <T extends { paidBy?: PaidBy }>(r: T): T => (r.paidBy ? { ...r, paidBy: { ...r.paidBy, [kind]: swap(r.paidBy[kind]) } } : r);
    l.restrictions = l.restrictions.map(moved);
    if (l.untimedControls) l.untimedControls = l.untimedControls.map(moved);
    for (const m of l.payment?.meters ?? []) m[kind] = swap(m[kind]);
  };

  /**
   * Owner 09/12/2026: EasyPark and PayStay side by side, each shown with its own logo. The tick box
   * keeps the provider's full name for screen readers and tests (#easyPark, #payStay).
   */
  const providerPick = (id: 'easyPark' | 'payStay', name: string, on: boolean, onChange: () => void) => html`<label
      class="flex min-h-14 cursor-pointer items-center gap-2 rounded-md border-2 bg-sign-face px-2 py-1.5 ${on ? 'border-primary' : 'border-neutral-300'}" data-testid=${`provider-${id}`}>
      <input id=${id} type="checkbox" class="h-5 w-5 flex-none accent-primary" aria-label=${name} .checked=${on} @change=${onChange}>
      <img src=${`${import.meta.env.BASE_URL}brand/${id.toLowerCase()}.png`} alt=${name} class="h-6 min-w-0 max-w-full object-contain object-left" draggable="false" />
    </label>`;

  const paymentFields = (l: TimedList): TemplateResult => {
    const pay = (l.payment ??= { easyPark: [], payStay: [] });
    const meters = (pay.meters ??= []);
    const numbers = payNumbers(pay);
    return html`<section class="card mt-4 grid gap-3">
      <h2 class="section-title">Paid parking (optional)</h2>
      ${text({ id: 'parkingArea', label: 'Parking area number', value: pay.parkingArea ?? '', placeholder: 'e.g. 637 (one per segment)', maxlength: 12, onInput: (v) => { pay.parkingArea = v.trim(); } })}
      <p class="-mt-2 text-xs text-neutral-600">A bay's kerb sign is this number followed by the bay number (637 + bay 58 = 63758); search accepts either.</p>
      <div class="grid grid-cols-2 gap-3" role="group" aria-label="Pay providers" data-testid="pay-providers">
        ${providerPick('easyPark', 'EasyPark', !!pay.easyPark.length, () => set(() => { pay.easyPark = pay.easyPark.length ? [] : ['']; }))}
        ${providerPick('payStay', 'PayStay', !!pay.payStay.length, () => set(() => { pay.payStay = pay.payStay.length ? [] : [{ zone: '' }]; }))}
      </div>
      ${pay.easyPark.map((entry, i) => html`<div class="grid grid-cols-[1fr_auto] items-end gap-2">
        ${text({ id: `easyPark-${i}`, label: 'EasyPark AreaNumber', value: entry, required: true, onInput: (v) => set(() => { renameNumber(l, 'easyPark', pay.easyPark[i]!, v.trim()); pay.easyPark[i] = v.trim(); }) })}
        <button type="button" class="btn-secondary" @click=${() => set(() => pay.easyPark.splice(i, 1))}>Remove</button>
      </div>`)}
      ${pay.easyPark.length ? html`<button type="button" class="btn-secondary" @click=${() => set(() => pay.easyPark.push(''))}>Add EasyPark area</button>` : nothing}
      ${pay.payStay.map((entry, i) => html`<div class="grid grid-cols-[1fr_auto] items-end gap-2">
        ${text({ id: `payStayzone-${i}`, label: 'PayStay ParkingZone', value: entry.zone, required: true, placeholder: 'e.g. 3388… (one per side)', onInput: (v) => set(() => { renameNumber(l, 'payStay', entry.zone, v.trim()); entry.zone = v.trim(); }) })}
        <button type="button" class="btn-secondary" @click=${() => set(() => pay.payStay.splice(i, 1))}>Remove</button>
      </div>`)}
      ${pay.payStay.length ? html`<button type="button" class="btn-secondary" @click=${() => set(() => pay.payStay.push({ zone: '' }))}>Add PayStay zone</button>` : nothing}
      <h3 class="mt-2 text-sm font-semibold text-neutral-800">Meters</h3>
      ${meters.map((m, i) => html`<div class="grid gap-2 rounded-md border border-neutral-300 bg-surface-sunken p-3">
        <div class="grid grid-cols-[1fr_auto] items-end gap-2">
          ${text({ id: `meter-${i}`, label: 'Meter ID', value: m.id, required: true, placeholder: 'e.g. GLP1', maxlength: 24, onInput: (v) => { m.id = v.trim(); } })}
          <button type="button" class="btn-secondary" @click=${() => set(() => meters.splice(i, 1))}>Remove</button>
        </div>
        <p class="field-label">Pays for</p>
        <div class="flex flex-wrap gap-2">
          ${toggleChip('Whole segment', !m.easyPark.length && !m.payStay.length, () => set(() => { m.easyPark = []; m.payStay = []; }), `meter-${i}-segment`)}
          ${numbers.map((n) => toggleChip(n.label, m[n.kind].includes(n.v), () => set(() => { m[n.kind] = toggle(m[n.kind], n.v); }), `meter-${i}-${n.v}`))}
        </div>
      </div>`)}
      <button type="button" class="btn-secondary" data-testid="add-meter" @click=${() => set(() => meters.push({ id: '', easyPark: [], payStay: [] }))}>${icon('plus')} Add meter</button>
      <p class="text-xs text-neutral-600">A meter pays for the whole segment${pay.parkingArea ? ` and parking area ${pay.parkingArea}` : ' (and its parking area)'}, or for the EasyPark areas and PayStay zones chosen; one meter can serve several. Tie each restriction to its numbers under <em>Paid with</em> below.</p>
      ${err('payment')}
    </section>`;
  };

  const segmentFields = (segment: StreetSegment, extra?: TemplateResult) => {
    const seg = (patch: Partial<StreetSegment>) => set(() => Object.assign(segment, patch));
    return html`      <section class="card mt-4 grid gap-3">
        <h2 class="section-title">Street segment</h2>
        ${text({ id: 'street', label: 'Street / segment name', value: segment.street, onInput: (v) => seg({ street: v }), placeholder: 'e.g. Smith Street', required: true, errKey: 'street' })}
        <div class="grid grid-cols-2 gap-3">
          ${text({ id: 'from', label: 'Between', value: segment.fromStreet, onInput: (v) => seg({ fromStreet: v }), placeholder: 'Cross street', required: true, errKey: 'fromStreet' })}
          ${text({ id: 'to', label: 'And', value: segment.toStreet, onInput: (v) => seg({ toStreet: v }), placeholder: 'Cross street', required: true, errKey: 'toStreet' })}
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="field-label" for="side">Side</label>
            <select id="side" class="field" @change=${(e: Event) => seg({ side: (e.target as HTMLSelectElement).value as StreetSide })}>
              ${SIDES.map((s) => html`<option value=${s.value} ?selected=${segment.side === s.value}>${s.label}</option>`)}
            </select>
          </div>
          ${text({ id: 'suburb', label: 'Suburb', value: segment.suburb, onInput: (v) => seg({ suburb: v }), placeholder: 'Optional' })}
        </div>
        ${extra}
      </section>`;
  };

  const permitZoneFields = () => {
    if (list?.type !== 'permit_zone') return nothing;
    const l = list;
    return html`${segmentFields(l.segment)}
      <section class="card mt-4 grid gap-3">
        <h2 class="section-title">Residential permit area</h2>
        ${text({ id: 'councilCode', label: 'Council code', value: l.councilCode, onInput: (v) => (l.councilCode = v), placeholder: 'e.g. copp', required: true, errKey: 'councilCode', maxlength: 8 })}
        ${text({ id: 'rpa', label: 'Residential parking area (RPA)', value: l.rpa, onInput: (v) => (l.rpa = v), placeholder: 'e.g. 7 or 4B', required: true, errKey: 'rpa' })}
      </section>`;
  };

  const timedFields = (): TemplateResult => {
    if (list?.type !== 'timed') return html``;
    const l = list;
    const seg = (patch: Partial<typeof l.segment>) => set(() => (l.segment = { ...l.segment, ...patch }));
    const flag = (id: string, label: string, hint: string, on: boolean, change: (v: boolean) => void) => html`
      <label class="flex min-h-12 items-start gap-3 rounded-md border border-neutral-300 bg-surface-sunken px-3 py-2">
        <input type="checkbox" class="mt-0.5 h-5 w-5 flex-none accent-primary" data-testid=${id} .checked=${on}
          @change=${(e: Event) => set(() => change((e.target as HTMLInputElement).checked))} />
        <span class="grid gap-0.5"><span class="font-medium">${label}</span><span class="text-xs text-neutral-600">${hint}</span></span>
      </label>`;
    return html`
      <section class="card mt-4 grid gap-3" data-testid="segment-restriction-flags">
        <h2 class="section-title">Restrictions on this segment</h2>
        ${flag('no-timed-restrictions', 'No timed restrictions', 'No time-limited parking here. Scans are kept in history and coverage, and no overstay is flagged.', !!l.noTimedRestrictions, (v) => (l.noTimedRestrictions = v || undefined))}
        ${flag('no-permit-restrictions', 'No residential permit restrictions', 'No residential permit area here. Residential permits do not exempt, and no allow list is linked.', !!l.noPermitRestrictions, (v) => (l.noPermitRestrictions = v || undefined))}
      </section>

      <section class="card mt-4 grid gap-3">
        <h2 class="section-title">Enforcement area</h2>
        <div class="grid grid-cols-[2fr_3fr] gap-3">
          ${text({ id: 'patrolZone', label: 'Patrol zone no.', value: l.patrolZone ?? '', placeholder: 'e.g. 9', list: 'known-zones', maxlength: 24,
            onInput: (v) => set(() => {
              l.patrolZone = v;
              // A zone already in use brings its operational name with it.
              const known = knownZoneNames.get(v.trim());
              if (known && !l.patrolZoneName?.trim()) l.patrolZoneName = known;
            }) })}
          ${text({ id: 'patrolZoneName', label: 'Zone name', value: l.patrolZoneName ?? '', onInput: (v) => set(() => (l.patrolZoneName = v)), placeholder: 'e.g. Flagstaff', list: 'known-zone-names', maxlength: 48 })}
        </div>
        ${l.noPermitRestrictions
          ? html`<p class="text-sm text-neutral-600" data-testid="rpa-none">Residential permit area: none (no residential permit restrictions).</p>`
          : text({ id: 'rpa', label: 'Residential permit area (RPA)', value: l.rpa ?? '', onInput: (v) => set(() => (l.rpa = v)), placeholder: 'Optional', list: 'known-rpas', maxlength: 24 })}
        <p class="text-xs text-neutral-600">Patrol zone: the internal enforcement area number and its day-to-day name. Home groups timed lists by zone, then road, and search finds them by zone, RPA, parking area or bay sign, EasyPark, PayStay and meter ID.</p>
        <datalist id="known-zones">${knownZones.map((z) => html`<option value=${z}>${knownZoneNames.get(z) ?? ''}</option>`)}</datalist>
        <datalist id="known-zone-names">${[...new Set(knownZoneNames.values())].map((n) => html`<option value=${n}></option>`)}</datalist>
        <datalist id="known-rpas">${knownRpas.map((r) => html`<option value=${r}></option>`)}</datalist>
      </section>
      ${segmentFields(l.segment, html`
        <p class="text-xs text-neutral-600">Part of the side (optional), where the signs change part way along: from and to a bay, an address or a cross street.</p>
        <div class="grid grid-cols-2 gap-3">
          ${text({ id: 'subFrom', label: 'Part from', value: l.segment.subFrom ?? '', onInput: (v) => seg({ subFrom: v }), placeholder: 'e.g. Bay 58' })}
          ${text({ id: 'subTo', label: 'Part to', value: l.segment.subTo ?? '', onInput: (v) => seg({ subTo: v }), placeholder: 'e.g. Bay 72' })}
        </div>
        <div class="grid grid-cols-2 gap-3">
          ${text({ id: 'bays', label: 'Bays', value: bayDraft ?? formatBays(l.bays, true), placeholder: 'e.g. 58-72;80', errKey: 'bays',
            onInput: (v) => { bayDraft = v; } })}
          ${text({ id: 'roadSegmentId', label: 'Road segment ID', value: l.roadSegmentId ?? '', onInput: (v) => set(() => (l.roadSegmentId = v)), placeholder: 'Optional', maxlength: 24 })}
        </div>
      `)}

${allowsPaidParking(l, policy) ? paymentFields(l) : nothing}
      <section class="card mt-4 grid gap-3">
        <h2 class="section-title">Parking restrictions</h2>
        ${l.noTimedRestrictions
          ? html`<p class="text-sm text-neutral-600" data-testid="restrictions-none">No timed restrictions on this segment.${l.restrictions.length ? ' The restrictions entered are removed when you save.' : ''}</p>`
          : html`${l.restrictions.map((r, i) => restrictionEditor(r, i))}
            ${err('restrictions')}
            <button type="button" class="btn-secondary" @click=${() => set(() => (l.restrictions = [...l.restrictions, newRestriction()]))}>
              ${icon('plus')} Add restriction
            </button>`}
        ${pzOtherBox(l)}
      </section>
      ${signsSection(l)}

      ${l.noPermitRestrictions ? nothing : html`<section class="card mt-4">
        <h2 class="section-title">Linked allow lists (residential permits)</h2>
        ${allowLists.length === 0
          ? html`<p class="text-sm text-neutral-600">No allow lists saved yet. Create one (e.g. resident permits), then link it here.</p>`
          : html`<ul class="grid gap-2">
              ${allowLists.map((a) => {
                const on = l.allowListIds.includes(a.id);
                return html`<li>
                  <label class="flex min-h-12 items-center gap-3 rounded-md border border-neutral-300 bg-surface-sunken px-3">
                    <input type="checkbox" class="h-5 w-5 accent-primary" .checked=${on}
                      @change=${(e: Event) => set(() => {
                        const c = (e.target as HTMLInputElement).checked;
                        l.allowListIds = c ? [...l.allowListIds, a.id] : l.allowListIds.filter((x) => x !== a.id);
                      })} />
                    <span class="flex-1">${a.name}</span>
                    <span class="text-sm text-neutral-600">${a.entries.length} plates</span>
                  </label>
                </li>`;
              })}
            </ul>`}
      </section>`}
    `;
  };

  /* ───────────────────────────── Allow list ───────────────────────────── */

  const addAllowEntry = () => {
    if (list?.type !== 'allow') return;
    const plate = normalisePlate(allowDraft.plate);
    if (!isValidPlate(plate)) {
      errors = { ...errors, allowPlate: 'Enter a valid plate (1–10 letters/numbers).' };
      app.update();
      return;
    }
    const key = plateKey(plate);
    if (list.entries.some((e) => plateKey(e.plate) === key)) {
      errors = { ...errors, allowPlate: `${plate} is already on this list.` };
      app.update();
      return;
    }
    // Permit structure (schemas/civicmaps-parking-permit.v1.schema.json): the permit number is
    // authoritative and gives the types; dates, address, council and vehicle details are required.
    const d = allowDraft;
    const permitNo = d.permitNo.trim().toUpperCase();
    const parts = parsePermitNumber(permitNo);
    const problems = [
      !parts ? 'permit number like RPA-2026-0789, RSP-2026-0790/1 or RPA/COMB/FS-2026-0791' : '',
      !d.validFrom || !d.validTo ? 'valid from and valid to' : d.validTo < d.validFrom ? 'valid to on or after valid from' : '',
      !d.council.trim() ? 'council (e.g. com)' : '',
      !d.streetNumber.trim() || !d.street.trim() ? 'street number and street' : '',
      parts?.types.includes('RPA') && !d.rpa.trim() ? 'parking area (RPA permit)' : '',
      !vehicleComplete(d.vehicle) ? 'registration type, make, type and colour' : '',
    ].filter(Boolean);
    if (problems.length) {
      errors = { ...errors, allowPlate: `Needed: ${problems.join('; ')}.` };
      app.update();
      return;
    }
    const entry: AllowEntry = {
      id: uid(),
      plate,
      key,
      label: d.label.trim(),
      permitNo,
      validFrom: d.validFrom,
      validTo: d.validTo,
      addedAt: Date.now(),
      permitTypes: parts!.types,
      council: { code: d.council.trim().toLowerCase(), ...(d.linkingId.trim() ? { linkingId: d.linkingId.trim() } : {}) },
      address: { streetNumber: d.streetNumber.trim(), street: d.street.trim() },
    };
    Object.assign(entry, compactVehicle(d.vehicle));
    if (d.rpa.trim()) entry.rpa = d.rpa.trim().toUpperCase();
    // RSP / RP apply on the registered address's street.
    if (parts!.types.some((t) => t === 'RSP' || t === 'RP')) entry.streets = [d.street.trim()];
    const l = list;
    set(() => {
      l.entries = [entry, ...l.entries];
      allowDraft = emptyAllowDraft();
      delete errors.allowPlate;
    });
    document.getElementById('allow-plate')?.focus();
  };

  const importBulk = () => {
    if (list?.type !== 'allow') return;
    const l = list;
    let added = 0;
    let skipped = 0;
    const existing = new Set(l.entries.map((e) => e.key));
    const fresh: AllowEntry[] = [];
    for (const line of bulkText.split(/\r?\n/)) {
      const [rawPlate = '', label = '', permitNo = ''] = line.split(/[,\t;]/).map((s) => s.trim());
      const plate = normalisePlate(rawPlate);
      if (!plate) continue;
      const key = plateKey(plate);
      if (!isValidPlate(plate) || existing.has(key)) {
        skipped++;
        continue;
      }
      existing.add(key);
      fresh.push({ id: uid(), plate, key, label, permitNo, validFrom: '', validTo: '', addedAt: Date.now() });
      added++;
    }
    set(() => {
      l.entries = [...fresh, ...l.entries];
      bulkText = '';
      showBulk = false;
    });
    app.toast(`Added ${added} plate${added === 1 ? '' : 's'}${skipped ? `, ${skipped} skipped` : ''}.`, added ? 'success' : 'warn');
  };

  const allowFields = (): TemplateResult => {
    if (list?.type !== 'allow') return html``;
    const l = list;
    return html`<section class="card mt-4 grid gap-3">
      <h2 class="section-title">Add plate</h2>
      <form class="grid gap-3" @submit=${(e: Event) => { e.preventDefault(); addAllowEntry(); }}>
        <div>
          <label class="field-label" for="allow-plate">Number plate <span class="text-neutral-600" aria-hidden="true">*</span></label>
          <input id="allow-plate" class="${fieldCls('allowPlate')} font-plate text-xl tracking-widest uppercase" .value=${allowDraft.plate} autocapitalize="characters" autocomplete="off" maxlength="12" placeholder="ABC123"
            @input=${(e: Event) => (allowDraft.plate = (e.target as HTMLInputElement).value.toUpperCase())} />
          ${err('allowPlate')}
        </div>
        <div class="grid grid-cols-2 gap-3">
          ${text({ id: 'allow-permit', label: 'Permit number', value: allowDraft.permitNo, onInput: (v) => (allowDraft.permitNo = v), placeholder: 'RPA-2026-0789', autocap: 'characters', required: true })}
          ${text({ id: 'allow-council', label: 'Council', value: allowDraft.council, onInput: (v) => (allowDraft.council = v), placeholder: 'e.g. com', required: true, maxlength: 8 })}
        </div>
        <p class="-mt-1 text-xs text-neutral-600">Types from the number: RPA (residential parking area), RSP (residential street permit), RP (resident permit, in front of the address), FS (foreshore); a combination lists each with COMB, e.g. RPA/COMB/FS.</p>
        <div class="grid grid-cols-2 gap-3">
          ${text({ id: 'allow-from', label: 'Valid from', type: 'date', value: allowDraft.validFrom, onInput: (v) => (allowDraft.validFrom = v), required: true })}
          ${text({ id: 'allow-to', label: 'Valid to', type: 'date', value: allowDraft.validTo, onInput: (v) => (allowDraft.validTo = v), required: true })}
        </div>
        <p class="-mt-1 text-xs text-neutral-600">Expires at midnight at the end of the valid-to date.</p>
        <div class="grid grid-cols-[1fr_2fr] gap-3">
          ${text({ id: 'allow-street-number', label: 'Street no.', value: allowDraft.streetNumber, onInput: (v) => (allowDraft.streetNumber = v), placeholder: '12', required: true, maxlength: 12 })}
          ${text({ id: 'allow-street', label: 'Street (registered address)', value: allowDraft.street, onInput: (v) => (allowDraft.street = v), placeholder: 'e.g. Gladstone Street', required: true })}
        </div>
        <div class="grid grid-cols-2 gap-3">
          ${text({ id: 'allow-rpa', label: 'Parking area (RPA)', value: allowDraft.rpa, onInput: (v) => (allowDraft.rpa = v), placeholder: 'e.g. 7, 4B or 23/24', maxlength: 11, autocap: 'characters' })}
          ${text({ id: 'allow-label', label: 'Holder / label', value: allowDraft.label, onInput: (v) => (allowDraft.label = v), placeholder: 'Optional' })}
        </div>
        <p class="field-label -mb-1">Vehicle details</p>
        ${vehicleFields({ id: 'allow', value: allowDraft.vehicle, required: true, onChange: (patch) => set(() => (allowDraft.vehicle = { ...allowDraft.vehicle, ...patch })) })}
        <button type="submit" class="btn-secondary">${icon('plus')} Add to list</button>
      </form>
      <button type="button" class="btn-ghost text-sm" @click=${() => set(() => (showBulk = !showBulk))}>${showBulk ? 'Hide bulk import' : 'Bulk import (paste)'}</button>
      ${showBulk
        ? html`<div class="grid gap-2">
            <label class="field-label" for="bulk">One plate per line: <code>PLATE, label, permit no</code></label>
            <textarea id="bulk" class="field min-h-32 font-plate uppercase" .value=${bulkText} @input=${(e: Event) => (bulkText = (e.target as HTMLTextAreaElement).value)}></textarea>
            <button type="button" class="btn-secondary" @click=${importBulk}>Import</button>
          </div>`
        : nothing}
    </section>
    <section class="card mt-4">
      <h2 class="section-title">Plates on this list (${l.entries.length})</h2>
      ${l.entries.length === 0
        ? html`<p class="text-sm text-neutral-600">No plates added yet.</p>`
        : html`<ul class="divide-y divide-neutral-200">
            ${l.entries.map(
              (e) => html`<li class="flex items-center gap-3 py-2">
                ${plateBadge(e.plate, 'sm')}
                <div class="min-w-0 flex-1 text-sm">
                  <p class="truncate text-neutral-800">${e.label || '—'}${e.permitNo ? html` · <span class="text-neutral-600">#${e.permitNo}</span>` : nothing}</p>
                  ${hasVehicle(e) || e.rpa || e.streets?.length ? html`<p class="truncate text-xs text-neutral-700">${[describeVehicle(e), e.rpa ? `RPA ${e.rpa}` : '', e.streets?.join(', ')].filter(Boolean).join(' · ')}</p>` : nothing}
                  ${e.validFrom || e.validTo ? html`<p class="text-xs text-neutral-600">Valid ${e.validFrom ? formatIsoDate(e.validFrom) : 'any time'} to ${e.validTo ? formatIsoDate(e.validTo) : 'no end date'}</p>` : nothing}
                </div>
                <button type="button" class="btn-ghost min-h-11 px-2" aria-label="Remove ${e.plate}" @click=${() => set(() => (l.entries = l.entries.filter((x) => x.id !== e.id)))}>${icon('trash', 'h-4 w-4')}</button>
              </li>`,
            )}
          </ul>`}
    </section>`;
  };

  /* ────────────────────────────── Hot list ────────────────────────────── */

  const saveHotEntry = () => {
    if (list?.type !== 'hot') return;
    const l = list;
    const plate = normalisePlate(hotDraft.plate);
    const e: Record<string, string> = {};
    if (!isValidPlate(plate)) e.hotPlate = 'Enter a valid plate (1–10 letters/numbers).';
    const key = plateKey(plate);
    if (l.entries.some((x) => plateKey(x.plate) === key && x.id !== hotDraft.id)) e.hotPlate = `${plate} is already on this list.`;
    if (hotDraft.risks.length === 0) e.hotRisks = 'Select at least one risk.';
    if (Object.keys(e).length) {
      errors = { ...errors, ...e };
      app.update();
      return;
    }
    const entry: HotEntry = {
      id: hotDraft.id ?? uid(),
      plate,
      key,
      risks: hotDraft.risks,
      riskLevel: hotDraft.riskLevel,
      registrationType: hotDraft.registrationType.trim(),
      make: hotDraft.make.trim(),
      bodyType: hotDraft.bodyType,
      colour: hotDraft.colour,
      ...(hotDraft.model ? { model: hotDraft.model } : {}),
      notes: hotDraft.notes.trim(),
      ...(hotDraft.alertMessage?.trim() ? { alertMessage: hotDraft.alertMessage.trim() } : {}),
      ...(hotDraft.ownerDescription?.trim() ? { ownerDescription: hotDraft.ownerDescription.trim() } : {}),
      addedAt: l.entries.find((x) => x.id === hotDraft.id)?.addedAt ?? Date.now(),
    };
    set(() => {
      l.entries = hotDraft.id ? l.entries.map((x) => (x.id === entry.id ? entry : x)) : [entry, ...l.entries];
      hotDraft = emptyHotDraft();
      hotEditorOpen = false;
      delete errors.hotPlate;
      delete errors.hotRisks;
    });
  };

  const hotEditor = (): TemplateResult => html`<section class="card mt-4 grid gap-3 border-2 border-alert-border">
    <h2 class="section-title">${hotDraft.id ? 'Edit' : 'Add'} high-risk vehicle</h2>
    <div>
      <label class="field-label" for="hot-plate">Number plate <span class="text-neutral-600" aria-hidden="true">*</span></label>
      <input id="hot-plate" class="${fieldCls('hotPlate')} font-plate text-xl tracking-widest uppercase" .value=${hotDraft.plate} autocapitalize="characters" autocomplete="off" maxlength="12" placeholder="ABC123"
        @input=${(e: Event) => (hotDraft.plate = (e.target as HTMLInputElement).value.toUpperCase())} />
      ${err('hotPlate')}
    </div>
    <fieldset>
      <legend class="field-label">Risk <span class="text-neutral-600" aria-hidden="true">*</span></legend>
      <div class="flex flex-wrap gap-2">
        ${RISK_TAGS.map((t: RiskTag) => {
          const on = hotDraft.risks.includes(t);
          return html`<button type="button" aria-pressed=${on ? 'true' : 'false'}
            class="chip-button"
            @click=${() => set(() => (hotDraft.risks = on ? hotDraft.risks.filter((x) => x !== t) : [...hotDraft.risks, t]))}>
            ${on ? icon('check', 'h-4 w-4') : nothing}${RISK_TAG_LABELS[t]}
          </button>`;
        })}
      </div>
      ${err('hotRisks')}
    </fieldset>
    <fieldset>
      <legend class="field-label">Risk level</legend>
      <div class="grid grid-cols-3 gap-2">
        ${(Object.keys(RISK_LEVEL_LABELS) as RiskLevel[]).map((lvl) => {
          const on = hotDraft.riskLevel === lvl;
          return html`<button type="button" aria-pressed=${on ? 'true' : 'false'}
            class="chip-button justify-center"
            @click=${() => set(() => (hotDraft.riskLevel = lvl))}>${RISK_LEVEL_LABELS[lvl]}</button>`;
        })}
      </div>
    </fieldset>
    <p class="field-label -mb-1">Vehicle details</p>
    ${vehicleFields({ id: 'hot', value: vehicleOf(hotDraft), onChange: (patch) => set(() => Object.assign(hotDraft, patch)) })}
    <div>
      <label class="field-label" for="hot-alert">Alert message</label>
      <input id="hot-alert" class="field" maxlength="160" .value=${hotDraft.alertMessage ?? ''} placeholder="Do not approach — prior aggressive male driver interaction"
        @input=${(e: Event) => (hotDraft.alertMessage = (e.target as HTMLInputElement).value)} />
      <p class="mt-1 text-xs text-neutral-600">Shown first on the officer’s hot-list pop-up: a brief instruction and its cause.</p>
    </div>
    <div>
      <label class="field-label" for="hot-owner">Registered owner description</label>
      <input id="hot-owner" class="field" maxlength="300" .value=${hotDraft.ownerDescription ?? ''} placeholder="Where known, e.g. male, 40s, heavy build"
        @input=${(e: Event) => (hotDraft.ownerDescription = (e.target as HTMLInputElement).value)} />
    </div>
    <div>
      <label class="field-label" for="hot-notes">Notes</label>
      <textarea id="hot-notes" class="field min-h-20" maxlength="1000" .value=${hotDraft.notes} placeholder="Incident references, behaviour, officer guidance…"
        @input=${(e: Event) => (hotDraft.notes = (e.target as HTMLTextAreaElement).value)}></textarea>
    </div>
    <div class="grid grid-cols-2 gap-3">
      <button type="button" class="btn-secondary" @click=${() => set(() => { hotDraft = emptyHotDraft(); hotEditorOpen = false; delete errors.hotPlate; delete errors.hotRisks; })}>Cancel</button>
      <button type="button" class="btn-primary" @click=${saveHotEntry}>${hotDraft.id ? 'Update' : 'Add'} vehicle</button>
    </div>
  </section>`;

  const hotFields = (): TemplateResult => {
    if (list?.type !== 'hot') return html``;
    const l = list;
    return html`
      ${hotEditorOpen
        ? hotEditor()
        : html`<button type="button" class="btn-secondary mt-4 w-full" @click=${() => set(() => { hotDraft = emptyHotDraft(); hotEditorOpen = true; })}>${icon('plus')} Add high-risk vehicle</button>`}
      <section class="card mt-4">
        <h2 class="section-title">Vehicles on this list (${l.entries.length})</h2>
        ${l.entries.length === 0
          ? html`<p class="text-sm text-neutral-600">No vehicles added yet.</p>`
          : html`<ul class="divide-y divide-neutral-200">
              ${l.entries.map(
                (e) => html`<li class="py-3">
                  <div class="flex items-center gap-2">
                    ${plateBadge(e.plate, 'sm')}
                    ${riskPill(e.riskLevel, RISK_LEVEL_LABELS[e.riskLevel])}
                    <span class="flex-1"></span>
                    <button type="button" class="btn-ghost min-h-11 px-2" aria-label="Edit ${e.plate}" @click=${() => set(() => { hotDraft = { ...e }; hotEditorOpen = true; })}>${icon('edit', 'h-4 w-4')}</button>
                    <button type="button" class="btn-ghost min-h-11 px-2" aria-label="Remove ${e.plate}" @click=${() => set(() => (l.entries = l.entries.filter((x) => x.id !== e.id)))}>${icon('trash', 'h-4 w-4')}</button>
                  </div>
                  <p class="mt-1 text-sm text-neutral-700">${describeVehicle(e) || 'No vehicle details'}</p>
                  <p class="mt-1 text-xs font-medium text-alert-strong">${e.risks.map((r) => RISK_TAG_LABELS[r]).join(' · ')}</p>
                </li>`,
              )}
            </ul>`}
      </section>`;
  };

  /* ──────────────────────────────── View ──────────────────────────────── */

  return {
    async mount() {
      mounted = true;
      allowLists = (await getAllowLists()).sort((a, b) => a.name.localeCompare(b.name));
      const timedLists = await getTimedLists();
      knownZones = patrolZones(timedLists);
      knownZoneNames = zoneNames(timedLists);
      knownRpas = [...new Set(timedLists.map((t) => t.rpa?.trim() ?? '').filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en-AU', { numeric: true }));
      if (editingId) {
        const found = await getList(editingId);
        if (!found) {
          app.toast('List not found.', 'error');
          app.navigate('/lists', true);
          return;
        }
        if (!listPermissions(found, policy).edit) {
          app.toast('This list cannot be edited on this device.', 'warn');
          app.navigate(`/list/${found.id}`, true);
          return;
        }
        list = structuredClone(found);
        // Older lists kept one meter with each PayStay zone entry; edit them as separate meters.
        if (list.type === 'timed' && list.payment) list.payment = normalisePayment(list.payment);
      } else {
        const type = params.type as ListType;
        if (!creatableListTypes(policy).includes(type)) {
          app.navigate('/new', true);
          return;
        }
        list = emptyList(type);
        const from = fromListId && list.type === 'timed' ? await getList(fromListId) : undefined;
        if (from?.type === 'timed' && list.type === 'timed') {
          const side = SIDES.some((x) => x.value === fromSide) ? (fromSide as StreetSide) : from.segment.side;
          list.segment = { ...structuredClone(from.segment), side };
          nameSuffix = ` · shift ${localDateString(Date.now())}`;
          if (from.roadSegmentId) list.roadSegmentId = from.roadSegmentId;
          if (from.displayId) list.displayId = from.displayId;
          if (from.patrolZone) list.patrolZone = from.patrolZone;
        }
      }
      if (list.type === 'timed' && list.untimedControls?.some((c) => c.control !== 'permit_zone' && c.extent !== 'whole')) watchGps();
      if (list.type === 'timed' || list.type === 'permit_zone') pointsFor = segmentNameKey(list.segment.street, list.segment.fromStreet, list.segment.toStreet);
      if (prefillPlate) {
        if (list.type === 'allow') allowDraft.plate = normalisePlate(prefillPlate);
        if (list.type === 'hot') {
          hotDraft = { ...emptyHotDraft(), plate: normalisePlate(prefillPlate) };
          hotEditorOpen = true;
        }
      }
    },
    unmount() {
      mounted = false;
      geoUnsub?.();
      if (geoOn) geo.stop();
      for (const m of maps.values()) m.close();
    },
    render() {
      if (!list) return html`${header({ title: 'Loading…', back: () => app.back() })}`;
      const l = list;
      syncAutoName(l);
      return html`${header({
          title: editingId ? `Edit ${LIST_TYPE_META[l.type].label.toLowerCase()}` : `New ${LIST_TYPE_META[l.type].label.toLowerCase()}`,
          back: () => app.back(),
          actions: html`<button type="button" class="btn-chrome-primary" ?disabled=${saving} @click=${save}>Save</button>`,
        })}
        ${page(html`
          ${listPermissions(l, policy).devOverride
            ? html`<div class="mb-4">${banner('pending', 'System list — editable in this development build', 'This list was imported. Once PlateWatch runs inside EnforcementMAPS, lists imported or created in CommandMAPS cannot be edited on the device.', 'dev-override')}</div>`
            : nothing}
          ${!editingId && l.type === 'timed' && policy.mode === 'enforcementmaps'
            ? html`<div class="mb-4">${banner('pending', 'Officer list for today', 'Timed lists made on the handset are for segments not linked to paid parking, and last until midnight tonight. Street, between streets and side identify the segment. Paid parking and system lists come from CommandMAPS.', 'officer-list-notice')}</div>`
            : nothing}
          <section class="card grid gap-3">
            <div class="flex items-center gap-2">${typeChip(l.type)}<span class="text-sm text-neutral-600">${LIST_TYPE_META[l.type].description}</span></div>
            ${autoName(l) && (l.type === 'timed' || l.type === 'permit_zone') ? segmentNameField(l) : text({
              id: 'name',
              label: 'List name',
              value: l.name,
              onInput: (v) => (l.name = v),
              placeholder: l.type === 'permit_zone' ? 'e.g. Smith Street permit zone' : l.type === 'timed' ? 'e.g. Smith St 2P (north)' : l.type === 'hot' ? 'e.g. Officer safety — North patrol' : 'e.g. Zone 12 resident permits',
              required: true,
              errKey: 'name',
            })}
            <div>
              <label class="field-label" for="notes">Notes</label>
              <textarea id="notes" class="field min-h-16" maxlength="2000" .value=${l.notes} @input=${(e: Event) => (l.notes = (e.target as HTMLTextAreaElement).value)}></textarea>
            </div>
          </section>
          ${timedFields()}${permitZoneFields()}${allowFields()}${hotFields()}
          <button type="button" class="btn-primary mt-6 w-full" ?disabled=${saving} @click=${save}>${icon('check')} Save list</button>
        `)}`;
    },
  };
}
