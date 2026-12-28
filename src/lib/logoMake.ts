/**
 * The make from the vehicle's logo, on the Android app (docs/superpowers/specs/2026-12-24-logo-reader-design.md,
 * step 3: a phone test, off unless switched on in Settings). Optional work, after the plate, its
 * alerts and the badge text: one photo at a time, and not while the phone is critically hot.
 */
import { logDiag } from './diagnostics';
import { cropCanvas, resizeCanvas } from './image';
import { searchArea } from './logoPhotos';
import { patrol } from './patrol';
import { within } from './photoQueue';
import type { Box, MakeSource, Sighted } from './vehicleRead';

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

/** Text and logo agree, or only one gives a make: that make. They disagree: none, and `unclear` says so. */
export function combineMakes(text: string, logo: string): { make: string; makeSource?: 'logo' | 'unclear' } {
  if (text && logo && text !== logo) return { make: '', makeSource: 'unclear' };
  return text || !logo ? { make: text } : { make: logo, makeSource: 'logo' };
}

/**
 * The make a record saved at the read already has for good, shown as it is when the capture is
 * reviewed: the officer's, none when badge text and logo differed, or a badge read on patrol, which
 * the logo does not undo. null: none, or from the logo alone, so the photo's text and the logo
 * decide. `badge`: its own save may not have ended.
 */
export function makeOnRecord(saved: Sighted | undefined, badge: string): { make: string; source?: MakeSource } | null {
  if (!saved) return null;
  const { make = '', makeSource } = saved.vehicleRead ?? {};
  if (makeSource === 'officer' || (make && saved.vehicleSource === 'officer')) return { make, source: 'officer' };
  if (makeSource === 'unclear') return { make: '', source: 'unclear' };
  if (make && !makeSource) return { make };
  return badge ? { make: badge } : null;
}

/** Longest edge of the picture handed to the reader. */
const MAX_EDGE = 800;

/** The picture above this plate where its logo is looked for (a JPEG data URL), or null when the photo has no room there. */
export function logoArea(frame: HTMLCanvasElement, plate: Box): string | null {
  const area = searchArea(plate, frame);
  return area && resizeCanvas(cropCanvas(frame, area), MAX_EDGE).toDataURL('image/jpeg', 0.92);
}

/** The line on the patrol camera once a car's make is read: "Mazda (logo)". */
export const makeLine = (plate: string, make: string, source: string | undefined): { plate: string; text: string } => ({ plate, text: `${make} (${source === 'logo' ? 'logo' : 'badge'})` });

/** The logo read made while the patrol is still running, for a car with or without a record yet. */
export class LiveLogo {
  private make: string | null = null;
  private ended = false;
  /** The read itself while it is pending, for the review to add the photo's text to. It holds the picture: let go at the end. */
  job: LogoJob | null = null;
  private readonly waiting: { path: string; then: (make: string | null) => void }[] = [];
  /** The review, or the reads after the patrol, took this photo before its read ended: they fill the record. */
  handedOver = false;
  constructor(private readonly path: string) {}

  /** null: not read, so it is read again after the patrol. */
  end(make: string | null): void {
    this.make = make;
    this.ended = true;
    this.job = null;
    for (const w of this.waiting.splice(0)) w.then(this.known(w.path));
  }
  get pending(): boolean { return !this.ended; }
  /**
   * `then` with what `known(path)` says once the read ends; false when it has ended. Also for another
   * photo of the same car: its make must not depend on which came first, the read's end or the review.
   */
  whenRead(path: string, then: (make: string | null) => void): boolean {
    if (this.ended) return false;
    this.waiting.push({ path, then });
    return true;
  }
  handOver(): void { this.handedOver ||= this.make === null; }
  /** What the logo gave, '' for nothing; null when the photo at `path` still has to be read. */
  known(path: string): string | null { return this.make || (path === this.path ? this.make : null); }
}

/**
 * The photo's text, then what the patrol's logo read gave by the time the text is known: it can end
 * while the text is read, its make then saved already (Codex P2 on PR #201). When it has not ended,
 * `known` is null and it no longer fills the record: the caller reads the logo.
 */
