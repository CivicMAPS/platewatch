/**
 * Accepting signed I-N statements from a handset (docs/BACKEND.md §Infringement numbers).
 * The server never creates or changes a number. It checks, in one transaction:
 *  1. the device key is registered and approved;
 *  2. each signature verifies against that key;
 *  3. the statement chains onto the key's last accepted statement (no gaps, no forks);
 *  4. the allocation's sequence is the next in the officer's daily pool, and its date is plausible
 *     against receipt time;
 *  5. the number is the one the statement commits to (tag + MOD 97-10) and is unique;
 *  6. an issue statement's record hash matches the record, the record's hand-off validates against
 *     its contract version (server/handoffContract.ts: 1.0, 1.1, or a standalone record labelled
 *     1.0), and the locked time from and the internal 702 classification are what the rules
 *     derive (re-derived here, never trusted from the client).
 *
 * Checks 1–3 and 5 (who signed, the chain, the number itself) refuse the statement: it is not
 * part of the key's chain. Checks 4 and 6 are business rules: a statement that passes 1–3 but
 * breaks one is still recorded in the chain and the number is marked `rejected` with the reason,
 * so the handset's later statements, already chained onto it, are not refused as chain breaks.
 */
import { canonical, GENESIS_HASH, numberFor, officerDigits, sha256Hex, verifyStatement, type AllocationStatement, type IssueStatement, type Signed } from '../src/lib/inNumber';
import { issueOpensFor, offenceAtFor, offenceLocked, legacyTimeFromFor, noticeTimesFor, variantFor } from '../src/lib/issuance';
import { isOffenceCode } from '../src/lib/offence';
import { toLocalIso } from '../src/lib/time';
import type { InfringementHandoff } from '../src/lib/infringement';
import type { IssuedRecord, VoidReason } from '../src/lib/types';
import { UNKNOWN_DECIDED_SQL, type Tx } from './db';
import { checkHandoff, positionCheckRefusal } from './handoffContract';
import { HttpError } from './http';

export interface BundleIn {
  keyId: string;
  scanId: string;
  allocation: Signed<AllocationStatement>;
  closing?: Signed<IssueStatement>;
  record?: IssuedRecord;
}

const MAX_AGE_DAYS = 35;

function dayToUtc(day: string): number {
  return Date.UTC(2000 + Number(day.slice(0, 2)), Number(day.slice(2, 4)) - 1, Number(day.slice(4, 6)));
}

async function head(c: Tx, keyId: string): Promise<string> {
  const r = await c.query<{ head_hash: string }>('select head_hash from chain_heads where key_id = $1 for update', [keyId]);
  return r.rows[0]?.head_hash ?? GENESIS_HASH;
}

async function setHead(c: Tx, keyId: string, hash: string): Promise<void> {
  await c.query('insert into chain_heads (key_id, head_hash) values ($1, $2) on conflict (key_id) do update set head_hash = excluded.head_hash', [keyId, hash]);
}

async function event(c: Tx, number: string, e: { actor: string; role: string; action: string; from?: string | null; to?: string | null; reason?: string | null; data?: unknown }): Promise<void> {
  await c.query('insert into infringement_events (number, actor, actor_role, action, from_status, to_status, reason, data) values ($1,$2,$3,$4,$5,$6,$7,$8)', [
    number, e.actor, e.role, e.action, e.from ?? null, e.to ?? null, e.reason ?? null, e.data === undefined ? null : JSON.stringify(e.data),
  ]);
}

export { event as recordInfringementEvent };

export interface BundleResult {
  number: string;
  status: string;
  /** Present when the statements were kept in the chain but the number refused (business rule). */
  rejection?: { code: string; message: string };
}

async function insertStatement(c: Tx, keyId: string, type: 'allocation' | 'issue' | 'cancel', number: string, signed: { hash: string; signature: string; statement: { prevHash: string } }): Promise<void> {
  await c.query('insert into statements (hash, key_id, type, number, prev_hash, statement, signature) values ($1,$2,$3,$4,$5,$6,$7)', [signed.hash, keyId, type, number, signed.statement.prevHash, JSON.stringify(signed.statement), signed.signature]);
  await setHead(c, keyId, signed.hash);
}

