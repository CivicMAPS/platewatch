package au.techcorp.platewatch;

/**
 * One patrol diagnostics window (field test 2026-12-04, item 5): frames and reads are counted
 * together and reset together, so reads never exceed frames (a frame is read at most once).
 * Rates over windows shorter than MIN_RATE_MS are null: only the raw counts mean anything there.
 * Plain Java so it runs in JUnit.
 */
final class StatsWindow {
    static final long MIN_RATE_MS = 5_000;

    long since;
    int frames, reads, ocrDone;
    long ocrMs;

    StatsWindow(long now) { reset(now); }

    void reset(long now) { since = now; frames = reads = ocrDone = 0; ocrMs = 0; }

    /** A camera frame arrived; `read` when it is sent to OCR. */
    void frame(boolean read) { frames++; if (read) reads++; }

    /** An OCR pass finished, `ms` after the frame was taken. */
    void ocr(long ms) { ocrMs += ms; ocrDone++; }

    long elapsedMs(long now) { return Math.max(0,now-since); }

    /** Per minute over the window, or null when the window is too short for a rate. */
    Double perMinute(int count,long now) {
        long ms = elapsedMs(now);
        return ms<MIN_RATE_MS ? null : count*60_000.0/ms;
    }

    /** Mean OCR time of the passes that finished in this window, or null when none did. */
    Double ocrMsAvg() { return ocrDone>0 ? ocrMs/(double)ocrDone : null; }
}
