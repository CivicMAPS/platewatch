/**
 * The alert side of a multi-capture run (1.6.0): one action alert at a time. While one is open, or
 * while a plate is open in the result screen, the camera keeps reading into the queue (owner
 * 12/12/2026, Q1) and later action alerts wait; they are shown one at a time when the run resumes.
 * Confirmations are visual only and never stack on an open alert.
 */
import type { AlertSpec, ButtonId, ConfirmSpec } from './patrolAlert';

export interface AlertOutput<T> {
  show(spec: AlertSpec, item: T): Promise<void>;
  close(): Promise<void>;
  confirm(spec: ConfirmSpec): Promise<void>;
}

export class PatrolAlerts<T> {
  private open: { spec: AlertSpec; item: T } | null = null;
  private waiting: { spec: AlertSpec; item: T }[] = [];
  /** A plate is open in the result screen: the banner is not shown until the run resumes. */
  private held = false;

  constructor(private readonly out: AlertOutput<T>) {}

  /** The alert on screen, if any. */
  get current(): AlertSpec | null { return this.open?.spec ?? null; }
  /** Alerts waiting their turn. */
  get pending(): number { return this.waiting.length; }
  /** True while an alert is open or a plate is being worked in the result screen. */
  get paused(): boolean { return !!this.open || this.held; }

  /** An action alert: shown now, or after the open one is answered. */
  async raise(spec: AlertSpec, item: T): Promise<void> {
    if (this.open?.spec.id === spec.id || this.waiting.some((w) => w.spec.id === spec.id)) return;
    if (this.paused) {
      // Officer safety: a hot-list alert goes ahead of waiting parking alerts (after other hot ones).
      const at = spec.tone === 'hot' ? this.waiting.findIndex((w) => w.spec.tone !== 'hot') : -1;
      if (at < 0) this.waiting.push({ spec, item });
      else this.waiting.splice(at, 0, { spec, item });
      return;
    }
    this.open = { spec, item };
    await this.out.show(spec, item);
  }

  /** A brief confirmation; dropped while paused (the plate is queued for review either way). */
  async confirm(spec: ConfirmSpec): Promise<boolean> {
    if (this.paused) return false;
    await this.out.confirm(spec);
    return true;
  }

  /**
   * The officer answered the open alert. Returns its item, or undefined for a stale answer. The
   * banner closes; the next alert is not shown until `resume()`.
   */
  async answer(id: string, _button: ButtonId): Promise<T | undefined> {
    if (!this.open || this.open.spec.id !== id) return undefined;
    const { item } = this.open;
    this.open = null;
    this.held = true;
    await this.out.close();
    return item;
  }

  /** The run carries on: the next waiting alert, if any, is shown. */
  async resume(): Promise<void> {
    this.held = false;
    const next = this.waiting.shift();
    if (!next) return;
    this.open = next;
    await this.out.show(next.spec, next.item);
  }

  /** Point an alert at another item (two captures of one car merged into the kept one). */
  retarget(match: (item: T) => boolean, to: T): void {
    if (this.open && match(this.open.item)) this.open.item = to;
    for (const w of this.waiting) if (match(w.item)) w.item = to;
  }

  /** Drop waiting alerts for an item (merged into another capture, or already worked). */
  forget(match: (item: T) => boolean): void {
    this.waiting = this.waiting.filter((w) => !match(w.item));
  }

  /** The run ended: anything unanswered is reviewed with the queue. */
  reset(): void {
    this.open = null;
    this.waiting = [];
    this.held = false;
  }
}
