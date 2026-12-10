import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { addEvidencePhoto, discardEvidencePhotos, evidencePhotoBlob } from '../src/lib/evidencePhotos';

const jpeg = (text: string, lastModified?: number) => Object.assign(new Blob([text], { type: 'image/jpeg' }), lastModified ? { lastModified } : {});

describe('issue-wizard photos on the device (owner 09/12/2026)', () => {
  it('keeps the bytes unchanged and hashes them before anything else', async () => {
    const p = await addEvidencePhoto(jpeg('vehicle photo'), 'vehicle', 'camera', Date.parse('2026-12-09T10:00:00Z'));
    expect(p.sha256).toBe(createHash('sha256').update('vehicle photo').digest('hex'));
    expect(p).toMatchObject({ role: 'vehicle', source: 'camera', mime: 'image/jpeg', bytes: 13 });
    expect(p.fileTime).toBeUndefined();
    expect(await (await evidencePhotoBlob(p.id))!.text()).toBe('vehicle photo');
  });

  it('a camera photo takes its shutter time from the file when it is minutes old, else says it was only added (Codex review, PR 27)', async () => {
    const handed = Date.parse('2026-12-09T10:00:00Z');
    const shot = await addEvidencePhoto(jpeg('just taken', handed - 45_000), 'vehicle', 'camera', handed);
    expect(shot).toMatchObject({ timeSource: 'shutter' });
    expect(Date.parse(shot.capturedAt)).toBe(handed - 45_000);
    expect(Date.parse(shot.addedAt!)).toBe(handed);
    const old = await addEvidencePhoto(jpeg('an hour old', handed - 3_600_000), 'vehicle', 'camera', handed);
    expect(old).toMatchObject({ timeSource: 'added' });
    expect(Date.parse(old.capturedAt)).toBe(handed);
    const future = await addEvidencePhoto(jpeg('clock ahead', handed + 60_000), 'vehicle', 'camera', handed);
    expect(future.timeSource).toBe('added');
    const none = await addEvidencePhoto(jpeg('no file time'), 'vehicle', 'camera', handed);
    expect(none.timeSource).toBe('added');
    const up = await addEvidencePhoto(jpeg('gallery', handed - 45_000), 'signage', 'upload', handed);
    expect(up.timeSource).toBe('added');
  });

  it('an upload keeps the file time and claims no place', async () => {
    const p = await addEvidencePhoto(jpeg('from gallery', Date.parse('2026-12-09T09:30:00Z')), 'signage', 'upload');
    expect(p.fileTime && Date.parse(p.fileTime)).toBe(Date.parse('2026-12-09T09:30:00Z'));
    expect(p.location).toBeUndefined();
  });

  it('refuses what is not a photo, and discards on request', async () => {
    await expect(addEvidencePhoto(new Blob(['x'], { type: 'text/plain' }), 'other', 'upload')).rejects.toThrow('photo');
    await expect(addEvidencePhoto(new Blob([], { type: 'image/jpeg' }), 'other', 'upload')).rejects.toThrow('empty');
    const p = await addEvidencePhoto(jpeg('gone'), 'plate', 'upload');
    await discardEvidencePhotos([p.id]);
    expect(await evidencePhotoBlob(p.id)).toBeUndefined();
  });
});
