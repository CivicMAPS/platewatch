/** Haptic + audible feedback. No audio files: tones are synthesised (CSP/offline friendly). */
import type { Settings } from './types';

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

let level = 1;

function tone(freq: number, startOffset: number, duration: number, type: OscillatorType = 'sine', gain = 0.25) {
  const ac = audio();
  if (!ac || level <= 0) return;
  gain *= level;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  const t0 = ac.currentTime + startOffset;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(g).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

export type FeedbackKind = 'shutter' | 'ok' | 'info' | 'warn' | 'alarm';

/**
 * Android app: alarms and warnings go to the native alarm channel instead (sound on silent and
 * through Do Not Disturb when it allows alarms; the officer's volume, not the phone's slider).
 */
export type AlarmOutput = (kind: 'alarm' | 'warn', volume: number, vibrate: boolean) => Promise<void>;
let alarmOutput: AlarmOutput | null = null;
export function setAlarmOutput(out: AlarmOutput | null): void {
  alarmOutput = out;
}

const VIBRATION: Record<FeedbackKind, number[]> = {
  shutter: [30],
  ok: [60],
  info: [40, 60, 40],
  warn: [200, 100, 200],
  alarm: [500, 150, 500, 150, 500, 150, 800],
};

/** Alert volume 0–100 (officer setting); older settings without one play at full level. */
export const volumeLevel = (v: number | undefined): number => (v === undefined || !Number.isFinite(v) ? 1 : Math.max(0, Math.min(100, v)) / 100);

export function feedback(kind: FeedbackKind, settings: Pick<Settings, 'vibrate' | 'sound'> & Partial<Pick<Settings, 'alertVolume'>>): void {
  level = volumeLevel(settings.alertVolume);
  if (alarmOutput && settings.sound && (kind === 'alarm' || kind === 'warn')) {
    // An older app without the native alarm: back to the tones below, from now on.
    alarmOutput(kind, Math.round(level * 100), !!settings.vibrate).catch(() => {
      alarmOutput = null;
      feedback(kind, settings);
    });
    return;
  }
  if (settings.vibrate && 'vibrate' in navigator) {
    try {
      navigator.vibrate(VIBRATION[kind]);
    } catch {
      /* ignored: vibration not permitted */
    }
  }
  if (!settings.sound) return;
  switch (kind) {
    case 'shutter':
      tone(1800, 0, 0.05, 'square', 0.08);
      break;
    case 'ok':
      tone(880, 0, 0.12);
      tone(1320, 0.12, 0.15);
      break;
    case 'info':
      tone(660, 0, 0.15);
      break;
    case 'warn':
      tone(520, 0, 0.2, 'triangle', 0.3);
      tone(520, 0.3, 0.2, 'triangle', 0.3);
      break;
    case 'alarm':
      for (let i = 0; i < 4; i++) {
        tone(980, i * 0.5, 0.22, 'sawtooth', 0.3);
        tone(740, i * 0.5 + 0.25, 0.22, 'sawtooth', 0.3);
      }
      break;
  }
}

/** Must be called from a user gesture once so later alerts can play. */
export function unlockAudio(): void {
  audio();
}
