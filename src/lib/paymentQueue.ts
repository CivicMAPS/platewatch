/**
 * One payment update at a time on this device (scan screen lookups, manual checks, approvals,
 * top-ups and record approvals). Each update reads the scans, patches one and rebuilds the timing;
 * running them one after another means no rebuild is overwritten by a concurrent one.
 */
let chain: Promise<unknown> = Promise.resolve();

export function serialPayment<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(() => {
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request('platewatch-payment', { mode: 'exclusive' }, fn) : fn();
  });
  chain = run.catch(() => undefined);
  return run;
}
