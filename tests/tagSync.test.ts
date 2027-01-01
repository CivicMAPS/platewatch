import { describe, expect, it } from 'vitest';
import { acknowledgeFlagRemoval, applyRemoteFlag, deleteFlag, dropFlagIf, getFlag, getFlagRemoval, getOutbox, getQueuedFlag, putConfirmedFlag, putFlag } from '../src/lib/db';
import { removalApplies, TAG_REMOVAL_REASONS } from '../src/lib/tagSync';
import type { PlateFlag } from '../src/lib/types';

// WS3 4.3: tags sync through the outbox; removals made in CommandMAPS are pulled.
const flag = (createdAt: number): PlateFlag => ({ key: 'TAG9', plate: 'TAG9', kind: 'disability', createdAt, sourceScanId: 's', confirmedDay: '2026-11-29' });

describe('known-vehicle tag sync (WS3 4.3)', () => {
  it('the four CommandMAPS removal reasons, as decided', () => {
    expect(Object.values(TAG_REMOVAL_REASONS)).toEqual(['Permit no longer valid', 'Vehicle sold / plate transferred', 'Tagged in error', 'Other']);
  });

  it('a tag and its removal on the handset are queued; the removal keeps its reason until sent', async () => {
    await putFlag(flag(100));
    expect((await getOutbox()).some((o) => o.kind === 'flag' && o.id === 'TAG9')).toBe(true);
    await deleteFlag('TAG9', 'not_confirmed');
    expect(await getFlag('TAG9')).toBeUndefined();
    expect(await getFlagRemoval('TAG9')).toMatchObject({ reason: 'not_confirmed', plate: 'TAG9' });
    const removal = (await getFlagRemoval('TAG9'))!;
    await putFlag(flag(removal.at));
    const queued = (await getOutbox()).find((o) => o.kind === 'flag' && o.id === 'TAG9')!;
    expect(await getQueuedFlag(queued)).toEqual({ flag: flag(removal.at + 1), removal });
    expect(await acknowledgeFlagRemoval(queued)).toBe(true);
    expect(await getFlagRemoval('TAG9')).toBeUndefined();
    expect(await getQueuedFlag(queued)).toEqual({ flag: flag(removal.at + 1), removal: undefined });
  });

  it('removes only the tag the officer was shown, not one that took its place (review on #207)', async () => {
    const shown: PlateFlag = { ...flag(100), key: 'TAG11', plate: 'TAG11', kind: 'visitor' };
    const newer: PlateFlag = { ...shown, kind: 'emergency', createdAt: 200 };
    await putFlag(shown);
    expect(await applyRemoteFlag(newer)).toBe(true);
    expect(await deleteFlag('TAG11', 'not_confirmed', shown)).toBe(false);
    expect(await getFlag('TAG11')).toEqual(newer);
    expect(await getFlagRemoval('TAG11')).toBeUndefined();
    // Nor does confirming the old one put it back over the newer.
    await putConfirmedFlag({ ...shown, confirmedDay: '2026-11-30' });
    expect(await getFlag('TAG11')).toEqual(newer);
    expect(await deleteFlag('TAG11', 'not_confirmed', newer)).toBe(true);
    expect(await getFlagRemoval('TAG11')).toMatchObject({ tagCreatedAt: 200 });
    // While that removal waits to be sent, a tag made after the one removed still arrives.
    expect(await applyRemoteFlag({ ...newer, createdAt: 200 })).toBe(false);
    expect(await applyRemoteFlag({ ...newer, createdAt: 300 })).toBe(true);
  });

  it('a tag removed while it was shown is not put back by confirming it (review on #207)', async () => {
    const shown = { ...flag(100), key: 'TAG12', plate: 'TAG12', kind: 'emergency' as const };
    await putFlag(shown);
    expect(await dropFlagIf('TAG12', () => true)).toBe(true);
    const before = await getOutbox();
    await putConfirmedFlag({ ...shown, confirmedDay: '2026-11-30' });
    expect(await getFlag('TAG12')).toBeUndefined();
    expect(await getOutbox()).toEqual(before);
    // Still held: confirmed, and a later day confirmed elsewhere meanwhile stays.
    await putFlag(shown);
    await putConfirmedFlag({ ...shown, confirmedDay: '2026-11-30' });
    expect(await getFlag('TAG12')).toMatchObject({ confirmedDay: '2026-11-30' });
    await putConfirmedFlag(shown);
    expect(await getFlag('TAG12')).toMatchObject({ confirmedDay: '2026-11-30' });
  });

  it('a pulled removal drops only a tag made before it', async () => {
    const f = { ...flag(200), key: 'TAG10', plate: 'TAG10' };
    await putFlag(f);
    expect(removalApplies(undefined, 300)).toBe(false);
    expect(await dropFlagIf(f.key, (current) => removalApplies(current, 150))).toBe(false);
    expect(await getFlag(f.key)).toBeDefined();
    expect(await dropFlagIf(f.key, (current) => removalApplies(current, 250))).toBe(true);
    expect(await getFlag(f.key)).toBeUndefined();
  });
});
