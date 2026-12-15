import { html, nothing } from 'lit-html';
import { createRef, ref } from 'lit-html/directives/ref.js';
import { onSafetyChange, safetyInterruptsModal } from '../lib/safety';
import { icon } from './components';

/** Largest zoom: enough to read a plate in a full frame from across the street. */
const MAX_SCALE = 8;
const DOUBLE_TAP_MS = 300;

/** The view of the photo: zoom, pan (CSS pixels) and a quarter-turn rotation. */
interface ViewState {
  scale: number;
  x: number;
  y: number;
  /** Quarter turns clockwise (0–3): photos saved sideways (landscape captures before 15/12/2026). */
  turns: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Keep full-resolution evidence inside the app, with the close button outside the image area.
 * Field test 15/12/2026: the officer zooms (pinch, double tap, buttons), pans and turns the photo
 * to confirm a plate with confidence. Transforms are set through the CSSOM (the CSP blocks inline
 * style attributes).
 */
export function evidenceViewer(update: () => void) {
  const dialog = createRef<HTMLDialogElement>();
  const stage = createRef<HTMLDivElement>();
  const image = createRef<HTMLImageElement>();
  let photo: { url: string; description: string } | undefined;
  let view: ViewState = { scale: 1, x: 0, y: 0, turns: 0 };
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch: { distance: number; scale: number } | null = null;
  let lastTap = 0;

  /** A sideways photo is shrunk so the whole of it fits when turned. */
  const turnFit = (): number => {
    const s = stage.value?.getBoundingClientRect();
    if (!s || view.turns % 2 === 0 || !s.width || !s.height) return 1;
    return Math.min(s.width / s.height, s.height / s.width);
  };

  /** Keep the zoomed photo over the stage: at most half the stage can be panned past each edge. */
  const bound = (v: ViewState): ViewState => {
    const s = stage.value?.getBoundingClientRect();
    if (!s || v.scale <= 1) return { ...v, x: 0, y: 0 };
    const mx = (s.width * (v.scale - 1)) / 2 + s.width / 4;
    const my = (s.height * (v.scale - 1)) / 2 + s.height / 4;
    return { ...v, x: clamp(v.x, -mx, mx), y: clamp(v.y, -my, my) };
  };

  const apply = () => {
    const img = image.value;
    if (!img) return;
    const s = view.scale * turnFit();
    img.style.transform = view.scale === 1 && view.turns === 0 ? '' : `translate(${view.x}px, ${view.y}px) scale(${s}) rotate(${view.turns * 90}deg)`;
  };

  const set = (next: Partial<ViewState>) => {
    view = bound({ ...view, ...next, scale: clamp(next.scale ?? view.scale, 1, MAX_SCALE) });
    apply();
    update();
  };

  const reset = () => {
    view = { scale: 1, x: 0, y: 0, turns: 0 };
    pointers.clear();
    pinch = null;
    apply();
  };

  let unsubscribe: (() => void) | undefined;
  const close = () => {
    unsubscribe?.();
    unsubscribe = undefined;
    dialog.value?.close();
  };

  const distance = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  const onDown = (e: PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) pinch = { distance: distance(), scale: view.scale };
    if (pointers.size === 1) {
      const now = Date.now();
      // Double tap: zoom in where tapped, or back to the whole photo.
      if (now - lastTap < DOUBLE_TAP_MS) {
        lastTap = 0;
        if (view.scale > 1) set({ scale: 1, x: 0, y: 0 });
        else {
          const s = stage.value?.getBoundingClientRect();
          const cx = s ? e.clientX - (s.left + s.width / 2) : 0;
          const cy = s ? e.clientY - (s.top + s.height / 2) : 0;
          set({ scale: 3, x: -cx * 2, y: -cy * 2 });
        }
      } else lastTap = now;
    }
  };

