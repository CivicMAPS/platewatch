import { html, nothing, render, type TemplateResult } from 'lit-html';
import { getList, getScan, getSettings, saveSettings } from '../lib/db';
import { configureDiagnostics } from '../lib/diagnostics';
import { NavStack, type NavEntry, type NavState } from '../lib/navStack';
import type { Settings } from '../lib/types';
import { DEFAULT_SETTINGS } from '../lib/types';
import { icon, type IconName } from './components';
import { needsAction, noticePath, notices, type Notice, type NoticeAbout, type NoticeTone } from './notices';

export interface View {
  render(): TemplateResult;
  mount?(): void | Promise<void>;
  unmount?(): void | Promise<void>;
  /** What the page needs to open as it was left; it and the scroll position come back with Back (`app.kept`). */
  keep?(): unknown;
  /** Asked before a notification opens another page: false stays here. A page with nothing to lose has none. */
  mayLeave?(): Promise<boolean>;
}

export type ViewFactory = (params: Record<string, string>, app: App) => View;

interface Route {
  pattern: RegExp;
  keys: string[];
  factory: ViewFactory;
}

export type ToastTone = NoticeTone;

interface Toast {
  id: number;
  message: string;
  tone: ToastTone;
  ms: number;
}

/** Pause between on-screen messages, so they never swarm the screen (owner 11/12/2026). */
const TOAST_GAP_MS = 900;

interface ConfirmRequest {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  /** A second answer beside `confirmLabel`; Cancel then sits below both. */
  otherLabel?: string;
  danger: boolean;
  /** Status pill above the title (colour + icon + text), e.g. HOT LIST (WF-S33 33e). */
  status?: TemplateResult;
  resolve: (ok: boolean | 'other') => void;
}

/** The bell list: severity on the left edge only, so the list stays quiet. */
const NOTICE_EDGE: Record<ToastTone, string> = {
  info: 'border-l-pending text-pending-strong',
  success: 'border-l-active text-active-strong',
  warn: 'border-l-alert text-alert-strong',
  error: 'border-l-alert text-alert-strong',
};

/** Border by severity (CivicMAPS design system): amber = needs the officer, green = done, blue =
 *  information. Colour + icon + text, never red (Code 1 only). Only amber ones show on screen. */
const TOAST_STYLE: Record<ToastTone, { cls: string; icon: IconName }> = {
  info: { cls: 'border-pending text-pending-strong', icon: 'info' },
  success: { cls: 'border-active text-active-strong', icon: 'checkCircle' },
  warn: { cls: 'border-alert text-alert-strong', icon: 'alert' },
  error: { cls: 'border-alert text-alert-strong', icon: 'alert' },
};

/** Apply the CivicMAPS theme tokens ([data-theme="dark"] = the design system's low-light theme). */
export function applyTheme(theme: Settings['theme']): void {
  const root = document.documentElement;
  if (theme === 'dark') root.dataset.theme = 'dark';
  else delete root.dataset.theme;
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--civic-primary-dark').trim() || '#0F1A32');
}

export class App {
  private routes: Route[] = [];
  private view: View | null = null;
  /** The one message on screen, and those waiting their turn. */
  private shown: Toast | null = null;
  private waiting: Toast[] = [];
  private toastTimer: number | undefined;
  private confirmReq: ConfirmRequest | null = null;
  private navToken = 0;
  private readonly startedAt = Date.now();
  private readonly nav = new NavStack();
  /** The history entry the open view belongs to. */
  private viewEntry: NavEntry | null = null;
  /** Where a finished form goes once the pages behind it are left. */
  private finishing: string | null = null;
  /** The page being left closed itself: it cannot be reached by going forward. */
  private closing = false;
  settings: Settings = DEFAULT_SETTINGS;

  constructor(private root: HTMLElement) {
    // The bell's count and list re-render the screen as messages arrive.
    notices.subscribe(() => this.update());
  }

