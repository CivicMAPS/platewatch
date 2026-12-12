/**
 * Owner 11/12/2026: messages that need no action from the officer go to a notification list behind
 * the bell at the top of the screen instead of popping up. Only messages that need the officer to
 * act (amber: warn, error) are shown on screen, one at a time and spaced out, so they never swarm
 * the screen. Kept for this session only (newest first, at most 50).
 */
export type NoticeTone = 'info' | 'success' | 'warn' | 'error';

export interface Notice {
  id: number;
  message: string;
  tone: NoticeTone;
  at: number;
}

const MAX = 50;
let list: Notice[] = [];
let unread = 0;
let open = false;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

/** Amber messages: the officer has to do something, so they are shown on screen. */
export const needsAction = (tone: NoticeTone): boolean => tone === 'warn' || tone === 'error';

export const notices = {
  all: (): readonly Notice[] => list,
  unread: (): number => unread,
  isOpen: (): boolean => open,
  add(message: string, tone: NoticeTone): Notice {
    const n = { id: ++seq, message, tone, at: Date.now() };
    list = [n, ...list].slice(0, MAX);
    if (!open) unread++;
    emit();
    return n;
  },
  toggle(): void {
    open = !open;
    if (open) unread = 0;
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
