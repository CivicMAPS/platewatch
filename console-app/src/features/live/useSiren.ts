import { useEffect, useSyncExternalStore } from 'react';
import type { Alert } from './alerts';
import { siren } from './sirenAudio';

/**
 * Audible alarm until acknowledged: a Code 1 siren, or, for a soft Code 1 waiting for this console, a
 * softer repeating chime. As the current console. Returns whether the browser is holding the sound off.
 */
export function useSiren(alerts: Alert[]): boolean {
  const blocked = useSyncExternalStore(siren.onChange, siren.blocked);
  useEffect(() => {
    if (!blocked) return;
    const unlock = () => void siren.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, [blocked]);
  const mine = alerts.filter((a) => a.status === 'active' && a.forMe);
  const mode = mine.some((a) => a.kind === 'code1') ? 'code1' : mine.some((a) => a.kind === 'soft_code1') ? 'soft' : null;
  useEffect(() => {
    if (!mode) return;
    const tones = mode === 'code1' ? { type: 'sawtooth' as const, freqs: [980, 740, 980], gain: 0.15, every: 2000 } : { type: 'sine' as const, freqs: [660, 880], gain: 0.1, every: 4000 };
    const beep = () => void siren.play(tones);
    beep();
    const t = setInterval(beep, tones.every);
    document.documentElement.dataset.siren = mode;
    return () => { clearInterval(t); delete document.documentElement.dataset.siren; };
    // `blocked`: sounds at once when a click turns the sound on during an alarm.
  }, [mode, blocked]);
  return blocked;
}