  route(path: string, factory: ViewFactory): this {
    const keys: string[] = [];
    const pattern = new RegExp(
      '^' +
        path.replace(/\//g, '\\/').replace(/:([a-zA-Z]+)/g, (_, k: string) => {
          keys.push(k);
          return '([^/]+)';
        }) +
        '$',
    );
    this.routes.push({ pattern, keys, factory });
    return this;
  }

  async start(): Promise<void> {
    this.settings = await getSettings();
    applyTheme(this.settings.theme);
    configureDiagnostics(this.settings.diagnostics);
    // The app puts each page back where it was itself, after its lists have loaded.
    history.scrollRestoration = 'manual';
    window.addEventListener('hashchange', () => void this.resolve());
    await this.resolve();
  }

  async updateSettings(patch: Partial<Settings>): Promise<void> {
    this.settings = { ...this.settings, ...patch };
    if (patch.theme) applyTheme(patch.theme);
    configureDiagnostics(this.settings.diagnostics);
    await saveSettings(this.settings);
    this.update();
  }

  navigate(path: string, replace = false): void {
    const target = `#${path}`;
    if (location.hash === target) {
      void this.resolve();
      return;
    }
    if (!replace) {
      location.hash = target;
      return;
    }
    // A page that closes itself (deleted, finished) steps back to where it leads when that page is
    // right behind it, so Back never walks through a copy.
    if (this.nav.stepsTo(path)) {
      this.closing = true;
      history.back();
      return;
    }
    if (this.nav.pickersBehind()) {
      this.finishing = path;
      history.back();
      return;
    }
    history.replaceState(null, '', target);
    void this.resolve(true);
  }

  /** One step back, as the top arrow, Android's Back button and the swipe all do. */
  back(fallback = '/'): void {
    if (this.nav.canBack()) history.back();
    else this.navigate(fallback, true);
  }

  /** One step forward, only to a page already opened, and never to a camera or a form. */
  forward(): void {
    if (this.nav.canForward()) history.forward();
  }

  /** What the page left on this history entry the last time it was open; undefined when opened fresh. */
  kept<T>(): T | undefined {
    return this.nav.current.kept?.state as T | undefined;
  }

  private async resolve(replacing = false): Promise<void> {
    const token = ++this.navToken;
    if (this.view?.keep && this.viewEntry) this.viewEntry.kept = { state: this.view.keep(), y: window.scrollY };
    const before = history.state as NavState | null;
    const state = this.nav.arrive(location.hash.replace(/^#/, '') || '/', before, replacing);
    if (state !== before) history.replaceState(state, '');
    if (this.finishing) {
      const path = this.finishing;
      this.finishing = null;
      this.navigate(path, true);
      return;
    }
    if (this.closing) {
      this.closing = false;
      this.nav.dropForward();
    }
    const entry = this.nav.current;
    const path = decodeURIComponent(location.hash.replace(/^#/, '').split('?')[0] ?? '') || '/';
    let factory: ViewFactory | null = null;
    let params: Record<string, string> = {};
    for (const r of this.routes) {
      const m = r.pattern.exec(path);
      if (m) {
        factory = r.factory;
        params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1] ?? '']));
        break;
      }
    }
    if (!factory) {
      this.navigate('/', true);
      return;
    }
    const prev = this.view;
    this.view = null;
    this.confirmReq?.resolve(false);
    this.confirmReq = null;
    await prev?.unmount?.();
    if (token !== this.navToken) return;
    const next = factory(params, this);
    this.view = next;
    this.viewEntry = entry;
    notices.close();
    this.update();
    window.scrollTo(0, 0);
    try {
      await next.mount?.();
    } catch (e) {
      console.error(e);
      this.toast((e as Error).message || 'Something went wrong.', 'error');
    }
    if (token !== this.navToken) return;
    this.update();
    if (next.keep && entry.kept) window.scrollTo(0, entry.kept.y);
  }

  update(): void {
    render(
      html`
        ${this.view?.render() ?? nothing}
        ${notices.isOpen() ? this.renderNotices() : nothing}
        <div class="pointer-events-none fixed inset-x-0 bottom-[calc(6.5rem+env(safe-area-inset-bottom))] z-[60] flex justify-center p-3" aria-live="assertive">
          ${this.shown
            ? html`<div class="civic-notification flex w-full max-w-md items-start gap-2 rounded-md border-2 bg-surface px-4 py-3 text-sm font-medium shadow-lg ${TOAST_STYLE[this.shown.tone].cls}" data-testid="toast">
                ${icon(TOAST_STYLE[this.shown.tone].icon, 'h-5 w-5')}<span class="text-neutral-900">${this.shown.message}</span>
              </div>`
            : nothing}
        </div>
        <p class="sr-only" aria-live="polite">${notices.all().find((n) => !needsAction(n.tone) && n.at >= this.startedAt)?.message ?? ''}</p>
        <ol hidden data-testid="notice-log">${notices.all().map((n) => html`<li data-id=${n.id} data-tone=${n.tone}>${n.message}</li>`)}</ol>
        ${this.confirmReq ? this.renderConfirm(this.confirmReq) : nothing}
      `,
      this.root,
    );
  }

  /**
   * A message for the officer. Every one is kept in the bell's list; only those that need the officer
   * to act (warn, error) are shown on screen, one at a time with a pause between them. `about` is what
   * tapping it behind the bell opens.
   */
  toast(message: string, tone: ToastTone = 'info', about: NoticeAbout & { ms?: number } = {}): void {
    const { ms = 4000, ...rest } = about;
    const n = notices.add(message, tone, rest);
    if (!needsAction(tone)) return;
    // The same message already on screen or waiting is not shown twice; at most three wait.
    if (this.shown?.message === message || this.waiting.some((t) => t.message === message)) return;
    this.waiting = [...this.waiting, { id: n.id, message, tone, ms: Math.max(ms, 4000) }].slice(-3);
    if (!this.shown && this.toastTimer === undefined) this.nextToast();
  }

  private nextToast(): void {
    this.toastTimer = undefined;
    const next = this.waiting.shift();
    this.shown = next ?? null;
    this.update();
    if (!next) return;
    this.toastTimer = window.setTimeout(() => {
      this.shown = null;
      this.update();
      this.toastTimer = window.setTimeout(() => this.nextToast(), TOAST_GAP_MS);
    }, next.ms);
  }

  /** Open what a notification is about (owner 31/12/2026). Gone since: say so and stay. */
  private async openNotice(n: Notice): Promise<void> {
    const path = noticePath(n);
    if (!path) return;
    notices.close();
    const view = this.view;
    const record = /^\/record\/(.+)$/.exec(path)?.[1];
    const found = record ? !!(await getScan(record))
      : n.lists?.length ? (await Promise.all(n.lists.map((id) => getList(id)))).some(Boolean) : true;
    if (this.view !== view) return;
    if (!found) {
      this.toast(record ? 'That record is no longer on this handset.' : n.lists?.length === 1 ? 'That list is no longer on this handset.' : 'Those lists are no longer on this handset.', 'warn');
      return;
    }
    if (view?.mayLeave && !(await view.mayLeave())) return;
    if (this.view === view) this.navigate(path);
  }

  private renderNotices(): TemplateResult {
    const time = (at: number) => {
      const d = new Date(at);
      const clock = d.toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit', hour12: false });
      return d.toDateString() === new Date().toDateString() ? clock : `Yesterday ${clock}`;
    };
    const row = (n: Notice, opens: boolean) => html`${icon(TOAST_STYLE[n.tone].icon, 'mt-0.5 h-4 w-4 shrink-0')}<span class="min-w-0 flex-1 text-neutral-900">${n.message}</span>
      <span class="shrink-0 text-xs text-neutral-600">${time(n.at)}</span>${opens ? html`<span class="shrink-0 text-neutral-500">${icon('chevron', 'h-4 w-4')}</span>` : nothing}`;
    const items = notices.all();
    return html`<div class="fixed inset-0 z-[65]" @click=${() => notices.close()}></div>
      <section class="fixed inset-x-0 top-[calc(var(--safe-top)+3.75rem)] z-[66] mx-auto max-w-md px-3" data-testid="notice-panel" aria-label="Notifications">
        <div class="civic-notification rounded-md border border-neutral-300 bg-surface shadow-xl">
          <div class="flex items-center justify-between border-b border-neutral-200 px-4 py-2">
            <h2 class="text-sm font-bold text-neutral-900">Notifications</h2>
            ${items.length ? html`<button type="button" class="link text-sm" data-testid="notice-clear" @click=${() => notices.clear()}>Clear</button>` : nothing}
          </div>
          ${items.length
            ? html`<ol class="max-h-[60vh] divide-y divide-neutral-200 overflow-y-auto">
                ${items.map((n) => html`<li class="border-l-4 border-neutral-200 text-sm ${NOTICE_EDGE[n.tone]}" data-testid="notice-item" data-tone=${n.tone}>
                  ${noticePath(n)
                    ? html`<button type="button" class="flex min-h-11 w-full items-start gap-2 px-3 py-3 text-left hover:bg-neutral-100 focus-visible:bg-neutral-100" data-testid="notice-open" @click=${() => void this.openNotice(n)}>${row(n, true)}</button>`
                    : html`<div class="flex items-start gap-2 px-3 py-3">${row(n, false)}</div>`}
                </li>`)}
              </ol>`
            : html`<p class="px-4 py-3 text-sm text-neutral-600">No notifications.</p>`}
        </div>
      </section>`;
  }

  /** Whether a confirmation sheet is waiting for the officer. */
  modalOpen(): boolean {
    return !!this.confirmReq;
  }

  async confirm(opts: { title: string; body: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean; status?: TemplateResult }): Promise<boolean> {
    return (await this.choose(opts)) === true;
  }

  /** As `confirm`, with a second answer: true, 'other', or false when cancelled. */
  choose(opts: { title: string; body: string; confirmLabel?: string; otherLabel?: string; cancelLabel?: string; danger?: boolean; status?: TemplateResult }): Promise<boolean | 'other'> {
    this.confirmReq?.resolve(false);
    return new Promise((resolve) => {
      this.confirmReq = {
        title: opts.title,
        ...(opts.status ? { status: opts.status } : {}),
        body: opts.body,
        confirmLabel: opts.confirmLabel ?? 'Confirm',
        cancelLabel: opts.cancelLabel ?? 'Cancel',
        ...(opts.otherLabel ? { otherLabel: opts.otherLabel } : {}),
        danger: opts.danger ?? false,
        resolve: (ok) => {
          this.confirmReq = null;
          this.update();
          resolve(ok);
        },
      };
      this.update();
    });
  }

  private renderConfirm(c: ConfirmRequest): TemplateResult {
    // Bottom sheet on the handset (design system: modal backdrop rgba(0,0,0,.40), no blur; shadow-xl).
    return html`<div class="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
      <div class="w-full max-w-md rounded-t-xl border border-neutral-200 bg-surface p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-xl sm:rounded-xl sm:pb-4">
        ${c.status ? html`<div class="mb-2" data-testid="confirm-status">${c.status}</div>` : nothing}
        <h2 id="confirm-title" class="text-lg font-bold">${c.title}</h2>
        <p class="mt-2 whitespace-pre-line">${c.body}</p>
        <div class="mt-5 grid grid-cols-2 gap-3">
          ${c.otherLabel ? html`<button type="button" class="btn-primary" data-testid="confirm-other" @click=${() => c.resolve('other')}>${c.otherLabel}</button>` : nothing}
          <button type="button" class="btn-secondary ${c.otherLabel ? 'order-last col-span-2' : ''}" data-back @click=${() => c.resolve(false)}>${c.cancelLabel}</button>
          <button type="button" class=${c.danger ? 'btn-danger' : 'btn-primary'} data-testid="confirm-ok" @click=${() => c.resolve(true)}>${c.confirmLabel}</button>
        </div>
      </div>
    </div>`;
  }
}
