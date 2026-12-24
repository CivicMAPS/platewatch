import { FRESH_MS, geo } from '../lib/geo';
import { loadRoadReference } from '../lib/kerbPositions';

/**
 * Keep a position while a screen is open and redraw as it moves, including when the last fix goes
 * stale with no new one. Returns the stop function; a watch another screen started is left running.
 */
export function followPosition(update: () => void): () => void {
  let expiry: number | undefined;
  const unsubscribe = geo.subscribe((st) => {
    clearTimeout(expiry);
    if (st.status === 'fix') expiry = window.setTimeout(update, Math.max(0, FRESH_MS - (Date.now() - st.fix.timestamp)) + 1);
    update();
  });
  const started = !geo.watching;
  if (started) geo.start();
  void loadRoadReference().then(update);
  return () => {
    clearTimeout(expiry);
    unsubscribe();
    if (started) geo.stop();
  };
}
