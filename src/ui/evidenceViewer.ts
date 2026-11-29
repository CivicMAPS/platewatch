import { html, nothing } from 'lit-html';
import { createRef, ref } from 'lit-html/directives/ref.js';
import { onSafetyChange, ringingBranchCode1, safetyState } from '../lib/safety';
import { icon } from './components';

/** Keep full-resolution evidence inside the app, with the close button outside the image area. */
export function evidenceViewer(update: () => void) {
  const dialog = createRef<HTMLDialogElement>();
  let photo: { url: string; description: string } | undefined;

  let unsubscribe: (() => void) | undefined;
  const close = () => {
    unsubscribe?.();
    unsubscribe = undefined;
    dialog.value?.close();
  };

  return {
    open(url: string, description: string) {
      if (safetyState().pending || ringingBranchCode1()) return;
      unsubscribe?.();
      photo = { url, description };
      update();
      dialog.value?.showModal();
      unsubscribe = onSafetyChange(() => {
        if (safetyState().pending || ringingBranchCode1()) close();
      });
    },
    close,
    render() {
      if (!photo) return nothing;
      return html`<dialog ${ref(dialog)} aria-labelledby="evidence-viewer-title" data-testid="evidence-viewer"
        class="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 bg-black p-0 text-white backdrop:bg-black/70"
        @close=${() => {
          // A queued close event can arrive after the officer has reopened the dialog.
          if (dialog.value?.open) return;
          unsubscribe?.();
          unsubscribe = undefined;
          photo = undefined;
          update();
        }}>
        <div class="grid h-full grid-rows-[auto_minmax(0,1fr)] pb-[env(safe-area-inset-bottom)]">
          <header class="flex items-center justify-between gap-2 bg-primary pb-2 [padding-inline-end:max(env(safe-area-inset-right),0.75rem)] [padding-inline-start:max(env(safe-area-inset-left),0.75rem)] pt-[calc(env(safe-area-inset-top)+0.5rem)]">
            <h2 id="evidence-viewer-title" class="min-w-0 wrap-anywhere text-base font-bold">Evidence photo</h2>
            <button type="button" class="btn-chrome shrink-0 px-2 focus-visible:outline-2" autofocus data-testid="close-evidence-viewer"
              @click=${close}>${icon('x')} Close</button>
          </header>
          <div class="min-h-0 min-w-0 overflow-hidden [padding-inline-end:env(safe-area-inset-right)] [padding-inline-start:env(safe-area-inset-left)]">
            <img src=${photo.url} alt=${photo.description} class="block h-full w-full object-contain" />
          </div>
        </div>
      </dialog>`;
    },
  };
}
