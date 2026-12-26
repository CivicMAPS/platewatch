/**
 * The make from the vehicle's logo, on the Android app (docs/superpowers/specs/2026-12-24-logo-reader-design.md,
 * step 3: a phone test, off unless switched on in Settings). Optional work, after the plate, its
 * alerts and the badge text: one photo at a time, and not while the phone is hot.
 */
import { logDiag } from './diagnostics';
import { cropCanvas, resizeCanvas } from './image';
import { searchArea } from './logoPhotos';
import { patrol } from './patrol';
import { within } from './photoQueue';
import type { Box } from './vehicleRead';

/** Why a logo gave no make: unsure; another make than those taught; no logo; too small; hot; the reader failed. */
export interface LogoRead {
  make: string;
  why: 'read' | 'unsure' | 'other' | 'none' | 'too_small' | 'hot' | 'failed';
  guess: string;
  /** Confidence in the name, and in where the logo is. */
  sure: number;
  found: number;
  durationMs: number;
}

/** Text and logo agree, or only one gives a make: that make. They disagree: none. */
export function combineMakes(text: string, logo: string): { make: string; makeSource?: 'logo' } {
  if (text && logo && text !== logo) return { make: '' };
  return text || !logo ? { make: text } : { make: logo, makeSource: 'logo' };
}

/** Longest edge of the picture handed to the reader. */
const MAX_EDGE = 800;

/** The picture above this plate where its logo is looked for (a JPEG data URL), or null when the photo has no room there. */
export function logoArea(frame: HTMLCanvasElement, plate: Box): string | null {
  const area = searchArea(plate, frame);
  return area && resizeCanvas(cropCanvas(frame, area), MAX_EDGE).toDataURL('image/jpeg', 0.92);
}

export interface LogoJob {
  plate: string;
  area: string;
  /** The make badge text gave, or ''. */
  text: string;
  done(make: string, makeSource?: 'logo'): void;
}

export class LogoReads {
  private jobs: LogoJob[] = [];
  private hot = false;
  private readonly hotWaitMs: number;
  private readonly timeoutMs: number;
  private readonly limit: number;

  constructor(private readonly read: (area: string) => Promise<LogoRead>, o: { hotWaitMs?: number; timeoutMs?: number; limit?: number } = {}) {
    this.hotWaitMs = o.hotWaitMs ?? 30_000;
    this.timeoutMs = o.timeoutMs ?? 8_000;
    this.limit = o.limit ?? 40;
  }

  add(job: LogoJob): void {
    if (this.hot && job.text) return this.end(job, blank('hot'));
    this.jobs.push(job);
    // The first is being read: the oldest waiting gives way.
    if (this.jobs.length > this.limit) this.end(this.jobs.splice(1, 1)[0]!, blank('hot'));
    if (this.jobs.length === 1) void this.run();
  }

  private async run(): Promise<void> {
    for (let job = this.jobs[0]; job; job = this.jobs[0]) {
      const r = await within(this.read(job.area).catch(() => blank('failed')), this.timeoutMs, blank('failed'));
      this.hot = r.why === 'hot';
      if (this.hot) {
        // A make from text is not held back; the others wait for the phone to cool.
        const ready = this.jobs.filter((j) => j.text);
        this.jobs = this.jobs.filter((j) => !j.text);
        for (const j of ready) this.end(j, r);
        if (this.jobs.length) await new Promise((next) => { setTimeout(next, this.hotWaitMs); });
        continue;
      }
      this.jobs.shift();
      this.end(job, r);
    }
    this.hot = false;
  }

  private end(job: LogoJob, r: LogoRead): void {
    const { make, makeSource } = combineMakes(job.text, r.make);
    void logDiag('logo_read', { plate: job.plate, text: job.text, logo: r.make, make, why: r.why, guess: r.guess, sure: r.sure, found: r.found, durationMs: r.durationMs });
    job.done(make, makeSource);
  }
}

function blank(why: LogoRead['why']): LogoRead {
  return { make: '', why, guess: '', sure: 0, found: 0, durationMs: 0 };
}

/** One for the app, as patrolPhotos. */
export const logoReads = new LogoReads((image) => patrol.readLogo({ image }));
