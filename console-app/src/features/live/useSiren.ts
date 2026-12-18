import { useEffect } from 'react';
import type { Alert } from './alerts';

/**
 * Audible alarm until acknowledged (the browser needs one click on the page first): a Code 1 siren,
 * or, for a soft Code 1 waiting for this console, a softer repeating chime. As the current console.
 */
let audio: AudioContext | null = null;
export function useSiren(alerts: Alert[]) {
  const mine = alerts.filter((a) => a.status === 'active' && a.forMe);
  const mode = mine.some((a) => a.kind === 'code1') ? 'code1' : mine.some((a) => a.kind === 'soft_code1') ? 'soft' : null;
  useEffect(() => {
    if (!mode) return;
    const tones = mode === 'code1' ? { type: 'sawtooth' as const, freqs: [980, 740, 980], gain: 0.15, every: 2000 } : { type: 'sine' as const, freqs: [660, 880], gain: 0.1, every: 4000 };
    const beep = () => {
      try {
        audio ??= new AudioContext();
        const ctx = audio;
        tones.freqs.forEach((f, i) => {
          const o = ctx.createOscillator(); const g = ctx.createGain();
          o.type = tones.type; o.frequency.value = f; g.gain.value = tones.gain;
          o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + i * 0.3); o.stop(ctx.currentTime + i * 0.3 + 0.25);
        });
      } catch { /* no audio */ }
    };
    beep();
    const t = setInterval(beep, tones.every);
    document.documentElement.dataset.siren = mode;
    return () => { clearInterval(t); delete document.documentElement.dataset.siren; };
  }, [mode]);
}
