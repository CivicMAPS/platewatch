package au.com.civicmaps.platewatch;

import static org.junit.Assert.*;

import org.junit.Test;

/**
 * Field test item 5: frames and reads share one window; short windows report counts only.
 * Field test 2026-12-07 item 6.3: reads are OCR runs started, dropped frames are allowed reads
 * skipped while OCR is busy, and frames == reads + dropped + paced; completions count in the
 * window their run started in.
 */
public class StatsWindowTest {

    private static void assertInvariant(StatsWindow w) {
        assertEquals(w.frames,w.reads+w.dropped+w.paced);
    }

    @Test public void framesAreReadsPlusDroppedPlusPacedAcrossWindowResets() {
        StatsWindow w = new StatsWindow(0);
        long now = 0;
        int pending = -1;
        for (int i=0;i<1000;i++) {
            now += 70;
            if (w.canClose(now,30_000)) { assertInvariant(w); w.reset(now); }
            boolean allowed = i%3!=0;
            if (!allowed) w.paced();
            else if (w.busy()) w.dropped();
            else pending = w.started();
            // Each run takes two frames to finish.
            if (pending>=0 && i%2==1) { w.finished(pending,140); pending = -1; }
            assertInvariant(w);
            assertTrue(w.reads<=w.frames);
        }
    }

    @Test public void readsCountRunsStartedNotFramesAllowed() {
        StatsWindow w = new StatsWindow(0);
        int run = w.started();
        assertTrue(w.busy());
        w.dropped(); w.dropped();
        w.paced();
        assertEquals(4,w.frames);
        assertEquals(1,w.reads);
        assertEquals(2,w.dropped);
        assertEquals(1,w.paced);
        w.finished(run,90);
        assertFalse(w.busy());
        assertEquals(1,w.ocrDone);
        assertInvariant(w);
    }

    @Test public void aReadThatCouldNotStartCountsAsDropped() {
        StatsWindow w = new StatsWindow(0);
        w.notStarted(w.started());
        assertEquals(0,w.reads);
        assertEquals(1,w.dropped);
        assertFalse(w.busy());
        assertInvariant(w);
    }

    @Test public void theWindowStaysOpenWhileItsRunIsInFlight() {
        StatsWindow w = new StatsWindow(0);
        int run = w.started();
        assertFalse(w.canClose(30_000,30_000));
        w.finished(run,250);
        assertTrue(w.canClose(30_000,30_000));
        assertEquals(1,w.ocrDone);
        assertEquals(250.0,w.ocrMsAvg(),1e-9);
    }

    @Test public void aCompletionFromAnEarlierWindowIsNotCountedInALaterOne() {
        StatsWindow w = new StatsWindow(0);
        int run = w.started();
        // A patrol restart resets the window with the run still going.
        w.reset(10);
        w.finished(run,300);
        assertEquals(0,w.ocrDone);
        assertNull(w.ocrMsAvg());
        assertFalse(w.busy());
    }

    @Test public void windowsUnderFiveSecondsHaveNullRates() {
        StatsWindow w = new StatsWindow(1_000);
        for (int i=0;i<9;i++) w.finished(w.started(),10);
        assertNull(w.perMinute(w.frames,1_858));
        assertNull(w.perMinute(w.reads,1_858));
        assertEquals(9,w.frames);
        assertEquals(9,w.reads);
        assertNotNull(w.perMinute(w.frames,6_000));
        assertEquals(108.0,w.perMinute(w.frames,6_000),1e-9);
    }

    @Test public void ocrAverageCountsFinishedRunsOnly() {
        StatsWindow w = new StatsWindow(0);
        assertNull(w.ocrMsAvg());
        int a = w.started();
        w.finished(a,100);
        w.started();
        assertEquals(100.0,w.ocrMsAvg(),1e-9);
        w.reset(10);
        assertNull(w.ocrMsAvg());
        assertEquals(0,w.frames);
    }
}
