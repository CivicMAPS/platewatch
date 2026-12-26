import { html, nothing, type TemplateResult } from 'lit-html';
import { homeCouncil } from '../lib/backend';
import { councilHere, inCouncil, setShowAllCouncils, shownCouncil, showingAllCouncils } from '../lib/councilFilter';
import { geo } from '../lib/geo';
import { pointsFor, positionsRevision } from '../lib/kerbPositions';
import { councilName } from '../lib/listIndex';
import type { PlateList } from '../lib/types';
import type { App } from './app';

export interface PageCouncil {
  /** The council in use: the one chosen in Settings, else the one GPS is in ('' = not known). */
  code: string;
  /** The council the page narrows to ('' = every list). */
  shown: string;
  /** Shown only when there are lists of another council to hide or bring back. */
  bar: TemplateResult | typeof nothing;
}

/** The council in use on Lists and Choose list, with the line that says so and lifts it. */
export function pageCouncil(app: App, lists: readonly PlateList[]): PageCouncil {
  const setting = app.settings.council;
  const code = setting || councilHere(lists, pointsFor, geo.bestRecent(), homeCouncil(), positionsRevision());
  const all = showingAllCouncils();
  const toggle = () => { setShowAllCouncils(!all); app.update(); };
  return {
    code,
    shown: shownCouncil(setting, code, all),
    bar: !code || lists.every((l) => inCouncil(l, code, homeCouncil())) ? nothing
      : html`<p class="mb-2 flex flex-wrap items-center justify-between gap-x-3 text-sm" data-testid="council-bar" data-council=${all ? '' : code}>
          <span class="font-semibold">${all ? 'All councils' : councilName(code)}</span>
          <button type="button" class="link min-h-11" data-testid="council-toggle" @click=${toggle}>${all ? `${councilName(code)} only` : 'Show all councils'}</button>
        </p>`,
  };
}
