/**
 * Owner 11/12/2026: messages that need no action from the officer go to a notification list behind
 * the bell at the top of the screen instead of popping up. Only messages that need the officer to
 * act (amber: warn, error) are shown on screen, one at a time and spaced out, so they never swarm
 * the screen. Owner 31/12/2026: tapping one opens what it is about, and they are kept on the handset
 * for 24 hours, across a restart, or until cleared (newest first, at most 50).
 */
export type NoticeTone = 'info' | 'success' | 'warn' | 'error';

export interface NoticeAbout {
  /** The page it is about. */
  to?: string;
  /** The lists it is about: one opens the list, several open Lists showing only those. */
  lists?: string[];
  /** A later message with the same key replaces this one. */
  key?: string;
}

export interface Notice extends NoticeAbout {
  id: number;
  message: string;
  tone: NoticeTone;
  at: number;
}

const MAX = 50;
const KEEP_MS = 24 * 60 * 60_000;
const STORE = 'platewatch.notices.v1';

const fresh = (n: Notice, now = Date.now()) => Math.abs(now - n.at) < KEEP_MS;

function stored(): { list: Notice[]; unread: number } {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { list: Notice[]; unread: number } | null;
    if (s && Array.isArray(s.list)) {
      const kept = s.list.filter((n) => fresh(n));
      return { list: kept, unread: Math.min(Number(s.unread) || 0, kept.length) };
    }
  } catch { /* storage unavailable or unreadable: start empty */ }
  return { list: [], unread: 0 };
}

let { list, unread } = stored();
let open = false;
let seq = 0;
const listeners = new Set<() => void>();

function emit(): void {
  // A message about thousands of lists may not fit: the newest are kept.
  for (let keep = list.length; ; keep = Math.floor(keep / 2)) {
    try {
      if (keep) localStorage.setItem(STORE, JSON.stringify({ list: list.slice(0, keep), unread: Math.min(unread, keep) }));
      else localStorage.removeItem(STORE);
      break;
    } catch { if (!keep) break; }
  }
  listeners.forEach((fn) => fn());
}

/** Amber messages: the officer has to do something, so they are shown on screen. */
export const needsAction = (tone: NoticeTone): boolean => tone === 'warn' || tone === 'error';

/** Where tapping it goes; null when there is nothing to open. */
export function noticePath(n: Notice): string | null {
  if (n.lists?.length === 1) return `/list/${n.lists[0]}`;
  if (n.lists?.length) return `/lists?only=${n.id}`;
  return n.to ?? null;
}

export const notices = {
  all: (): readonly Notice[] => list,
  get: (id: number): Notice | undefined => list.find((n) => n.id === id),
  unread: (): number => unread,
  isOpen: (): boolean => open,
  add(message: string, tone: NoticeTone, about: NoticeAbout = {}): Notice {
    const at = Date.now();
    if (about.key) remove((o) => o.key === about.key);
    // Never the id of an earlier message, even one from before a restart: links carry it.
    seq = Math.max(seq + 1, at, (list[0]?.id ?? 0) + 1);
    const n: Notice = { id: seq, message, tone, at, ...about };
    list = [n, ...list.filter((o) => fresh(o, at))].slice(0, MAX);
    unread = open ? 0 : Math.min(unread + 1, list.length);
    emit();
    return n;
  },
  /** Its subject has been dealt with: the message goes. */
  drop(key: string): void {
    if (remove((o) => o.key === key)) emit();
  },
  toggle(): void {
    open = !open;
    if (open) {
      list = list.filter((n) => fresh(n));
      unread = 0;
    }
    emit();
  },
  close(): void {
    if (!open) return;
    open = false;
    emit();
  },
  clear(): void {
    list = [];
    unread = 0;
    emit();
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

function remove(gone: (n: Notice) => boolean): boolean {
  const at = list.findIndex(gone);
  if (at < 0) return false;
  if (at < unread) unread--;
  list = list.filter((_, i) => i !== at);
  return true;
}
