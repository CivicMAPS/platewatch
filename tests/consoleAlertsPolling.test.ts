import { describe, expect, it } from 'vitest';
import { ALERTS_POLL } from '../console-app/src/features/live/alertsPolling';

// Switchover smoke (21/12/2026): dispatch often has another tab in front. The alerts behind the
// banners and siren must keep polling while the console's tab is in the background, as the old
// console did; React Query stops interval polling in a background tab unless told otherwise.
describe('console alerts polling', () => {
  it('polls every 4 s, also while the tab is in the background', () => {
    expect(ALERTS_POLL.refetchInterval).toBe(4000);
    expect(ALERTS_POLL.refetchIntervalInBackground).toBe(true);
  });
});
