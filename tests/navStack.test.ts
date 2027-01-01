import { beforeEach, describe, expect, it } from 'vitest';
import { NavStack, isFormPage, type NavState } from '../src/lib/navStack';

/** A browser history as the app sees it: entries that keep the state written to them. */
function browser() {
  const stack = new NavStack();
  let entries: { path: string; state: NavState | null }[] = [{ path: '/', state: null }];
  let i = 0;
  const arrive = (replacing = false) => { entries[i]!.state = stack.arrive(entries[i]!.path, entries[i]!.state, replacing); };
  arrive();
  return {
    stack,
    push(path: string) { entries = [...entries.slice(0, i + 1), { path, state: null }]; i++; arrive(); },
    replace(path: string) { entries[i] = { path, state: null }; arrive(true); },
    go(n: number) { i += n; arrive(); },
    states: () => entries.map((e) => e.state),
  };
}

describe('NavStack: the app’s own view of the page history (owner 31/12/2026, Back and swipes)', () => {
  let b: ReturnType<typeof browser>;
  beforeEach(() => { b = browser(); });

  it('steps back while there is a page behind, and forward only to a page already opened', () => {
    expect(b.stack.canBack()).toBe(false);
    expect(b.stack.canForward()).toBe(false);
    b.push('/lists');
    b.push('/list/a');
    expect(b.stack.canBack()).toBe(true);
    expect(b.stack.canForward()).toBe(false);
    b.go(-1);
    expect(b.stack.canForward()).toBe(true);
    b.push('/list/b');
    expect(b.stack.canForward()).toBe(false);
  });

  it('keeps what a page left for its own entry only: opening the page again starts clean', () => {
    b.push('/lists');
    b.stack.current.kept = { state: 'park st', y: 640 };
    b.push('/list/a');
    b.go(-1);
    expect(b.stack.current.kept).toEqual({ state: 'park st', y: 640 });
    b.go(-1);
    b.push('/lists');
    expect(b.stack.current.kept).toBeUndefined();
  });

  it('never goes forward to a camera or a form: a swipe must not restart a scan or repeat a save', () => {
    for (const path of ['/scan/a?from=home', '/new/timed', '/list/a/edit', '/list/a/report', '/import', '/report-list']) {
      b.push(path);
      b.go(-1);
      expect(b.stack.canForward(), path).toBe(false);
    }
    expect(isFormPage('/list/a')).toBe(false);
    expect(isFormPage('/lists')).toBe(false);
    expect(isFormPage('/new')).toBe(false);
  });

  it('never goes forward off a scanner, where an unsaved plate would be lost (Codex on #207)', () => {
    b.push('/scan/a');
    b.push('/record/1');
    b.go(-1);
    expect(b.stack.canForward()).toBe(false);
    b.go(-1);
    b.push('/history');
    b.push('/record/1');
    b.go(-1);
    expect(b.stack.canForward()).toBe(true);
  });

  it('a page that closes itself steps back to the same page behind it instead of leaving a copy', () => {
    b.push('/lists');
    b.push('/list/a?from=map');
    expect(b.stack.stepsTo('/lists')).toBe(1);
    expect(b.stack.stepsTo('/')).toBe(0);
    b.push('/list/a/edit');
    expect(b.stack.stepsTo('/list/a')).toBe(1);
  });

  it('a new list replaces its form and the Add list page before it', () => {
    b.push('/lists');
    b.push('/new');
    b.push('/new/timed');
    expect(b.stack.pickersBehind()).toBe(1);
    b.go(-1);
    b.replace('/list/new');
    expect(b.stack.canBack()).toBe(true);
    b.go(-1);
    expect(b.stack.current.path).toBe('/lists');
  });

  it('a deleted page cannot be reached by going forward', () => {
    b.push('/lists');
    b.push('/list/a');
    b.go(-1);
    b.stack.dropForward();
    expect(b.stack.canForward()).toBe(false);
  });

  it('after a restart the entry says how far in it is, so Back still steps back', () => {
    b.push('/lists');
    b.push('/list/a');
    const state = b.states()[2]!;
    const fresh = new NavStack();
    fresh.arrive('/list/a', state);
    expect(fresh.canBack()).toBe(true);
    expect(fresh.canForward()).toBe(false);
    fresh.arrive('/lists', b.states()[1]!);
    expect(fresh.current.path).toBe('/lists');
    expect(fresh.canForward()).toBe(true);
  });

  it('keeps other pages’ history state (the map’s return key)', () => {
    const s = b.stack.arrive('/', { ...b.states()[0]!, patrolKey: 'k' } as NavState);
    expect(s).toMatchObject({ patrolKey: 'k' });
  });
});
