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

describe('handoff to the patrol camera (field test 2026-12-07 6.2)', () => {
  it('stop() resolves once the tracks have ended and the video has let go of the stream', async () => {
    const { video } = fakeCamera();
    const camera = new CameraController();
    await camera.start(video);
    const r = await camera.stop();
    expect(r).toMatchObject({ tracks: 1, ended: true });
    expect(video.srcObject).toBeNull();
    expect(camera.active).toBe(false);
  });

  it('a stop() while the camera is still opening waits for it and closes it', async () => {
    const track = { readyState: 'live', getCapabilities: () => ({}), applyConstraints: async () => undefined, stop: () => { track.readyState = 'ended'; } };
    const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
    let open!: () => void;
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => new Promise((res) => { open = () => res(stream); }) } });
    const video = { srcObject: null as unknown, muted: false, setAttribute: () => undefined, play: async () => undefined } as unknown as HTMLVideoElement;
    const camera = new CameraController();
    const starting = camera.start(video);
    const stopping = camera.stop();
    open();
    expect(await stopping).toMatchObject({ tracks: 1, ended: true });
    await starting;
    expect(track.readyState).toBe('ended');
    expect(camera.active).toBe(false);
  });
});