async function reject(c: Tx, number: string, actor: string, e: HttpError, record?: IssuedRecord): Promise<BundleResult> {
  const rejection = { code: e.code, message: e.message };
  await c.query("update infringements set status = 'rejected', rejection = $2, record = coalesce($3, record), updated_at = now(), change_no = nextval('change_seq') where number = $1", [number, JSON.stringify(rejection), record ? JSON.stringify(record) : null]);
  await event(c, number, { actor, role: 'officer', action: 'rejected', to: 'rejected', reason: e.message, data: { code: e.code } });
  return { number, status: 'rejected', rejection };
}

function matchesOfficer(value: unknown, officer: string): boolean {
  if (typeof value !== 'string') return false;
  try { return officerDigits(value) === officer; } catch { return false; }
}

/**
 * The class an issued notice keeps for good (review R07): a notice signed as a test is a test; an
 * unsigned one is operational on a live server and unknown on a test server (never acted on).
 */
export function caseClass(record: { test?: unknown }, testServer: boolean): 'test' | 'operational' | 'unknown' {
  return record.test === true ? 'test' : testServer ? 'unknown' : 'operational';
}

export async function acceptBundle(c: Tx, b: BundleIn, opts: { council: string; now: number; oidcOfficer?: string; testServer?: boolean }): Promise<BundleResult> {
  const dev = (await c.query<{ public_jwk: JsonWebKey; status: string }>('select public_jwk, status from devices where key_id = $1 for update', [b.keyId])).rows[0];
  if (!dev) throw new HttpError(404, 'unknown_device', 'This device key is not registered.');
  if (dev.status !== 'approved') throw new HttpError(403, 'device_not_approved', `Device key ${b.keyId} is ${dev.status}; a supervisor must approve it before its numbers are accepted.`);

  const a = b.allocation;
  if (!a?.statement || a.statement.type !== 'allocation') throw new HttpError(422, 'invalid', 'Allocation statement missing.');
  if (opts.oidcOfficer !== undefined) {
    let officer: string;
    try { officer = officerDigits(opts.oidcOfficer); }
    catch { throw new HttpError(403, 'officer_mismatch', 'The signed-in officer cannot allocate infringement numbers.'); }
    if (a.statement.officer !== officer || (b.record &&
        (!matchesOfficer(b.record.officerNumber, officer) || !matchesOfficer(b.record.handoff?.officerNumber, officer)))) {
      throw new HttpError(403, 'officer_mismatch', 'The infringement must belong to the signed-in officer.');
    }
  }
  if ((await sha256Hex(canonical(a.statement))) !== a.hash) throw new HttpError(422, 'hash_mismatch', 'Allocation hash does not match the statement.');
  const number = await numberFor(a);

  const known = (await c.query<{ number: string; key_id: string }>('select number, key_id from statements where hash = $1', [a.hash])).rows[0];
  if (!known) {
    const s = a.statement;
    if (s.keyId !== b.keyId) throw new HttpError(422, 'key_mismatch', 'Statement was not made with this device key.');
    if (!(await verifyStatement(dev.public_jwk, a))) throw new HttpError(422, 'bad_signature', 'Allocation signature does not verify.');
    const h = await head(c, b.keyId);
    if (s.prevHash !== h) throw new HttpError(409, 'chain_break', 'Statement does not follow the last statement accepted from this key.', { expectedPrevHash: h });
    if ((await c.query('select 1 from infringements where number = $1', [number])).rowCount) throw new HttpError(409, 'duplicate_number', `${number} already exists.`);
    // Authentic and in the chain from here on; the rules below refuse the number, not the statement.
    let problem: HttpError | null = null;
    if (s.council !== opts.council) problem = new HttpError(422, 'wrong_council', `Statement is for council "${s.council}", this backend serves "${opts.council}".`);
    else if (!/^\d{6}$/.test(s.date)) problem = new HttpError(422, 'invalid', 'Allocation date must be YYMMDD.');
    else {
      const dayMs = dayToUtc(s.date);
      if (dayMs > opts.now + 2 * 86_400_000 || dayMs < opts.now - MAX_AGE_DAYS * 86_400_000) problem = new HttpError(422, 'implausible_date', `Allocation date ${s.date} is not plausible at receipt.`);
    }
    const pool = problem ? undefined : (await c.query<{ last_sequence: number }>('select last_sequence from pools where officer = $1 and day = $2 for update', [s.officer, s.date])).rows[0];
    const expected = (pool?.last_sequence ?? 0) + 1;
    if (!problem && s.sequence !== expected) problem = new HttpError(409, 'sequence', `Sequence ${s.sequence} is not the next in pool ${s.officer}/${s.date} (expected ${expected}).`);
    await insertStatement(c, b.keyId, 'allocation', number, a);
    if (!problem) await c.query('insert into pools (officer, day, last_sequence) values ($1,$2,$3) on conflict (officer, day) do update set last_sequence = excluded.last_sequence', [s.officer, s.date, s.sequence]);
    // Review R07: no class until it is issued (the issue sets it); only rows from before classes are 'legacy'.
    await c.query("insert into infringements (number, key_id, scan_id, officer_number, status, allocated_at, case_class) values ($1,$2,$3,$4,$5,$6,'unknown')", [number, b.keyId, b.scanId, s.officer, 'allocated', new Date(Date.parse(s.timestamp) || opts.now)]);
    await event(c, number, { actor: s.officer, role: 'officer', action: 'allocated', to: 'allocated', data: { sequence: s.sequence, date: s.date } });
    if (problem) {
      const out = await reject(c, number, s.officer, problem);
      if (!b.closing) return out;
    }
  } else if (known.number !== number) {
    throw new HttpError(409, 'conflict', 'Allocation hash already used for another number.');
  } else if (known.key_id !== b.keyId) {
    // An accepted allocation belongs to the device that signed it: no other device may re-send it,
    // still less close (cancel or issue) that device's number with its own key.
    throw new HttpError(403, 'key_mismatch', 'This allocation was made by another device.');
  }

  const z = b.closing;
  if (!z) return { number, status: 'allocated' };
  if ((await sha256Hex(canonical(z.statement))) !== z.hash) throw new HttpError(422, 'hash_mismatch', 'Closing hash does not match the statement.');
  if ((await c.query('select 1 from statements where hash = $1', [z.hash])).rowCount) {
    const cur = (await c.query<{ status: string; rejection: BundleResult['rejection'] | null }>('select status, rejection from infringements where number = $1', [number])).rows[0];
    return { number, status: cur?.status ?? 'allocated', ...(cur?.rejection ? { rejection: cur.rejection } : {}) };
  }
  const st = z.statement;
  if (st.number !== number || st.keyId !== b.keyId || st.allocationHash !== a.hash) throw new HttpError(422, 'closing_mismatch', 'Closing statement does not belong to this allocation.');
  if (st.type !== 'issue' && st.type !== 'cancel') throw new HttpError(422, 'invalid', 'Closing statement type must be issue or cancel.');
  if (!(await verifyStatement(dev.public_jwk, z))) throw new HttpError(422, 'bad_signature', 'Closing signature does not verify.');
  const h = await head(c, b.keyId);
  if (st.prevHash !== h) throw new HttpError(409, 'chain_break', 'Closing statement does not follow the last statement accepted from this key.', { expectedPrevHash: h });
  if ((await c.query("select 1 from statements where number = $1 and type <> 'allocation'", [number])).rowCount) throw new HttpError(409, 'already_closed', `${number} already has a closing statement.`);
  const cur = (await c.query<{ status: string; rejection: BundleResult['rejection'] | null }>('select status, rejection from infringements where number = $1 for update', [number])).rows[0];
  // A refused allocation: its closing still joins the chain; the number stays rejected.
  if (cur?.status === 'rejected') {
    await insertStatement(c, b.keyId, st.type, number, z);
    return { number, status: 'rejected', ...(cur.rejection ? { rejection: cur.rejection } : {}) };
  }
  if (cur?.status !== 'allocated') throw new HttpError(409, 'already_closed', `${number} is already ${cur?.status}.`);

  if (st.type === 'cancel') {
    await insertStatement(c, b.keyId, 'cancel', number, z);
    await c.query("update infringements set status = 'cancelled', updated_at = now(), change_no = nextval('change_seq') where number = $1", [number]);
    await event(c, number, { actor: a.statement.officer, role: 'officer', action: 'cancelled', from: 'allocated', to: 'cancelled', reason: 'Cancelled before issue; the number is consumed.' });
    return { number, status: 'cancelled' };
  }

  // The record must be the one the statement signs; otherwise it is a transport or client fault and
  // the handset resends the bundle it holds (refused outright, the chain does not move).
  const r = b.record;
  if (!r) throw new HttpError(422, 'invalid', 'An issue statement needs the issued record.');
  if ((await sha256Hex(canonical(r))) !== st.recordHash) throw new HttpError(422, 'record_hash', 'The record does not match the signed record hash.');
  // The issue statement is authentic, chains, and signs this record: it joins the chain whatever the
  // business rules below decide about the number.
  await insertStatement(c, b.keyId, 'issue', number, z);
  const officer = a.statement.officer;
  if (r.number !== number) return reject(c, number, officer, new HttpError(422, 'invalid', 'Record number does not match the allocation.'), r);
  // Standalone handsets sign bundles, so standalone records labelled 1.0 are accepted on this path.
  const contract = checkHandoff(r.handoff, { allowStandalone1_0: true });
  if (!contract.ok) return reject(c, number, officer, new HttpError(422, 'invalid_handoff', `Hand-off payload does not validate against the schema: ${contract.errors.slice(0, 3).join('; ')}.`), r);
  const position = positionCheckRefusal(r.handoff, { offenceCode: r.offenceCode, profile: contract.profile });
  if (position) return reject(c, number, officer, new HttpError(422, 'position_check', position), r);
  const handoff = r.handoff as unknown as InfringementHandoff;
  if (!isOffenceCode(r.offenceCode)) return reject(c, number, officer, new HttpError(422, 'invalid', 'Offence code must be 701, 702, 728 or 621.'), r);
  // 728 (permit zone, no valid permit) exists from hand-off contract 1.2 (owner 15/12/2026).
  if (r.offenceCode === '728' && contract.profile !== '1.2') return reject(c, number, officer, new HttpError(422, 'invalid', 'Offence 728 needs hand-off contract 1.2.'), r);
  // 621 (No Parking) exists from hand-off contract 1.3 (owner 27/12/2026).
  if (r.offenceCode === '621') {
    if (contract.profile !== '1.3') return reject(c, number, officer, new HttpError(422, 'invalid', 'Offence 621 needs hand-off contract 1.3.'), r);
    const early = noParkingRefusal(handoff, r);
    if (early) return reject(c, number, officer, new HttpError(422, 'too_early', early), r);
  }
  if (offenceLocked(handoff, r.offenceCode) && r.offenceCode !== handoff.offence.suggestedCode)
    return reject(c, number, officer, new HttpError(422, 'offence_decision', 'The offence must match the sighting decision.'), r);
  const timesRefusal = r.offenceAt === undefined
    ? Date.parse(r.issuedAt) < Date.parse(LEGACY_TIMES_UNTIL) ? legacyTimesRefusal(handoff, r) : { code: 'offence_time', message: 'An offence time is required. Update PlateWatch on this handset.' }
    : timesRefusalFor(handoff, r);
  if (timesRefusal) return reject(c, number, officer, new HttpError(422, timesRefusal.code, timesRefusal.message), r);
  const variant = variantFor(handoff, r.offenceCode) ?? null;
  if ((r.internalVariant ?? null) !== variant) return reject(c, number, officer, new HttpError(422, 'variant', `The internal 702 classification is derived (${variant ?? 'none'}), not chosen.`), r);
  const paidTo = (handoff.payment as { paidTo?: string } | undefined)?.paidTo;
  const shortfall = variant === 'expired_session' && paidTo ? Math.max(0, Math.floor((Date.parse(String(handoff.times.scanAt ?? r.timeTo ?? r.issuedAt)) - Date.parse(paidTo)) / 60_000)) : null;

  if (r.reissueOf) {
    const orig = (await c.query<{ status: string; scan_id: string; key_id: string; case_class: string }>('select status, scan_id, key_id, case_class from infringements where number = $1 for update', [r.reissueOf])).rows[0];
    // E.g. reissued offline while the original was paid or voided at the console: refused, chain kept.
    if (!orig) return reject(c, number, officer, new HttpError(422, 'reissue', `Reissue of unknown infringement ${r.reissueOf}.`), r);
    // Only the issuing device may void-and-reissue (as for a void request); anyone else goes through a supervisor.
    if (orig.key_id !== b.keyId) return reject(c, number, officer, new HttpError(403, 'reissue', `${r.reissueOf} was issued by another device; only that device can reissue it.`), r);
    if (!['issued', 'void_requested'].includes(orig.status)) return reject(c, number, officer, new HttpError(409, 'reissue', `${r.reissueOf} is ${orig.status}; only an issued infringement can be reissued.`), r);
    if (orig.scan_id !== b.scanId) return reject(c, number, officer, new HttpError(422, 'reissue', 'A reissue must come from the same sighting.'), r);
    // Review R07: a test notice never voids a real one, nor a real one a test (classes are fixed). A
    // notice from before classes ('legacy') may be replaced by a live server's operational reissue;
    // on a test server a supervisor classes it first.
    const cls = caseClass(r, !!opts.testServer);
    if (orig.case_class === 'legacy' && cls !== 'operational') return reject(c, number, officer, new HttpError(409, 'reissue', `${r.reissueOf} is from before notice classes; a supervisor must class it before it can be reissued here.`), r);
    // Review round 15: an 'unknown' notice nothing decided (an older instance issued it during a rolling
    // deploy) may be replaced by a live server's operational reissue, as a 'legacy' one may.
    const undecided = orig.case_class === 'unknown' && cls === 'operational' && !(await c.query<{ d: boolean }>(`select ${UNKNOWN_DECIDED_SQL('$1')} as d`, [r.reissueOf])).rows[0]!.d;
    if (orig.case_class === 'unknown' && cls === 'operational' && !undecided) return reject(c, number, officer, new HttpError(409, 'reissue', `${r.reissueOf} is of unknown class (classed unknown by a supervisor or issued on a test server); it cannot be replaced by an operational notice.`), r);
    if (orig.case_class !== 'legacy' && !undecided && orig.case_class !== cls) return reject(c, number, officer, new HttpError(409, 'reissue', `${r.reissueOf} is a ${orig.case_class} notice; a reissue must be of the same class.`), r);
    // Owner, 23/11/2026: a void followed by a reissue needs no approval.
    await c.query("update infringements set status = 'voided', reissued_by = $2, updated_at = now(), change_no = nextval('change_seq') where number = $1", [r.reissueOf, number]);
    await event(c, r.reissueOf, { actor: r.officerNumber, role: 'officer', action: 'voided_by_reissue', from: orig.status, to: 'voided', reason: r.reissueReason ?? null, data: { replacement: number } });
  }

  await c.query(
    `update infringements set status = 'issued', officer_number = $14, handoff_id = $2, plate = $3, offence_code = $4, internal_variant = $5, variant_source = $6, shortfall_minutes = $7,
       time_from = $8, time_to = $9, issued_at = $10, offence_at = $15, location = $11, record = $12, reissue_of = $13, case_class = $16, updated_at = now(), change_no = nextval('change_seq')
     where number = $1`,
    [
      number, r.handoffId, String((handoff.vehicle as { registration?: string }).registration ?? ''), r.offenceCode, variant, variant ? 'derived' : null, shortfall,
      new Date(r.timeFrom), r.timeTo ? new Date(r.timeTo) : null, new Date(r.issuedAt), JSON.stringify(handoff.location ?? null), JSON.stringify(r), r.reissueOf ?? null,
      r.officerNumber, r.offenceAt ? new Date(r.offenceAt) : null, caseClass(r, !!opts.testServer),
    ],
  );
  await event(c, number, { actor: r.officerNumber, role: 'officer', action: 'issued', from: 'allocated', to: 'issued', data: { offenceCode: r.offenceCode, overridden: r.offenceOverridden, reissueOf: r.reissueOf ?? null, handoffContract: contract.profile, testServer: !!opts.testServer } });
  return { number, status: 'issued' };
}

