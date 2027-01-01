import { isNoList, NO_LIST } from './noList';
import { db, getSharedHotLists, queue, queued, toMidnight, uid } from './db';
import { capturedTimingLocation, evaluate, newObservation, resighting, timingMatches } from './engine';
import { expiredSessionEvidence, timingPaymentFromScans } from './paymentLookup';
import { timingWindowEnd } from './time';
import { normalisePlate, isValidPlate, plateKey } from './plate';
import { expiredPermitOf } from './history';
import { movedVehicle, withoutSighting } from './vehicleRead';
import type { Observation, PaymentCheck, PaymentLookup, PlateList, ScanRecord, Weekday } from './types';

const issued = (row: ScanRecord) => !!row.infringement && row.infringement.status !== 'cancelled';
const byTime = (a: ScanRecord, b: ScanRecord) => a.meta.capturedAt - b.meta.capturedAt || a.createdAt - b.createdAt;

/**
 * Whether a timing that goes from `before` to `after` changes what one of its issued notices was worked
 * out on: the first photo, the payments up to it, or the check (and its ticket photo) behind a 702.
 */
function rewritesIssued(before: readonly ScanRecord[], after: readonly ScanRecord[]): boolean {
  const basis = (rows: readonly ScanRecord[], row: ScanRecord) => {
    const upTo = rows.filter((x) => x.meta.capturedAt <= row.meta.capturedAt).sort(byTime);
    const first = upTo[0]?.id ?? '';
    const payment = timingPaymentFromScans(upTo, first);
    // An equal paid-to on an earlier scan keeps the payment as it was, without the ticket photo.
    const ticket = row.infringement?.offenceCode === '702' || row.infringement?.offenceOverridden
      ? expiredSessionEvidence(row, upTo, payment?.paidTo) : undefined;
    return JSON.stringify([first, payment, ticket?.scanId, ticket?.check.ticketPhoto?.sha256]);
  };
  return before.some((row) => issued(row) && basis(before, row) !== basis(after, row));
}

