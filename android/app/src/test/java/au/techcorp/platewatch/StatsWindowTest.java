package au.techcorp.platewatch;

import static org.junit.Assert.*;

import org.junit.Test;

/** Field test item 5: frames and reads share one window; short windows report counts only. */
public class StatsWindowTest {

    @Test public void readsNeverExceedFramesAcrossWindowResets() {
        StatsWindow w = new StatsWindow(0);
        long now = 0;
        for (int i=0;i<1000;i++) {
            now += 70;
            if (now-w.since>=30_000) { assertTrue(w.reads<=w.frames); w.reset(now); }
            w.frame(i%3!=0);
            assertTrue(w.reads<=w.frames);
        }
    }

    @Test public void windowsUnderFiveSecondsHaveNullRates() {
        StatsWindow w = new StatsWindow(1_000);
        for (int i=0;i<9;i++) w.frame(true);
        assertNull(w.perMinute(w.frames,1_858));
        assertNull(w.perMinute(w.reads,1_858));
        assertEquals(9,w.frames);
        assertEquals(9,w.reads);
        assertNotNull(w.perMinute(w.frames,6_000));
        assertEquals(108.0,w.perMinute(w.frames,6_000),1e-9);
    }

    @Test public void ocrAverageCountsFinishedPassesOnly() {
        StatsWindow w = new StatsWindow(0);
        assertNull(w.ocrMsAvg());
        w.frame(true); w.frame(true);
        w.ocr(100);
        assertEquals(100.0,w.ocrMsAvg(),1e-9);
        w.reset(10);
        assertNull(w.ocrMsAvg());
        assertEquals(0,w.frames);
    }
}
