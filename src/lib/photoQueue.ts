/**
 * Background reads of patrol photos (the make, for reads accepted without review): one at a time,
 * each photo released once. Optional work, so it never holds the patrol's photos: a read that does
 * not end in time releases its photo and those waiting, and a new patrol clears the queue (review PW07).
 */
export interface PhotoJob { read(): Promise<void>; release(): void }

/** `work`, or `late` when it takes longer than `ms`. */
export function within<T>(work: Promise<T>, ms: number, late: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<T>((r) => { timer = setTimeout(() => r(late), ms); })]).finally(() => clearTimeout(timer));
}

export class PhotoQueue {
  /** The first is being read. */
  private jobs: PhotoJob[] = [];
  constructor(private readonly timeoutMs = 8_000) {}

  add(job: PhotoJob): void {
    this.jobs.push(job);
    if (this.jobs.length === 1) void this.run();
  }

  /** Release every photo now, read or not. */
  clear(): void {
    for (const job of this.jobs.splice(0)) job.release();
  }

  private async run(): Promise<void> {
    for (let job = this.jobs[0]; job; job = this.jobs[0]) {
      const ended = await within(job.read().then(() => true, () => true), this.timeoutMs, false);
      // Cleared meanwhile: anything queued since has its own run.
      if (this.jobs[0] !== job) return;
      if (!ended) { this.clear(); return; }
      this.jobs.shift();
      job.release();
    }
  }
}

/** One for the app: leaving and reopening the scan screen does not start a second reader. */
export const patrolPhotos = new PhotoQueue();
