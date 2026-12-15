import { describe, expect, it } from 'vitest';
import { amendmentProblem, applyAmendments, cleanChange, issuedPhotos, keptPhotos, reissueEvidence, scanPhotoId, type Amendment, type AmendmentChange } from '../src/lib/evidenceAmend';
import type { EvidencePhoto } from '../src/lib/types';

const photo = (id: string, role: EvidencePhoto['role'] = 'vehicle'): EvidencePhoto => ({
  id, role, capturedAt: '2026-12-15T10:00:00+11:00', sha256: id.padEnd(64, '0'), source: 'camera', mime: 'image/jpeg', bytes: 10,
});
const record = {
  handoff: { evidence: [{ scanId: 's1', role: 'first_sighting', sha256: 'a'.repeat(64) }, { scanId: 's2', role: 'current_scan', sha256: 'b'.repeat(64) }] },
  photos: [photo('p1', 'signage'), photo('affix', 'notice_affixed')],
};
const amend = (n: number, change: AmendmentChange): Amendment =>
  ({ id: `a${n}`, number: '1', officerNumber: '1234', at: `2026-12-15T11:0${n}:00+11:00`, ...change }) as Amendment;

describe('evidence amendments', () => {
  it('lists the signed photos: scan evidence, then wizard photos, never the affixed notice', () => {
    expect(issuedPhotos(record).map((p) => p.id)).toEqual([scanPhotoId('s1', 'first_sighting'), scanPhotoId('s2', 'current_scan'), 'p1']);
  });

  it('adds photos, marks removals without dropping them, and keeps later notes in order', () => {
    const state = applyAmendments(record, [
      amend(1, { kind: 'photo_added', photo: photo('p2') }),
      amend(2, { kind: 'photo_removed', photoId: 'p1', reason: 'Blurred' }),
      amend(3, { kind: 'note', text: 'Driver returned after service.' }),
    ]);
    expect(state.photos.map((p) => p.id)).toContain('p1');
    expect(state.photos.find((p) => p.id === 'p1')?.removed).toEqual({ at: '2026-12-15T11:02:00+11:00', by: '1234', reason: 'Blurred' });
    expect(keptPhotos(state).map((p) => p.id)).toEqual(['scan:s1:first_sighting', 'scan:s2:current_scan', 'p2']);
    expect(state.photos.at(-1)).toMatchObject({ id: 'p2', origin: 'added', addedAt: '2026-12-15T11:01:00+11:00' });
    expect(state.notes).toEqual([{ id: 'a3', at: '2026-12-15T11:03:00+11:00', by: '1234', text: 'Driver returned after service.' }]);
  });

  it('a reissue starts from the evidence as amended (Codex review, PR 79)', () => {
    const out = reissueEvidence(record, [
      amend(1, { kind: 'photo_added', photo: photo('p2') }),
      amend(2, { kind: 'photo_removed', photoId: 'p1', reason: 'Blurred' }),
      amend(3, { kind: 'photo_removed', photoId: scanPhotoId('s1', 'first_sighting'), reason: 'Wrong car' }),
    ]);
    expect(out.evidence.map((e) => e.scanId)).toEqual(['s2']);
    expect(out.photos.map((p) => p.id)).toEqual(['p2']);
    expect(reissueEvidence(record, []).photos.map((p) => p.id)).toEqual(['p1']);
  });

  it('keeps at least three photos', () => {
    const three = applyAmendments(record, []);
    expect(amendmentProblem('issued', three, { kind: 'photo_removed', photoId: 'p1', reason: 'Blurred' })).toMatch(/At least 3/);
    const four = applyAmendments(record, [amend(1, { kind: 'photo_added', photo: photo('p2') })]);
    expect(amendmentProblem('issued', four, { kind: 'photo_removed', photoId: 'p1', reason: 'Blurred' })).toBeNull();
    expect(amendmentProblem('issued', four, { kind: 'photo_removed', photoId: 'p1', reason: ' ' })).toMatch(/reason/);
    expect(amendmentProblem('issued', four, { kind: 'photo_removed', photoId: 'nope', reason: 'x' })).toMatch(/not on this/);
  });

  it('refuses changes to a voided or unissued infringement, empty notes and duplicate photos', () => {
    const state = applyAmendments(record, []);
    expect(amendmentProblem('voided', state, { kind: 'note', text: 'x' })).toMatch(/voided/);
    expect(amendmentProblem('cancelled', state, { kind: 'note', text: 'x' })).toMatch(/Only an issued/);
    expect(amendmentProblem('issued', state, { kind: 'note', text: '  ' })).toMatch(/Write/);
    expect(amendmentProblem('issued', state, { kind: 'photo_added', photo: photo('p1') })).toMatch(/already/);
    expect(amendmentProblem('issued', state, { kind: 'photo_added', photo: photo('p9', 'notice_affixed') })).toMatch(/Choose/);
    expect(amendmentProblem('void_requested', state, { kind: 'note', text: 'ok' })).toBeNull();
  });

  it('ignores a second removal of the same photo and trims text before signing', () => {
    const state = applyAmendments(record, [
      amend(1, { kind: 'photo_removed', photoId: 'p1', reason: 'first' }),
      amend(2, { kind: 'photo_removed', photoId: 'p1', reason: 'second' }),
    ]);
    expect(state.photos.find((p) => p.id === 'p1')?.removed?.reason).toBe('first');
    expect(cleanChange({ kind: 'note', text: '  hi  ' })).toEqual({ kind: 'note', text: 'hi' });
  });
});
