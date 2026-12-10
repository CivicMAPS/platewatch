package au.com.civicmaps.platewatch;

/**
 * OCR rate as the phone heats up (owner decision 2026-12-06, after the 5 Dec field test: battery
 * +8.7 °C in 5 min off the charger, thermal status 0 → 2, frames/min down 43%).
 * Android thermal status 0 none: no cap. 1 light: about 6 reads/s. 2 moderate or worse: about 3 reads/s.
 * The shutter is never paced. Plain Java so it runs in JUnit.
 */
final class ThermalPacer {
    static final long GAP_LIGHT_MS = 1000/6, GAP_MODERATE_MS = 1000/3;

    private int thermal;
    private long lastRead = Long.MIN_VALUE/2;

    void thermal(int status) { thermal = Math.max(0,status); }

    int thermal() { return thermal; }

    /** The phone is hot enough that reads are slowed: the officer sees a heat indicator. */
    boolean hot() { return thermal>=1; }

    long gapMs() { return thermal>=2 ? GAP_MODERATE_MS : thermal==1 ? GAP_LIGHT_MS : 0; }

    /** Whether an automatic read may start at `now` (ms, monotonic); records it when it may. */
    boolean allow(long now) {
        if (now-lastRead<gapMs()) return false;
        lastRead = now;
        return true;
    }
}
