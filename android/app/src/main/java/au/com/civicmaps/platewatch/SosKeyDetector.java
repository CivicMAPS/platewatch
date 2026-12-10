package au.com.civicmaps.platewatch;

/**
 * Hardware SOS shortcut (WS3 1.3, owner decision OQ26-4 / OQ33-2): three presses of volume-down
 * within two seconds raise Code 1. Pure and clock-driven so it can be unit tested; key repeats
 * (a held button) are ignored by the caller. After a trigger the count starts again.
 */
public final class SosKeyDetector {
    public static final int PRESSES = 3;
    public static final long WINDOW_MS = 2000;

    private final long[] times = new long[PRESSES];
    private int count = 0;

    /** Records one press at {@code nowMs}; true when it completes the pattern. */
    public synchronized boolean press(long nowMs) {
        // Keep only the presses still inside the window that ends now.
        int kept = 0;
        for (int i = 0; i < count; i++) if (nowMs - times[i] <= WINDOW_MS && nowMs >= times[i]) times[kept++] = times[i];
        count = kept;
        times[count++] = nowMs;
        if (count >= PRESSES) {
            count = 0;
            return true;
        }
        return false;
    }

    public synchronized void reset() { count = 0; }
}
