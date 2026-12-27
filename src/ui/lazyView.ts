import { html } from 'lit-html';
import type { View, ViewFactory } from './app';
import { banner, header, page, spinner } from './components';

/** A screen whose code loads when it is first opened. It is part of the installed app, so it opens offline too. */
export function lazyView(title: string, load: () => Promise<ViewFactory>): ViewFactory {
  return (params, app) => {
    let view: View | null = null;
    let failed = false;
    let closed = false;
    return {
      async mount() {
        try {
          const make = await load();
          if (closed) return;
          view = make(params, app);
        } catch (e) {
          console.error(e);
          failed = true;
          return;
        }
        app.update();
        await view.mount?.();
      },
      async unmount() {
        closed = true;
        await view?.unmount?.();
      },
      render: () => view?.render() ?? html`${header({ title, back: () => app.back() })}
        ${page(failed ? banner('alert', 'This screen could not be opened', 'Close PlateWatch and open it again.', 'view-failure') : html`<p class="flex items-center gap-2 text-sm text-neutral-600">${spinner()} Opening…</p>`)}`,
    };
  };
}
