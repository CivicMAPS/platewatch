// Owner's Code 1 field test, 26/12/2026: the console showed the alarm but made no sound. A browser holds
// a page's audio suspended until someone clicks or types on it, and nothing resumed it or said so.
import { expect, it, vi } from 'vitest';
import { SirenAudio } from '../console-app/src/features/live/sirenAudio';

function fakeContext(allowed: () => boolean) {
  const started: number[] = [];
  const listeners = new Set<() => void>();
  const ctx = {
    state: allowed() ? 'running' : 'suspended', currentTime: 0, destination: {},
    resume: vi.fn(async () => { if (allowed() && ctx.state !== 'running') { ctx.state = 'running'; for (const f of listeners) f(); } }),
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    createOscillator: () => ({ type: '', frequency: { value: 0 }, connect: (x: unknown) => x, start: (t: number) => started.push(t), stop: () => undefined }),
    createGain: () => ({ gain: { value: 0 }, connect: (x: unknown) => x }),
  };
  return { ctx, started };
}
const TONES = { type: 'sine' as const, freqs: [660, 880], gain: 0.1 };

it('says the siren is blocked before any click, and queues no tones to burst out later', () => {
  const { ctx, started } = fakeContext(() => false);
  const siren = new SirenAudio(() => ctx as unknown as AudioContext);
  expect(siren.blocked()).toBe(true);
  expect(siren.play(TONES)).toBe(false);
  expect(started).toHaveLength(0);
});

it('a click turns the sound on, tells the page, and the next beep sounds', async () => {
  let clicked = false;
  const { ctx, started } = fakeContext(() => clicked);
  const siren = new SirenAudio(() => ctx as unknown as AudioContext);
  const changed = vi.fn();
  siren.onChange(changed);
  expect(siren.blocked()).toBe(true);
  clicked = true;
  await siren.unlock();
  expect(siren.blocked()).toBe(false);
  expect(changed).toHaveBeenCalled();
  expect(siren.play(TONES)).toBe(true);
  expect(started).toHaveLength(2);
});

it('a browser without audio is reported as blocked, never as an error', async () => {
  const siren = new SirenAudio(() => { throw new Error('no audio'); });
  expect(siren.blocked()).toBe(true);
  await siren.unlock();
  expect(siren.play(TONES)).toBe(false);
});
