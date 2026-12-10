package au.com.civicmaps.platewatch;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** Field test 2026-12-08 item 5: a sample every 5 minutes while a timing is open. */
public class BackgroundSamplesTest {
    private static final long MIN = 60_000L;

    @Test public void everyFiveMinutesUntilTheLastTimingEnds() {
        long t0 = 1_000_000L, until = t0+30*MIN;
        long at = t0;
        int samples = 0;
        while ((at = BackgroundSamples.nextAt(at,until))>0 && at<until) samples++;
        // 30 idle minutes: samples at +5, +10, +15, +20, +25, then the last at the timing's end.
        assertEquals(5,samples);
        assertEquals(until,BackgroundSamples.nextAt(t0+27*MIN,until));
    }

    @Test public void noneOnceNoTimingIsOpen() {
        assertEquals(0,BackgroundSamples.nextAt(5*MIN,5*MIN));
        assertEquals(0,BackgroundSamples.nextAt(5*MIN,0));
    }
}
