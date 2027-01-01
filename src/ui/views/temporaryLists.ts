/**
 * Temporary lists (WS3 3.3, owner decision OQ34-3): officer lists from earlier days, kept on the
 * device to use again. "Use today" makes a fresh copy for this shift; the old list and its history
 * stay as they were (and in the council's plate history).
 */
import { html } from 'lit-html';
import { getLists, putList, uid } from '../../lib/db';
import { policyContext, reuseOfficerList, temporaryLists } from '../../lib/listPolicy';
import { formatIsoDate } from '../../lib/time';
import type { PlateList } from '../../lib/types';
import type { App, View } from '../app';
import { emptyState, header, icon, LIST_TYPE_META, page } from '../components';

/** Shared with list detail: copy for today and open it. */
export async function useListToday(app: App, list: PlateList): Promise<void> {
  const copy = reuseOfficerList(list, uid());
  await putList(copy);
  app.toast(`${copy.name} ready for today`, 'info', { lists: [copy.id] });
  app.navigate(`/list/${copy.id}`, true);
}

export function temporaryListsView(_params: Record<string, string>, app: App): View {
  let lists: PlateList[] | null = null;
  return {
    async mount() {
      lists = temporaryLists(await getLists(), policyContext()).sort((a, b) => (b.source?.serviceDay ?? '').localeCompare(a.source?.serviceDay ?? '') || a.name.localeCompare(b.name));
    },
    render() {
      return html`${header({ title: 'Temporary lists', subtitle: 'Your lists from earlier shifts', back: () => app.back('/lists') })}
        ${page(!lists
          ? html`<p class="text-neutral-600">Loading…</p>`
          : !lists.length
            ? emptyState('No temporary lists', 'Lists you create move here at the end of their day.')
            : html`<ul class="card divide-y divide-neutral-200 py-1" data-testid="temporary-lists">${lists.map((l) => html`<li class="flex items-center gap-2 py-2" data-testid="temporary-row">
                <button type="button" class="min-w-0 flex-1 text-left" @click=${() => app.navigate(`/list/${l.id}`)}>
                  <p class="truncate text-sm font-semibold">${l.name}</p>
                  <p class="text-xs text-neutral-600">${LIST_TYPE_META[l.type].label}${l.source?.serviceDay ? ` · ${formatIsoDate(l.source.serviceDay)}` : ''}</p>
                </button>
                <button type="button" class="btn-secondary" data-testid="use-today" @click=${() => void useListToday(app, l)}>${icon('refresh')} Use today</button>
              </li>`)}</ul>`)}`;
    },
  };
}
