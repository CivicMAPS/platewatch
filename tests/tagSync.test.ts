import { describe, expect, it } from 'vitest';
import { deleteFlag, dropFlagIf, getFlag, getFlagRemoval, getOutbox, putFlag } from '../src/lib/db';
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
    await putFlag(flag(200));
    expect(await getFlagRemoval('TAG9')).toBeUndefined();
  });

  it('a pulled removal drops only a tag made before it', async () => {
    await putFlag(flag(200));
    expect(removalApplies(undefined, 300)).toBe(false);
    expect(await dropFlagIf('TAG9', (f) => removalApplies(f, 150))).toBe(false);
    expect(await getFlag('TAG9')).toBeDefined();
    expect(await dropFlagIf('TAG9', (f) => removalApplies(f, 250))).toBe(true);
    expect(await getFlag('TAG9')).toBeUndefined();
  });
});
