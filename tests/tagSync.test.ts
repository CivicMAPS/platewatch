import { describe, expect, it } from 'vitest';
import { acknowledgeFlagRemoval, deleteFlag, dropFlagIf, getFlag, getFlagRemoval, getOutbox, getQueuedFlag, putFlag } from '../src/lib/db';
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