const same = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && Date.parse(a) === Date.parse(b);

/**
 * The four infringement times (owner, 15/12/2026; docs/INFRINGEMENT-TIMES.md), re-derived from the
 * hand-off rather than trusted: time from, offence time, time to (701 only, equal to issued).
 */
function timesRefusalFor(h: InfringementHandoff, r: IssuedRecord): { code: string; message: string } | null {
  const want = noticeTimesFor(h, r.offenceCode, r.issuedAt);
  if (!same(r.timeFrom, want.timeFrom)) return { code: 'time_from', message: `Time from must be the first sighting ${want.timeFrom}.` };
  if (!same(r.offenceAt, want.offenceAt)) return { code: 'offence_time', message: `Offence time must be ${want.offenceAt}.` };
  if (r.offenceCode === '701' && !same(r.timeTo, r.issuedAt)) return { code: 'time_to', message: 'Time to must be the issue time for an overstay.' };
  if (r.offenceCode !== '701' && r.timeTo !== undefined) return { code: 'time_to', message: 'Time to applies to overstay (701) only.' };
  return null;
}

/**
 * No Parking (owner 27/12/2026): the second sighting must be past the time allowed to stop, and the
 * notice finalised no earlier than 5 minutes after the first (or the sign's own time when longer).
 */