/** Amend the record and repair both affected sighting histories in one transaction. */
export async function correctRecord(id: string, input: string, expectedPlate: string, payment?: { lookup: PaymentLookup; check?: PaymentCheck }) {
  const plate = normalisePlate(input);
  if (!isValidPlate(plate)) throw new Error('Enter a valid plate.');
  const shared = await getSharedHotLists();
  const tx = (await db()).transaction(['scans','observations','lists','outbox'], 'readwrite');
  const scans = tx.objectStore('scans');
  const obs = tx.objectStore('observations');
  const outbox = tx.objectStore('outbox');
  const s = await scans.get(id);
  if (!s || s.plate !== expectedPlate) throw new Error('Record changed. Reopen it to edit.');
  if (s.plate === plate) return;
  if (issued(s)) throw new Error('Issued evidence is locked.');
  const lists: PlateList[] = [...await tx.objectStore('lists').getAll(), ...shared];
  const stored = s.observationId ? await obs.get(s.observationId) : undefined;
  const previous = stored && toMidnight(stored);
  const found = isNoList(s.listId) ? NO_LIST : lists.find(l => l.id === s.listId) ?? lists.find(l => l.id === previous?.listId);
  const location = capturedTimingLocation(s);
  // Re-check under the regime the scan was taken in: a kerb's list can change type on re-import
  // (timed ↔ permit zone) keeping its ID. A timed capture always holds its restriction or location.
  const capturedTimed = s.meta.restriction !== undefined || !!location;
  const zoneAtCapture = s.meta.permitZone;
  const currentList: PlateList | undefined = found?.type === 'permit_zone' && capturedTimed
    ? { type: 'timed', id: found.id, name: found.name, notes: found.notes, createdAt: found.createdAt, updatedAt: found.updatedAt,
        segment: found.segment, restrictions: [], allowListIds: [], payment: { easyPark: [], payStay: [] },
        ...(found.rpa ? { rpa: found.rpa } : {}), ...(found.externalId ? { externalId: found.externalId } : {}) }
    // Kerb lists only: a hot-list record from the same capture keeps its own list type.
    : (found?.type === 'timed' || found?.type === 'permit_zone') && !capturedTimed && zoneAtCapture
      // Taken on a permit zone: re-checked against the zone (and schedule) recorded then.
      ? { type: 'permit_zone', id: found.id, name: found.name, notes: found.notes, createdAt: found.createdAt, updatedAt: found.updatedAt,
          segment: zoneAtCapture.segment, councilCode: zoneAtCapture.councilCode, rpa: zoneAtCapture.rpa,
          ...(zoneAtCapture.schedule?.length ? { schedule: zoneAtCapture.schedule } : {}) }
      : found;
  const list = currentList?.type === 'timed' && capturedTimed
    ? { ...currentList,
        ...(s.meta.restriction !== undefined ? { restrictions: s.meta.restriction ? [s.meta.restriction] : [],
          // The kerb was a permit zone when the scan was taken (recorded then): it stays one for the
          // re-check, whatever its signs say now.
          untimedControls: zoneAtCapture ? [{ control: 'permit_zone' as const, label: 'Permit zone', days: [0, 1, 2, 3, 4, 5, 6] as Weekday[], allDay: true, startTime: '00:00', endTime: '24:00', description: '' }] : [],
          ...(zoneAtCapture ? { rpa: zoneAtCapture.rpa } : {}),
          payment: s.meta.payment } : {}),
        segment: { ...(s.meta.segment ?? currentList.segment), ...(location ? { side: location.side } : {}) },
        ...(location ? { roadSegmentId: location.segmentId,
          payment: { easyPark: [], payStay: [], ...s.meta.payment, parkingArea: location.parkingAreaId ?? undefined } } : {}) }
    : currentList;
  if (!list) throw new Error('List unavailable.');
  const at = s.meta.capturedAt;
  // Taken inside a section with no time limit then (a bus zone, or a loading zone out of hours): only a
  // timing of that section can continue, never one from the rest of the kerb.
  const untimedSection = s.meta.section?.inside && !s.meta.restriction ? s.meta.section : undefined;
  const eligible: Observation[] = [];
  if (list.type === 'timed') {
    for (const o of (await obs.getAll()).map(toMidnight)) {
      if (o.key !== plateKey(plate) || o.windowEndsAt <= at || (o.closedAt && o.closedAt <= at)) continue;
      if (untimedSection && !(untimedSection.id && o.sectionId === untimedSection.id)) continue;
      const timingLocation = o.timingLocation?.extentId !== undefined ? o.timingLocation
        : capturedTimingLocation(await scans.get(o.firstScanId), o.timingLocation);
      const candidate = { ...o, timingLocation };
      if (timingMatches(candidate, list, location)) eligible.push(candidate);
    }
  }
  const result = evaluate({at, plate, list, timingLocation: location, hotLists: lists.filter(l => l.type === 'hot'),
    ...(untimedSection?.id ? { sectionId: untimedSection.id } : {}),
    allowLists: lists.filter(l => l.type === 'allow'), observations: eligible.filter(o => o.startedAt <= at).map(o => ({...o,status:'active'}))});
  // A permit pop-up cannot be asked again here: a permit applying here keeps the record exempt;
  // otherwise the timing behind it applies.
  let decision = result.decision;
  while (decision.kind === 'timed_permit' || decision.kind === 'timed_flag_check')
    decision = decision.kind === 'timed_permit' && decision.hits[0]?.validity === 'valid' && decision.hits[0].scope === 'applies' ? { kind: 'timed_exempt', hit: decision.hits[0] } : decision.then;
  let target: Observation | undefined;
  if (decision.kind === 'timed_resighting') target = eligible.find(o => o.id === decision.observation.id);
  // A held sighting (Proceed never chosen) does not start a timing through a correction.
  if ((decision.kind === 'timed_new' || decision.kind === 'timed_possible') && list.type === 'timed' && !s.timingHeld) {
    target = eligible.find(o => o.redSign === (decision.instance.restriction.redSign === 'no_parking' ? 'no_parking' : undefined) && o.sectionId === decision.instance.restriction.sectionId && o.windowEndsAt === timingWindowEnd(o.startedAt, decision.instance.end) && o.startedAt >= at)
      ?? newObservation({id:uid(),list,plate,scanId:id,at,instance:decision.instance,timingLocation:location});
  }
  const amendedAt = Date.now();
  const revisions = [...(s.revisions ?? []), {at:amendedAt,plate:s.plate,outcome:s.outcome}];
  // Another timing's sighting, or none's: the vehicle details shared with the old one stay behind (review of #201).
  const moved = !previous || target?.id !== previous.id;
  const joins = target && target.firstScanId !== id ? await scans.get(target.firstScanId) : undefined;
  const vehicle = moved ? movedVehicle(s, previous?.firstScanId, joins && joins.meta.capturedAt <= at ? joins : undefined) : s;
  const amended: ScanRecord = {...vehicle, plate,key:plateKey(plate),corrected:true,revisions,
    plateCorrections: [...(s.plateCorrections ?? []), { from: s.plate, to: plate, at: amendedAt }],
    payment: payment?.check, paymentLookup: payment?.lookup, paymentAlt: undefined, paymentConflict: undefined, paymentAlertDismissedAt: undefined,
    observationId:target?.id ?? null,
    outcome:target ? 'recorded' : decision.kind === 'timed_exempt' ? 'permit_valid' : decision.kind === 'hot_match' && result.hotHits.some(h => h.strength === 'exact' && h.list.id === list.id) ? 'hot_sighting' : 'reviewed',
    amendmentResult:decision.kind, amendmentMatches:result.hotHits.map(h => h.entry.plate+' · '+h.list.name+' · '+h.strength)};
  // A permit or vehicle confirmed against its tag was the original plate's, and "Same position" was said
  // against that vehicle's first photo.
  delete amended.flagCheck;
  delete amended.positionCheck;
  // A permit check: on a permit zone, or a timed kerb that was a permit zone at the time. Outside a
  // permit zone's signed hours there was no restriction: the outcome stands.
  if (decision.kind === 'zone_permits' || decision.kind === 'permit_unconfirmed') {
    // Changing the plate invalidates the officer's confirmation for the original vehicle.
    delete amended.exemption;
    amended.outcome = 'permit_unconfirmed';
  }
  amended.expiredPermit = amended.outcome === 'hot_sighting' ? undefined : expiredPermitOf(result.decision);
  // Checked before anything is written: an issued notice keeps the pair of photos and times it was issued on.
  for (const group of moved ? [previous, target] : []) {
    if (!group) continue;
    const before = await scans.index('by-observation').getAll(group.id);
    const after = before.filter((row) => row.id !== id);
    if (rewritesIssued(before, group === target ? [...after, amended] : after))
      throw new Error('This change would alter the evidence for an issued infringement.');
  }
  await scans.put(amended);
  await queue(outbox, 'scan', amended.id);
  for (const group of [previous,target]) {
    if (!group) continue;
    const rows = (await scans.index('by-observation').getAll(group.id)).sort(byTime);
    if (!rows.length) {
      await obs.put({ ...group, status: 'reset', closedAt: at, scanCount: 0 });
      await queue(outbox, 'observation', group.id);
      continue;
    }
    const first = rows[0]!;
    const startedAt = first.meta.capturedAt;
    const updated = {...group,startedAt,allowanceEndsAt:startedAt + group.allowanceEndsAt-group.startedAt,
      firstScanId:first.id,lastScanId:rows[rows.length-1]!.id,scanCount:rows.length,overstayFlaggedAt:null as number|null,
      payment: timingPaymentFromScans(rows, first.id)};
    for (const row of rows) {
      const locked = issued(row);
      const outcome = locked ? row.outcome : row.id === first.id ? 'recorded' : resighting(updated,row.meta.capturedAt).overstay ? 'overstay' : 'within_allowance';
      if (outcome === 'overstay') updated.overstayFlaggedAt ??= row.meta.capturedAt;
      let own = moved && group === previous && !locked ? withoutSighting(row, id, previous.firstScanId) : row;
      if (own.positionCheck && first.id !== group.firstScanId && !locked) {
        // The first photo it was compared with is not this timing's any more.
        const { positionCheck: _, ...rest } = own;
        own = rest;
      }
      if (row.outcome !== outcome || own !== row) {
        await scans.put({...own,outcome});
        await queue(outbox, 'scan', row.id);
      }
    }
    await obs.put(updated);
    await queue(outbox, 'observation', updated.id);
  }
  await tx.done;
  queued();
}