  const onMove = (e: PointerEvent) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size >= 2 && pinch) {
      const d = distance();
      if (pinch.distance > 0) set({ scale: (pinch.scale * d) / pinch.distance });
    } else if (pointers.size === 1 && view.scale > 1) {
      set({ x: view.x + (e.clientX - last.x), y: view.y + (e.clientY - last.y) });
    }
  };

  const onUp = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    set({ scale: view.scale * (e.deltaY < 0 ? 1.25 : 0.8) });
  };

  return {
    open(url: string, description: string) {
      if (safetyInterruptsModal()) return;
      unsubscribe?.();
      photo = { url, description };
      view = { scale: 1, x: 0, y: 0, turns: 0 };
      update();
      dialog.value?.showModal();
      apply();
      unsubscribe = onSafetyChange(() => {
        if (safetyInterruptsModal()) close();
      });
    },
    close,
    /** Whether the viewer is showing a photo. */
    isOpen: () => !!photo,
    render() {
      if (!photo) return nothing;
      const zoomed = view.scale > 1;
      return html`<dialog ${ref(dialog)} aria-labelledby="evidence-viewer-title" data-testid="evidence-viewer"
        class="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 bg-black p-0 text-white backdrop:bg-black/70"
        @close=${() => {
          // A queued close event can arrive after the officer has reopened the dialog.
          if (dialog.value?.open) return;
          unsubscribe?.();
          unsubscribe = undefined;
          photo = undefined;
          reset();
          update();
        }}>
        <div class="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] pb-[env(safe-area-inset-bottom)]">
          <header class="flex items-center justify-between gap-2 bg-primary pb-2 [padding-inline-end:max(env(safe-area-inset-right),0.75rem)] [padding-inline-start:max(env(safe-area-inset-left),0.75rem)] pt-[calc(env(safe-area-inset-top)+0.5rem)]">
            <h2 id="evidence-viewer-title" class="min-w-0 wrap-anywhere text-base font-bold">Evidence photo</h2>
            <button type="button" class="btn-chrome shrink-0 px-2 focus-visible:outline-2" autofocus data-testid="close-evidence-viewer"
              @click=${close}>${icon('x')} Close</button>
          </header>
          <div ${ref(stage)} class="relative min-h-0 min-w-0 touch-none overflow-hidden select-none [padding-inline-end:env(safe-area-inset-right)] [padding-inline-start:env(safe-area-inset-left)]"
            data-testid="evidence-stage"
            @pointerdown=${onDown} @pointermove=${onMove} @pointerup=${onUp} @pointercancel=${onUp} @pointerleave=${onUp} @wheel=${onWheel}>
            <img ${ref(image)} src=${photo.url} alt=${photo.description} draggable="false"
              class="block h-full w-full origin-center object-contain transition-transform duration-75 ease-out" @load=${apply} />
          </div>
          <footer class="flex flex-wrap items-center justify-center gap-1.5 bg-primary px-2 py-2" role="toolbar" aria-label="Photo view">
            <button type="button" class="btn-chrome px-3" data-testid="evidence-zoom-out" aria-label="Zoom out" ?disabled=${!zoomed} @click=${() => set({ scale: view.scale / 1.5 })}>${icon('dash')}</button>
            <span class="min-w-12 text-center font-plate text-sm" data-testid="evidence-zoom" aria-live="polite">${Math.round(view.scale * 100)}%</span>
            <button type="button" class="btn-chrome px-3" data-testid="evidence-zoom-in" aria-label="Zoom in" ?disabled=${view.scale >= MAX_SCALE} @click=${() => set({ scale: view.scale * 1.5 })}>${icon('plus')}</button>
            <button type="button" class="btn-chrome px-3" data-testid="evidence-rotate" aria-label="Turn photo a quarter turn" @click=${() => set({ turns: (view.turns + 1) % 4, x: 0, y: 0 })}>${icon('refresh')}<span class="max-[359px]:sr-only">Turn</span></button>
            <button type="button" class="btn-chrome px-3" data-testid="evidence-fit" ?disabled=${!zoomed && view.turns === 0} @click=${() => set({ scale: 1, x: 0, y: 0, turns: 0 })}>Fit</button>
          </footer>
        </div>
      </dialog>`;
    },
  };
}
