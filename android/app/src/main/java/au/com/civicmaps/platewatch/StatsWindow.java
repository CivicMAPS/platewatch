package au.com.civicmaps.platewatch;

/**
 * One patrol diagnostics window (field test 2026-12-04, item 5; 2026-12-07 item 6.3).
 *
 * Every camera frame is counted once, as exactly one of:
 * - `reads`: an OCR run actually started on it;
 * - `dropped`: a read was allowed (pacer or shutter) but skipped because OCR was still busy;
 * - `paced`: no read was allowed (thermal pacing, or single mode waiting for the shutter).
 * So frames == reads + dropped + paced in every window.
 *
 * An OCR completion counts in the window its run started in: the window does not close while a
 * run is in flight (`canClose`), and a completion from an earlier window is not counted in a
 * later one. Rates over windows shorter than MIN_RATE_MS are null: only the raw counts mean
 * anything there. Plain Java so it runs in JUnit.
 */
final class StatsWindow {
    static final long MIN_RATE_MS = 5_000;

    long since;
    int frames, reads, dropped, paced, ocrDone;
    long ocrMs;
    /** Runs started and not yet finished (across windows). */
    int inFlight;
    /** Which window this is; a run carries the one it started in. */
    int generation;

    StatsWindow(long now) { reset(now); }

    void reset(long now) { since = now; frames = reads = dropped = paced = ocrDone = 0; ocrMs = 0; generation++; }

    /** A frame on which no read was allowed. */
    void paced() { frames++; paced++; }

    /** A frame whose allowed read was skipped because OCR was busy. */
    void dropped() { frames++; dropped++; }

    /** An OCR run started on this frame; returns the window it belongs to. */
    int started() { frames++; reads++; inFlight++; return generation; }

    /** The run started in window `gen` finished after `ms`; counted only in that window. */
    void finished(int gen,long ms) {
        inFlight = Math.max(0,inFlight-1);
        if (gen!=generation) return;
        ocrMs += ms; ocrDone++;
    }

    /** The run could not start after all (the reader threw): the frame counts as dropped. */
    void notStarted(int gen) {
        inFlight = Math.max(0,inFlight-1);
        if (gen!=generation) return;
        reads--; dropped++;
    }

    /** OCR is still running: the next allowed read is dropped. */
    boolean busy() { return inFlight>0; }

    /** The window may close: its interval is up and no run it started is still in flight. */
    boolean canClose(long now,long intervalMs) { return elapsedMs(now)>=intervalMs && inFlight==0; }

    long elapsedMs(long now) { return Math.max(0,now-since); }

    /** Per minute over the window, or null when the window is too short for a rate. */
    Double perMinute(int count,long now) {
        long ms = elapsedMs(now);
        return ms<MIN_RATE_MS ? null : count*60_000.0/ms;
    }

    /** Mean OCR time of the runs this window started and finished, or null when none did. */
    Double ocrMsAvg() { return ocrDone>0 ? ocrMs/(double)ocrDone : null; }
}
