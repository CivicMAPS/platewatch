/**
 * Owner 31/12/2026 (docs/plans/LIST-NAVIGATION-BRIEF.md): the app's own view of the browser history,
 * so the top arrow, Android's Back button and the swipes all step the same way. Each history entry
 * carries a key and its position; what a page leaves behind is held here, in memory only.
 */
export interface NavState { navKey: string; navAt: number }

export interface NavEntry {
  key: string;
  path: string;
  /** What the page kept when it was left, for a return to this entry only, and its scroll position. */
  kept?: { state: unknown; y: number };
}

const bare = (path: string) => path.split('?')[0] || '/';

/** Pages where the officer fills something in: no swipes, and never entered by going forward. */
export const isFormPage = (path: string): boolean => /^\/(new\/.+|list\/[^/]+\/(edit|report)|report-list|import)$/.test(bare(path));

const noForward = (path: string) => isFormPage(path) || /^\/scan\//.test(bare(path));

export class NavStack {
  private entries = new Map<number, NavEntry>();
  private at = 0;
  private top = 0;

  get current(): NavEntry { return this.entries.get(this.at)!; }

  /** The app is on `path`; returns the state to keep on the history entry. */
  arrive(path: string, state: NavState | null | undefined, replacing = false): NavState {
    if (typeof state?.navAt === 'number' && typeof state.navKey === 'string') {
      this.at = state.navAt;
      const known = this.entries.get(this.at);
      if (known?.key === state.navKey) known.path = path;
      else this.entries.set(this.at, { key: state.navKey, path });
      this.top = Math.max(this.top, this.at);
      return state;
    }
    if (!replacing && this.entries.size) {
      this.at++;
      this.dropForward();
    }
    const entry = { key: crypto.randomUUID(), path };
    this.entries.set(this.at, entry);
    return { ...state, navKey: entry.key, navAt: this.at };
  }

  canBack(): boolean { return this.at > 0; }

  /** Never off a scanner either: a plate being checked there has not been saved (Codex on #207). */
  canForward(): boolean {
    const here = this.entries.get(this.at);
    if (here && noForward(here.path)) return false;
    const next = this.at < this.top ? this.entries.get(this.at + 1) : undefined;
    return !!next && !noForward(next.path);
  }

  /** 1 when the page behind this one is already `path`, else 0. */
  stepsTo(path: string): 0 | 1 {
    const behind = this.entries.get(this.at - 1);
    return behind && bare(behind.path) === bare(path) ? 1 : 0;
  }

  /** 1 when "Add list" is behind the form it opened: both go when the form is finished. */
  pickersBehind(): 0 | 1 {
    return /^\/new\/.+/.test(bare(this.current.path)) ? this.stepsTo('/new') : 0;
  }

  dropForward(): void {
    for (const i of [...this.entries.keys()]) if (i > this.at) this.entries.delete(i);
    this.top = this.at;
  }
}
