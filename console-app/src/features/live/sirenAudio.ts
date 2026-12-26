/**
 * The console's alarm sound. A browser holds a page's audio suspended until someone clicks or types on
 * the page, so a console reloaded and left open was silent for a Code 1, and nothing said so (owner's
 * field test, 26/12/2026). This knows whether the alarm can be heard, and turns it on at the first click.
 */
export interface Tones { type: OscillatorType; freqs: number[]; gain: number }

export class SirenAudio {
  private ctx: AudioContext | null = null;
  private listeners = new Set<() => void>();
  constructor(private make: () => AudioContext = () => new AudioContext()) {}

  private context(): AudioContext | null {
    if (this.ctx) return this.ctx;
    try {
      this.ctx = this.make();
      this.ctx.addEventListener('statechange', this.changed);
    } catch { /* no audio in this browser */ }
    return this.ctx;
  }
  private changed = () => { for (const f of this.listeners) f(); };

  /** True while an alarm would make no sound. */
  blocked = (): boolean => this.context()?.state !== 'running';

  onChange = (f: () => void): (() => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };

  /** Only works from a click or a key press; harmless otherwise. */
  async unlock(): Promise<void> {
    if (!this.blocked()) return;
    try { await this.context()?.resume(); } catch { /* still blocked: the page keeps saying so */ }
  }

  /** False when nothing sounded. Suspended, tones would pile up and burst out together once resumed. */
  play(t: Tones): boolean {
    const ctx = this.context();
    if (!ctx || ctx.state !== 'running') return false;
    t.freqs.forEach((f, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = t.type; o.frequency.value = f; g.gain.value = t.gain;
      o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + i * 0.3); o.stop(ctx.currentTime + i * 0.3 + 0.25);
    });
    return true;
  }
}

export const siren = new SirenAudio();
