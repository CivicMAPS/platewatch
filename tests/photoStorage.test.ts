import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { localPhotos, prefixedPhotos } from '../server/photoStorage';

describe('photo storage', () => {
  const dirs: string[] = [];
  afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }); });

  it('prefixed local storage creates the context folder on first write', async () => {
    const root = join(await mkdtemp(join(tmpdir(), 'pw-photos-')), 'store');
    dirs.push(root);
    const bytes = Buffer.from('evidence');
    const ctx = prefixedPhotos(localPhotos(root), '0b8f0c1e-2a5d-4a8e-9f00-1c2d3e4f5a6b/');
    await ctx.put('evidence-abc', bytes, 'image/jpeg');
    expect(await ctx.get('evidence-abc')).toEqual(bytes);
    expect(await localPhotos(root).get('0b8f0c1e-2a5d-4a8e-9f00-1c2d3e4f5a6b/evidence-abc')).toEqual(bytes);
    expect((await stat(join(root, '0b8f0c1e-2a5d-4a8e-9f00-1c2d3e4f5a6b'))).mode & 0o777).toBe(0o700);
    await expect(localPhotos(root).get('evidence-abc')).rejects.toThrow();
  });

  it('refuses a prefix that could leave its folder', () => {
    expect(() => prefixedPhotos(localPhotos('/tmp/x'), '../')).toThrow();
    expect(() => prefixedPhotos(localPhotos('/tmp/x'), 'a/b/')).toThrow();
  });
});
