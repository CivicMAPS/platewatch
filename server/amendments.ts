/**
 * Evidence amendments from the issuing device (owner 15/12/2026; src/lib/evidenceAmend.ts): a photo
 * added or removed (at least three stay) or a note for the prosecutions and review teams.
 *
 * Checked in one transaction, like an issue statement (server/verify.ts):
 *  1. the device key is registered and approved, and is the key that issued the number;
 *  2. the statement signs this amendment and verifies against that key;
 *  3. it chains onto the number's last accepted amendment, or its issue statement (no gaps, no forks).
 * Checks 1–3 refuse it outright. The business rules (status, at least three photos, a reason, the
 * note's length) are checked against the amendments already accepted: one that breaks them is still
 * kept in the number's chain, marked refused and without effect, so later ones still chain.
 */
import { applyAmendments, amendmentProblem, AMEND_ROLES, NOTE_MAX, REASON_MAX, type Amendment } from '../src/lib/evidenceAmend';
import { canonical, sha256Hex, verifyStatement, type AmendStatement, type Signed } from '../src/lib/inNumber';
import type { IssuedRecord } from '../src/lib/types';
import type { Tx } from './db';
import { HttpError } from './http';
import { recordInfringementEvent } from './verify';

export interface AmendmentIn {
  amendment: Amendment;
  signed: Signed<AmendStatement>;
}

export interface AmendmentResult {
  id: string;
  seq: number;
  status: 'accepted' | 'refused';
  refusal?: string;
}

const HEX64 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Shape only; the signature covers the content. */
function wellFormed(a: Amendment, number: string): string | null {
  if (!a || typeof a !== 'object') return 'Amendment missing.';
  if (typeof a.id !== 'string' || !UUID.test(a.id)) return 'Amendment id must be a UUID.';
  if (a.number !== number) return 'Amendment is for another infringement.';
  if (typeof a.officerNumber !== 'string' || a.officerNumber.length > 12) return 'Officer number missing.';
  if (typeof a.at !== 'string' || !Number.isFinite(Date.parse(a.at))) return 'Amendment time missing.';
  if (a.kind === 'note') return typeof a.text === 'string' && a.text.length <= NOTE_MAX ? null : 'Note missing or too long.';
  if (a.kind === 'photo_removed') return typeof a.photoId === 'string' && a.photoId.length <= 200 && typeof a.reason === 'string' && a.reason.length <= REASON_MAX ? null : 'Removal needs a photo and a reason.';
  if (a.kind === 'photo_added') {
    const p = a.photo;
    if (!p || typeof p.id !== 'string' || p.id.length > 64 || !HEX64.test(String(p.sha256)) || typeof p.mime !== 'string' || !AMEND_ROLES.includes(p.role)) return 'Photo needs an id, role, type and SHA-256.';
    return null;
  }
  return 'Unknown amendment kind.';
}

/** Accepted amendments on a number, oldest first (refused ones are left out: they had no effect). */
export async function acceptedAmendments(q: Pick<Tx, 'query'>, number: string): Promise<Amendment[]> {
  return (await q.query<{ amendment: Amendment }>('select amendment from infringement_amendments where number = $1 and refusal is null order by seq', [number])).rows.map((r) => r.amendment);
}