export async function textThenLogo(live: LiveLogo | undefined, path: string, readText: () => Promise<string>): Promise<{ text: string; known: string | null }> {
  const text = await readText();
  const known = live?.known(path) ?? null;
  if (known === null) live?.handOver();
  return { text, known };
}

/**
 * What the logo of a capture opened in review gave, null when it still has to be read. A make from a
 * logo already on its record comes first: a second read could name another, which would be shown but
 * not saved (after a restart, or on a car whose first sighting gave the make).
 */
export function logoOnRecord(saved: (Sighted & { plate: string }) | undefined, plate: string, live: LiveLogo | undefined, path: string): string | null {
  const make = saved?.plate === plate && saved.vehicleRead?.makeSource === 'logo' ? saved.vehicleRead.make : '';
  if (!make) return live?.known(path) ?? null;
  live?.handOver();
  return make;
}

export interface LogoJob {
  plate: string;
  area: string;
  /** The make badge text gave, or ''. */
  text: string;
  /** `logo`: what the logo itself gave, '' for nothing; null when it was not read (hot, or the reader failed). */
  done(make: string, makeSource: 'logo' | 'unclear' | undefined, logo: string | null): void;
}

export class LogoReads {
  private jobs: LogoJob[] = [];
  /** A read's end can add a job itself: the runner already going takes it. */
  private running = false;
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
    if (!this.running) void this.run();
  }

  /** Text found since the job was added: with it the job is not held back by a hot phone. */
  withText(job: LogoJob, text: string): void {
    job.text = text;
    if (!text || !this.hot || !this.jobs.includes(job)) return;
    this.jobs = this.jobs.filter((j) => j !== job);
    this.end(job, blank('hot'));
  }

  private async run(): Promise<void> {
    this.running = true;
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
      // Ended by `withText` while it was tried again.
      if (!this.jobs.includes(job)) continue;
      this.jobs = this.jobs.filter((j) => j !== job);
      this.end(job, r);
    }
    // With nothing awaited since the last look at the jobs, so none is missed.
    this.hot = this.running = false;
  }

  private end(job: LogoJob, r: LogoRead): void {
    const { make, makeSource } = combineMakes(job.text, r.make);
    void logDiag('logo_read', { plate: job.plate, text: job.text, logo: r.make, make, why: r.why, guess: r.guess, sure: r.sure, found: r.found, durationMs: r.durationMs });
    job.done(make, makeSource, r.why === 'hot' || r.why === 'failed' ? null : r.make);
  }
}

/**
 * The make of a capture open in review while its logo is read. The officer never waits: a record
 * saved first gets no make, not even the one from text, as the logo may disagree with it (Codex P2
 * on PR #178). Every such record is filled when the read ends, or notes that the two differ.
 */
export class ReviewMake {
  private readonly saved: { id: string; plate: string }[] = [];
  private result: { make: string; source?: MakeSource } | null = null;

  /** `fill` rejects when the record is not there yet: it is asked again, `tries` times in all. */
  constructor(private readonly fill: (id: string, plate: string, make: string, source?: MakeSource) => Promise<unknown>, private readonly tries = 5, private readonly waitMs = 1_000) {}

  /** What was read, or null until the read ends. */
  get read(): { make: string; source?: MakeSource } | null { return this.result; }

  /** The make for a record about to be saved. */
  forRecord(id: string, plate: string): { make: string; source?: MakeSource } {
    if (!this.result) this.saved.push({ id, plate });
    return this.result ?? { make: '' };
  }

  end(make: string, source?: MakeSource): void {
    this.result = { make, source };
    if (make || source === 'unclear') for (const r of this.saved) void this.late(r.id, r.plate, make, source);
  }

  private async late(id: string, plate: string, make: string, source?: MakeSource): Promise<void> {
    for (let i = 1; ; i++) {
      try { await this.fill(id, plate, make, source); return; } catch { if (i >= this.tries) return; }
      await new Promise((next) => { setTimeout(next, this.waitMs); });
    }
  }
}

function blank(why: LogoRead['why']): LogoRead {
  return { make: '', why, guess: '', sure: 0, found: 0, durationMs: 0 };
}

/** One for the app, as patrolPhotos. */
export const logoReads = new LogoReads((image) => patrol.readLogo({ image }));