function noParkingRefusal(h: InfringementHandoff, r: IssuedRecord): string | null {
  if (!(Date.parse(String(h.times.scanAt ?? h.times.timeTo)) >= Date.parse(offenceAtFor(h, '621')))) return 'The vehicle was not seen again after the time allowed in No Parking.';
  const opens = issueOpensFor(h, '621')!;
  return Date.parse(r.issuedAt) >= opens ? null : `A No Parking infringement cannot be issued before ${toLocalIso(opens)}.`;
}

/**
 * Records without an offence time were signed under the rule before 15/12/2026, by handsets on 1.6.2
 * or earlier. They are accepted only if issued before this date, which leaves time for every handset
 * to update and its offline queue to drain; later ones must carry the four times.
 */
export const LEGACY_TIMES_UNTIL = '2027-02-01T00:00:00+11:00';

/** Records signed before 15/12/2026 (no offence time): the rule they were issued under. */
function legacyTimesRefusal(h: InfringementHandoff, r: IssuedRecord): { code: string; message: string } | null {
  if (r.offenceCode === '728' || r.offenceCode === '621') return { code: 'offence_time', message: `${r.offenceCode} requires the offence time.` };
  const lockedFrom = legacyTimeFromFor(h, r.offenceCode);
  if (!same(r.timeFrom, lockedFrom)) return { code: 'time_from', message: `Time from must be the locked ${lockedFrom}.` };
  if (!(r.timeTo !== undefined && Date.parse(r.timeTo) >= Date.parse(r.timeFrom))) return { code: 'time_to', message: 'Time to is before time from.' };
  return null;
}

export const VOID_REASONS: readonly VoidReason[] = ['officer_error', 'permit_displayed', 'incorrect_offence', 'incorrect_vehicle_details', 'non_conforming_signage', 'other'];
