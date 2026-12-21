/**
 * How the console polls the alerts behind its banners and siren: every 4 s on every page, and also
 * while its tab is in the background. Dispatch often has another tab in front, and a soft Code 1 must
 * still raise its banner and siren there, as the old console did (switchover smoke, 21/12/2026).
 * React Query stops interval polling in a background tab unless told otherwise.
 */
export const ALERTS_POLL = { refetchInterval: 4000, refetchIntervalInBackground: true } as const;
