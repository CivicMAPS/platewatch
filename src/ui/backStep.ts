/**
 * Owner 31/12/2026 (docs/plans/LIST-NAVIGATION-BRIEF.md): one step back, for Android's Back button and
 * the swipes. It presses the control the officer would tap: the open sheet's way out, then an open
 * menu's, then the page's top arrow. A sheet or page with no such control needs an answer first (a
 * hot-list alert, a segment alarm), and Back does nothing there.
 *
 * Mark the control with `data-back` in a sheet, `data-back="menu"` on a menu or panel, and
 * `data-back="page"` on a page's arrow.
 */
import { Capacitor } from '@capacitor/core';
import { App as NativeApp } from '@capacitor/app';
import { isFormPage } from '../lib/navStack';
import type { App } from './app';
import { notices } from './notices';

export type BackStep = 'stepped' | 'held' | 'leave';

/** On screen and enabled. The scanner keeps its camera, arrow included, invisible under its other screens. */
const usable = (el: HTMLElement) => !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
const route = () => location.hash.replace(/^#/, '') || '/';

/** The sheet on top, if any: later in the page wins between equals. */
function topSheet(): HTMLElement | undefined {
  const layer = (el: HTMLElement): number => (el.matches('dialog') ? Infinity : Number(getComputedStyle(el).zIndex) || 0);
  return [...document.querySelectorAll<HTMLElement>('dialog[open], [aria-modal="true"]')]
    .filter((el) => el.getClientRects().length > 0)
    .reduce<HTMLElement | undefined>((top, el) => (top && layer(top) > layer(el) ? top : el), undefined);
}

export function stepBack(): BackStep {
  const sheet = topSheet();
  if (sheet instanceof HTMLDialogElement) {
    sheet.close();
    return 'stepped';
  }
  const press = (el: HTMLElement | undefined): boolean => { el?.click(); return !!el; };
  const find = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)].find(usable);
  if (sheet) {
    if (sheet.hasAttribute('data-back-leaves')) return 'leave';
    return press(find(sheet, '[data-back]')) ? 'stepped' : 'held';
  }
  if (notices.isOpen()) {
    notices.close();
    return 'stepped';
  }
  if (press(find(document, '[data-back="menu"]') ?? find(document, '[data-back="page"]'))) return 'stepped';
  return route() === '/' ? 'leave' : 'held';
}

/** Android's Back button. The patrol camera's own handler (Exit) stays in charge while it is open. */
export function installBackButton(): void {
  if (Capacitor.getPlatform() !== 'android' || !Capacitor.isPluginAvailable('App')) return;
  void NativeApp.addListener('backButton', () => {
    // On the overview (and the lock screen) the app goes to the background, as Android does itself.
    if (stepBack() === 'leave') void NativeApp.minimizeApp();
  });
}

/* ───────────── Swipes: left to right steps back, right to left steps forward ───────────── */

const MIN_PX = 80;
const MAX_MS = 700;
/** Maps, photos and the camera pan themselves; text boxes and sliders use a sideways drag. */
const OWN_DRAG = 'input, textarea, select, video, canvas, dialog, [aria-modal="true"], [data-no-swipe], [data-testid="patrol-map"], .gm-style';

/** Something under the finger that scrolls sideways keeps the drag. */
function scrollsSideways(el: Element | null): boolean {
  for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
    if (e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX)) return true;
  }
  return false;
}

/** A quick, mostly sideways drag: which way it goes, or null. */
export function swipeOf(dx: number, dy: number, ms: number): 'back' | 'forward' | null {
  if (ms > MAX_MS || Math.abs(dx) < MIN_PX || Math.abs(dx) < Math.abs(dy) * 2.5) return null;
  return dx > 0 ? 'back' : 'forward';
}

export function installSwipes(app: App): void {
  let start: { x: number; y: number; at: number } | null = null;
  const options = { passive: true, capture: true } as const;
  document.addEventListener('touchstart', (e) => {
    start = null;
    const t = e.touches[0];
    const on = e.target instanceof Element ? e.target : null;
    if (e.touches.length !== 1 || !t || !on || on.closest(OWN_DRAG) || scrollsSideways(on) || isFormPage(route())) return;
    start = { x: t.clientX, y: t.clientY, at: Date.now() };
  }, options);
  document.addEventListener('touchcancel', () => { start = null; }, options);
  document.addEventListener('touchend', (e) => {
    const from = start;
    start = null;
    const t = e.changedTouches[0];
    if (!from || !t || e.touches.length || !getSelection()?.isCollapsed) return;
    const way = swipeOf(t.clientX - from.x, t.clientY - from.y, Date.now() - from.at);
    if (!way || topSheet()) return;
    // On the overview a swipe never closes the app.
    if (way === 'back') { if (route() !== '/') stepBack(); }
    else app.forward();
  }, options);
}
