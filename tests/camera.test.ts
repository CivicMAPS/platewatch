import { afterEach, describe, expect, it, vi } from 'vitest';
import { CameraController } from '../src/lib/camera';

/** A camera with a torch; records every constraint applied to its track. */
function fakeCamera() {
  const applied: unknown[] = [];
  const track = {
    readyState: 'live',
    getCapabilities: () => ({ torch: true }),
    applyConstraints: async (c: unknown) => { applied.push(c); },
    stop: () => { track.readyState = 'ended'; },
  };
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
  const video = { srcObject: null as unknown, muted: false, setAttribute: () => undefined, play: async () => undefined };
  return { applied, video: video as unknown as HTMLVideoElement };
}

const torchConstraints = (applied: unknown[]) =>
  applied.flatMap((c) => ((c as { advanced?: Record<string, unknown>[] }).advanced ?? []).filter((a) => 'torch' in a));

afterEach(() => vi.unstubAllGlobals());

describe('torch (field test item 4)', () => {
  it('a fresh camera start leaves the torch off and reports it available', async () => {
    const { applied, video } = fakeCamera();
    const camera = new CameraController();
    const caps = await camera.start(video);
    expect(caps.torch).toBe(true);
    expect(camera.torchOn).toBe(false);
    expect(torchConstraints(applied)).toEqual([]);
  });

  it('the toggle switches the torch on the track, and a camera restart starts it off again', async () => {
    const { applied, video } = fakeCamera();
    const camera = new CameraController();
    await camera.start(video);
    expect(await camera.setTorch(true)).toBe(true);
    expect(await camera.setTorch(false)).toBe(false);
    expect(torchConstraints(applied)).toEqual([{ torch: true }, { torch: false }]);
    await camera.setTorch(true);
    await camera.stop();
    expect(camera.torchOn).toBe(false);
    await camera.start(video);
    expect(camera.torchOn).toBe(false);
  });
});
