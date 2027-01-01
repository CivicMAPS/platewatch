/** Owner 24/12/2026: change what the overview's Scan button scans. A pick returns to the overview. */
import { html, nothing, type TemplateResult } from 'lit-html';
import { getLists } from '../../lib/db';
import { segmentName } from '../../lib/displayText';
import { geo } from '../../lib/geo';
import { centreFor, guessedPosition, pointsFor } from '../../lib/kerbPositions';
import { homeCouncil } from '../../lib/backend';
import { host } from '../../lib/host';
import { inCouncil } from '../../lib/councilFilter';
import { searchHome } from '../../lib/listIndex';
import { isActiveList, policyContext } from '../../lib/listPolicy';
import { nearbySegments } from '../../lib/patrolProximity';
import { recentLists } from '../../lib/recentLists';
import { setScanPick, type ScanPick } from '../../lib/scanTarget';
import type { KerbList } from '../../lib/segmentPosition';
import type { PlateList, TimedList } from '../../lib/types';
import type { App, View } from '../app';
import { header, icon, LIST_TYPE_META, page } from '../components';
import { pageCouncil } from '../councilBar';
import { followPosition } from '../followPosition';
import { kerbLabel, kerbStatus } from '../kerbCard';

const isKerb = (l: PlateList): l is KerbList => l.type === 'timed' || l.type === 'permit_zone';
/** Enough to find a list by; beyond it the officer types more. */
const MAX_RESULTS = 50;

export function chooseListView(_p: Record<string, string>, app: App): View {
  let lists: PlateList[] = [];
  let loaded = false;
  const officer = () => host()?.officerNumber ?? app.settings.officerNumber;
  /** Back from a page opened from here: the search is as it was left (owner 31/12/2026). */
  const left = app.kept<{ officer: string; query: string }>();
  let query = left?.officer === officer() ? left.query : '';
  let stopFollowing: (() => void) | undefined;

  const pick = (p: ScanPick) => {
    setScanPick(p);
    app.navigate('/', true);
  };

  const kerbRow = (l: KerbList, among: readonly KerbList[], now: number) => {
    const k = kerbLabel(l, among);
    return html`<span class="min-w-0 flex-[1_1_10rem]"><span class="block font-semibold wrap-anywhere">${k.title}</span>
        <span class="block text-sm text-neutral-700 wrap-anywhere">${k.side} · ${k.between}</span>
        ${[k.part, k.name].filter(Boolean).map((x) => html`<span class="block text-sm text-neutral-700 wrap-anywhere">${x}</span>`)}</span>${kerbStatus(l, now)}`;
  };

  const row = (l: PlateList, among: readonly KerbList[], now: number): TemplateResult => html`<li><button type="button" class="flex min-h-12 w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-left"
      data-testid="choose-list" data-list-id=${l.id} @click=${() => pick({ kind: 'list', id: l.id })}>
      ${isKerb(l)
        ? kerbRow(l, among, now)
        : html`<span class="min-w-0"><span class="block font-semibold wrap-anywhere">${l.name}</span><span class="block text-sm text-neutral-700">${LIST_TYPE_META[l.type].label}</span></span>`}
    </button></li>`;

  const section = (title: string, rows: readonly PlateList[], among: readonly KerbList[], now: number, testid: string) => rows.length
    ? html`<section class="mt-4" data-testid=${testid}><h2 class="section-title">${title}</h2>
        <ul class="card divide-y divide-neutral-200 py-1">${rows.map((l) => row(l, among, now))}</ul></section>`
    : nothing;

  const search = (q: string, lists: readonly PlateList[]): PlateList[] => {
    const timed = lists.filter((l): l is TimedList => l.type === 'timed');
    const found = searchHome(timed, q).filter((r) => r.kind === 'match').map((r) => r.list);
    const words = q.toLowerCase().split(/\s+/);
    const others = lists.filter((l) => l.type !== 'timed').filter((l) => {
      const text = [l.name, ...(isKerb(l) ? [l.segment.street, l.segment.fromStreet, l.segment.toStreet, segmentName(l.segment.street), `RPA ${l.rpa}`] : [])].join(' ').toLowerCase();
      return words.every((w) => text.includes(w));
    });
    return [...found, ...others];
  };

  return {
    async mount() {
      const policy = policyContext();
      stopFollowing = followPosition(() => { if (loaded) app.update(); });
      lists = (await getLists()).filter((l) => isActiveList(l, policy));
      loaded = true;
    },
    unmount: () => stopFollowing?.(),
    keep: () => ({ officer: officer(), query }),
    render() {
      const now = Date.now();
      const q = query.trim();
      const council = pageCouncil(app, lists);
      const mine = lists.filter((l) => inCouncil(l, council.shown, homeCouncil()));
      // On Automatic, what is around the handset keeps both councils (the far side of a boundary street).
      const kerbs = (app.settings.council ? mine : lists).filter(isKerb);
      const near = loaded && !q && geo.state.status === 'fix' ? nearbySegments(kerbs, pointsFor, geo.state.fix, now, app.settings.accuracyWarnMetres, centreFor, guessedPosition) : null;
      const byId = new Map(kerbs.map((l) => [l.id, l]));
      const rows = (ids: ReadonlySet<string>) => (near?.order ?? []).filter((id) => ids.has(id)).map((id) => byId.get(id)!);
      const results = q ? search(q, mine) : [];
      const shown = results.slice(0, MAX_RESULTS);
      const recent = q ? [] : recentLists(mine).filter((l) => !near?.ids.has(l.id));
      const among = q ? shown.filter(isKerb) : [...(near?.order ?? []).map((id) => byId.get(id)!), ...recent.filter(isKerb)];
      return html`${header({ title: 'Choose list', back: () => app.back('/') })}
        ${page(html`
          ${loaded ? council.bar : nothing}
          <label class="relative block">
            <span class="sr-only">Search lists</span>
            <span class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-neutral-500">${icon('search')}</span>
            <input type="search" class="field pl-10" data-testid="choose-search" placeholder="Street, zone, RPA, meter, area…" autocomplete="off" spellcheck="false"
              .value=${query} @input=${(e: Event) => { query = (e.target as HTMLInputElement).value; app.update(); }} />
          </label>
          ${!loaded ? html`<p class="mt-4 text-neutral-600">Loading…</p>` : q
            ? html`${results.length ? section('Results', shown, among, now, 'choose-results') : html`<p class="card mt-4 text-sm text-neutral-600">No lists match your search.</p>`}
                ${results.length > MAX_RESULTS ? html`<p class="mt-2 text-sm text-neutral-600">First ${MAX_RESULTS} of ${results.length}. Keep typing.</p>` : nothing}`
            : html`<button type="button" class="card mt-4 block w-full text-left" data-testid="choose-none" @click=${() => pick({ kind: 'none' })}>
                <span class="block font-semibold">No list</span><span class="block text-sm text-neutral-700">Check only: hot lists and open timings. No timer.</span></button>
              ${near ? section('This segment', rows(near.onIds), among, now, 'choose-here') : nothing}
              ${near ? section('Adjoining segments', rows(near.relatedIds), among, now, 'choose-next') : nothing}
              ${section('Recent', recent, among, now, 'choose-recent')}`}
        `)}`;
    },
  };
}
