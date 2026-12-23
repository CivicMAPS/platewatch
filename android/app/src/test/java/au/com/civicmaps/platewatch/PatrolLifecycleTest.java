package au.com.civicmaps.platewatch;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class PatrolLifecycleTest {
    @Test public void resumeReportsHowLongThePatrolWasPaused() {
        PatrolLifecycle life = new PatrolLifecycle();
        PatrolLifecycle.Event p = life.pause(1_000_000L, 30_000L);
        assertEquals("pause", p.state);
        assertEquals(1_000_000L, p.at);
        assertNull(p.pausedMs);
        PatrolLifecycle.Event r = life.resume(1_085_500L, 115_500L);
        assertEquals("resume", r.state);
        assertEquals(Long.valueOf(85_500L), r.pausedMs);
    }

    @Test public void aRepeatedPauseKeepsTheFirstTime() {
        PatrolLifecycle life = new PatrolLifecycle();
        life.pause(0, 10_000L);
        life.pause(0, 12_000L);
        assertEquals(Long.valueOf(5_000L), life.resume(0, 15_000L).pausedMs);
    }

    @Test public void aResumeWithoutAPauseHasNoDuration() {
        PatrolLifecycle life = new PatrolLifecycle();
        assertNull(life.resume(0, 5_000L).pausedMs);
        life.pause(0, 1_000L);
        life.reset();
        assertNull(life.resume(0, 9_000L).pausedMs);
    }
}
