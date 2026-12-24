import { describe, expect, it, vi } from 'vitest';

// Native file writes go across the Capacitor bridge a chunk at a time (WebView crash on a full
// export with scans: one base64 string of the whole backup ran the WebView out of memory).
const calls: { op: 'write' | 'append'; data: string }[] = [];
let cached: string[] = [];
let failAt: 'write' | 'append' | null = null;
const share = vi.fn(async () => undefined);
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Filesystem: {
    writeFile: async (o: { path: string; data: string }) => { calls.push({ op: 'write', data: o.data }); cached.push(o.path); if (failAt === 'write') throw new Error('disk full'); return { uri: 'file:///cache/out.json' }; },
    readdir: async () => ({ files: cached.map((name) => ({ name })) }),
    deleteFile: async (o: { path: string }) => { if (!cached.includes(o.path)) throw new Error('no such file'); cached.splice(cached.indexOf(o.path), 1); },
    appendFile: async (o: { data: string }) => { if (failAt === 'append') throw new Error('disk full'); calls.push({ op: 'append', data: o.data }); },
  },
}));
vi.mock('@capacitor/share', () => ({ Share: { share: () => share() } }));

vi.mock('@capacitor/core', async (original) => { const m = await original<typeof import('@capacitor/core')>(); return { ...m, Capacitor: { ...m.Capacitor, isNativePlatform: () => true } }; });

const { WRITE_CHUNK_BYTES, removeCacheFiles, saveFile, writeCacheFile } = await import('../src/lib/files');

class Reader {
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  error = null;
  readAsDataURL(b: Blob) {
    void b.arrayBuffer().then((buf) => { this.result = `data:${b.type};base64,${Buffer.from(buf).toString('base64')}`; this.onload?.(); });
  }
}

describe('writing a large file natively', () => {
  it('sends it in chunks of whole base64 that reassemble to the original bytes', async () => {
    vi.stubGlobal('FileReader', Reader);
    calls.length = 0;
    const bytes = new Uint8Array(WRITE_CHUNK_BYTES * 2 + 1234).map((_, i) => (i * 31) % 256);
    const uri = await writeCacheFile(new Blob([bytes]), 'out.json');
    expect(uri).toBe('file:///cache/out.json');
    expect(calls.map((c) => c.op)).toEqual(['write', 'append', 'append']);
    expect(calls.every((c) => c.data.length <= (WRITE_CHUNK_BYTES / 3) * 4)).toBe(true);
    const back = Buffer.concat(calls.map((c) => Buffer.from(c.data, 'base64')));
    expect(back.equals(Buffer.from(bytes))).toBe(true);
    vi.unstubAllGlobals();
  });

  it('an empty file is still written once', async () => {
    vi.stubGlobal('FileReader', Reader);
    calls.length = 0;
    await writeCacheFile(new Blob([]), 'empty.json');
    expect(calls).toEqual([{ op: 'write', data: '' }]);
    vi.unstubAllGlobals();
  });
});

it.each(['write', 'append'] as const)('a file whose %s fails is removed, never shared, and the error kept (review of #155)', async (op) => {
  vi.stubGlobal('FileReader', Reader);
  cached = ['backup.json'];
  failAt = op;
  const blob = new Blob([new Uint8Array(WRITE_CHUNK_BYTES + 1)]);
  await expect(saveFile(blob, 'platewatch-logo-photos-1.zip')).rejects.toThrow('disk full');
  expect(cached).toEqual(['backup.json']);
  expect(share).not.toHaveBeenCalled();
  failAt = null;
  await expect(saveFile(blob, 'platewatch-logo-photos-2.zip')).resolves.toBe('shared');
  expect(cached).toEqual(['backup.json', 'platewatch-logo-photos-2.zip']);
  vi.unstubAllGlobals();
});

it('every earlier logo export goes, from this run of the app or another; nothing else does (review of #155)', async () => {
  cached = ['platewatch-logo-photos.zip', 'platewatch-logo-photos-1.zip', 'platewatch-logo-photos-2.zip', 'backup.json'];
  await removeCacheFiles((n) => /^platewatch-logo-photos.*\.zip$/.test(n) && n !== 'platewatch-logo-photos-2.zip');
  expect(cached).toEqual(['platewatch-logo-photos-2.zip', 'backup.json']);
});
