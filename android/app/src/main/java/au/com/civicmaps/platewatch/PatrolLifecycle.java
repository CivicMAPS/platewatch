package au.com.civicmaps.platewatch;

/**
 * Pause and resume of the app while a native patrol is open (field diagnostics 20 Dec 2026: an
 * 85 s pause of camera, GPS and the sample timer about 30 s into a walking patrol, the length of a
 * common screen timeout). The patrol keeps the screen on; this records the pauses that remain
 * (screen locked by the officer, app switched, a call), so a gap in the stats has a cause.
 *
 * Pure: the plugin passes the clocks. `at` is wall time, for the diagnostics log; durations use the
 * elapsed clock, which keeps counting while the device sleeps.
 */
final class PatrolLifecycle {
    /** One transition: "pause" or "resume"; `pausedMs` only on a resume after a seen pause. */
    static final class Event {
        final String state;
        final long at;
        final Long pausedMs;
        Event(String state, long at, Long pausedMs) { this.state = state; this.at = at; this.pausedMs = pausedMs; }
    }

    private long pausedElapsed = -1;

    /** The app left the foreground. A second pause without a resume keeps the first time. */
    Event pause(long wallMs, long elapsedMs) {
        if (pausedElapsed < 0) pausedElapsed = elapsedMs;
        return new Event("pause", wallMs, null);
    }

    /** The app is back; how long it was away, if the pause was seen. */
    Event resume(long wallMs, long elapsedMs) {
        Long paused = pausedElapsed >= 0 ? Math.max(0, elapsedMs - pausedElapsed) : null;
        pausedElapsed = -1;
        return new Event("resume", wallMs, paused);
    }

    /** A new or finished patrol forgets any pause. */
    void reset() { pausedElapsed = -1; }
}
