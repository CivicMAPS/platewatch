/**
 * Page state kept while the console is open (search, filters, a selection), for one sign-in only.
 * Signing out or in resets every kept value, so the next person at a shared desk never inherits the
 * last one's search or a selection a bulk delete would act on (review F4, 22/12/2026).
 */
const resets = new Set<() => void>();

export function keptState<T>(initial: () => T): { get: () => T; set: (v: T) => void } {
  let value = initial();
  resets.add(() => { value = initial(); });
  return { get: () => value, set: (v) => { value = v; } };
}

/** Called by the sign-in on every sign-in and sign-out. */
export function resetKept(): void {
  for (const r of resets) r();
}
