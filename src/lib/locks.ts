interface LockManagerLike {
  request<T>(name: string, options: { mode: 'exclusive'; ifAvailable?: boolean }, fn: (lock: unknown) => Promise<T>): Promise<T>;
}

export const lockManager = (): LockManagerLike | undefined => (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;

/**
 * Run `fn` holding a lock shared by every tab and the installed PWA of this origin (Web Locks).
 * Where Web Locks are unavailable, callers' in-page serialisation is all there is.
 */
export function crossContext<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const locks = lockManager();
  return locks ? locks.request(name, { mode: 'exclusive' }, () => fn()) : fn();
}