export async function acceptAmendment(c: Tx, number: string, keyId: string, input: AmendmentIn): Promise<AmendmentResult> {
  const { amendment: a, signed } = input ?? ({} as AmendmentIn);
  const st = signed?.statement;
  if (!st || st.type !== 'amend' || st.v !== 1) throw new HttpError(422, 'invalid', 'Amendment statement missing.');
  if (st.number !== number) throw new HttpError(422, 'invalid', 'Statement is for another infringement.');
  if (st.keyId !== keyId) throw new HttpError(422, 'key_mismatch', 'Statement was not made with this device key.');
  const shape = wellFormed(a, number);
  if (shape) throw new HttpError(422, 'invalid', shape);
  if ((await sha256Hex(canonical(st))) !== signed.hash) throw new HttpError(422, 'hash_mismatch', 'Amendment hash does not match the statement.');
  if ((await sha256Hex(canonical(a))) !== st.amendmentHash) throw new HttpError(422, 'amendment_hash', 'The amendment does not match the signed hash.');

  // Sent again (the reply was lost): the answer it got the first time.
  const seen = (await c.query<{ id: string; seq: number; refusal: string | null }>('select id, seq, refusal from infringement_amendments where hash = $1', [signed.hash])).rows[0];
  if (seen) return { id: seen.id, seq: seen.seq, status: seen.refusal ? 'refused' : 'accepted', ...(seen.refusal ? { refusal: seen.refusal } : {}) };

  const dev = (await c.query<{ public_jwk: JsonWebKey; status: string }>('select public_jwk, status from devices where key_id = $1', [keyId])).rows[0];
  if (!dev) throw new HttpError(404, 'unknown_device', 'This device key is not registered.');
  if (dev.status !== 'approved') throw new HttpError(403, 'device_not_approved', `Device key ${keyId} is ${dev.status}.`);
  const inf = (await c.query<{ key_id: string; status: string; record: IssuedRecord | null }>('select key_id, status, record from infringements where number = $1 for update', [number])).rows[0];
  if (!inf) throw new HttpError(404, 'not_found', 'No such infringement (sync the issue first).');
  if (inf.key_id !== keyId) throw new HttpError(403, 'forbidden', 'Only the issuing device can change its evidence.');
  const issue = (await c.query<{ hash: string }>("select hash from statements where number = $1 and type = 'issue'", [number])).rows[0];
  if (!issue) throw new HttpError(409, 'not_issued', 'Sync the issue before its amendments.');
  if (!(await verifyStatement(dev.public_jwk, signed))) throw new HttpError(422, 'bad_signature', 'Amendment signature does not verify.');
  const last = (await c.query<{ hash: string; seq: number }>('select hash, seq from infringement_amendments where number = $1 order by seq desc limit 1', [number])).rows[0];
  const expected = last?.hash ?? issue.hash;
  if (st.prevHash !== expected) throw new HttpError(409, 'chain_break', 'Amendment does not follow the last one accepted for this infringement.', { expectedPrevHash: expected });
  if ((await c.query('select 1 from infringement_amendments where id = $1', [a.id])).rowCount) throw new HttpError(409, 'duplicate', 'Amendment id already used.');

  // A number the backend rejected has its issue statement in the chain but no valid record: refused below.
  const state = applyAmendments(inf.record ?? { handoff: {}, photos: [] }, await acceptedAmendments(c, number));
  const refusal = amendmentProblem(inf.status, state, a);
  const seq = (last?.seq ?? 0) + 1;
  await c.query(
    `insert into infringement_amendments (id, number, seq, key_id, hash, prev_hash, kind, officer_number, amended_at, statement, signature, amendment, refusal)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [a.id, number, seq, keyId, signed.hash, st.prevHash, a.kind, a.officerNumber, new Date(a.at), JSON.stringify(st), signed.signature, JSON.stringify(a), refusal],
  );
  const action = a.kind === 'note' ? 'note_added' : a.kind;
  await recordInfringementEvent(c, number, {
    actor: a.officerNumber, role: 'officer', action: refusal ? `${action}_refused` : action, reason: refusal ?? (a.kind === 'photo_removed' ? a.reason : null),
    data: { amendment: a.id, ...(a.kind === 'note' ? {} : { photo: a.kind === 'photo_added' ? a.photo.id : a.photoId }) },
  });
  if (!refusal) await c.query("update infringements set updated_at = now(), change_no = nextval('change_seq') where number = $1", [number]);
  return { id: a.id, seq, status: refusal ? 'refused' : 'accepted', ...(refusal ? { refusal } : {}) };
}
