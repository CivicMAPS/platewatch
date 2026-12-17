package au.com.civicmaps.platewatch;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ThermalPacerTest {
    private static int readsInOneSecond(ThermalPacer p) {
        int n = 0;
        // Frames at 30 fps for one second.
        for (long t=10_000; t<11_000; t+=33) if (p.allow(t)) n++;
        return n;
    }

    @Test public void coolPhoneReadsEveryFrame() {
        ThermalPacer p = new ThermalPacer();
        assertFalse(p.hot());
        assertEquals(31,readsInOneSecond(p));
    }

    @Test public void lightThrottlingCapsAtAboutSixPerSecond() {
        ThermalPacer p = new ThermalPacer();
        p.thermal(1);
        assertTrue(p.hot());
        int n = readsInOneSecond(p);
        assertTrue("got "+n, n>=5 && n<=6);
    }

    @Test public void moderateOrWorseCapsAtAboutThreePerSecond() {
        for (int status=2; status<=6; status++) {
            ThermalPacer p = new ThermalPacer();
            p.thermal(status);
            int n = readsInOneSecond(p);
            assertTrue("status "+status+" got "+n, n>=2 && n<=3);
        }
    }

    @Test public void coolingDownLiftsTheCap() {
        ThermalPacer p = new ThermalPacer();
        p.thermal(2);
        p.thermal(0);
        assertFalse(p.hot());
        assertEquals(0L,p.gapMs());
    }

    @Test public void headroomForecastSlowsBeforeTheStatusRises() {
        ThermalPacer p = new ThermalPacer();
        p.headroom(Float.NaN);
        assertEquals(0,p.level());
        p.headroom(0.79f);
        assertEquals(0,p.level());
        p.headroom(0.85f);
        assertEquals(1,p.level());
        assertTrue(p.hot());
        assertEquals(ThermalPacer.GAP_LIGHT_MS,p.gapMs());
        p.headroom(0.97f);
        assertEquals(2,p.level());
        p.thermal(4);
        p.headroom(0.5f);
        assertEquals("status still counts, capped at 2",2,p.level());
    }

    @Test public void frameRateCapFollowsHeatScreenAndIdle() {
        ThermalPacer p = new ThermalPacer();
        assertEquals(0,p.fpsCap(false,false));
        assertEquals(ThermalPacer.FPS_IDLE,p.fpsCap(false,true));
        assertEquals(ThermalPacer.FPS_HIDDEN,p.fpsCap(true,false));
        p.thermal(1);
        assertEquals(ThermalPacer.FPS_LIGHT,p.fpsCap(false,false));
        p.thermal(2);
        assertEquals(ThermalPacer.FPS_MODERATE,p.fpsCap(false,true));
        assertEquals(ThermalPacer.FPS_HIDDEN,p.fpsCap(true,false));
    }

    @Test public void capKeepsEnoughFramesForThePacedReads() {
        // Each cap gives at least twice the reads the pacer allows at that level.
        assertTrue(ThermalPacer.FPS_LIGHT>=2*(1000/ThermalPacer.GAP_LIGHT_MS));
        assertTrue(ThermalPacer.FPS_MODERATE>=2*(1000/ThermalPacer.GAP_MODERATE_MS));
    }

    @Test public void idleOnlyWhenWalkingWithoutTorchAfterTenSeconds() {
        long last = 1_000;
        assertFalse(ThermalPacer.idle(last+9_999,last,false,false));
        assertTrue(ThermalPacer.idle(last+10_000,last,false,false));
        assertFalse(ThermalPacer.idle(last+60_000,last,true,false));
        assertFalse(ThermalPacer.idle(last+60_000,last,false,true));
    }

    @Test public void rangePicksHighestTopUnderTheCapThenHighestBottom() {
        int[][] ranges = {{7,30},{15,30},{30,30},{15,15},{8,15},{10,10},{24,24}};
        assertArrayEquals(new int[]{15,15},ThermalPacer.range(ranges,15));
        assertArrayEquals(new int[]{10,10},ThermalPacer.range(ranges,10));
        assertArrayEquals(new int[]{10,10},ThermalPacer.range(ranges,12));
        assertNull(ThermalPacer.range(ranges,0));
        assertNull(ThermalPacer.range(new int[0][],15));
    }

    @Test public void rangeFallsBackToTheLowestTopWhenAllAreAboveTheCap() {
        int[][] ranges = {{15,30},{30,30},{12,20},{20,20}};
        assertArrayEquals(new int[]{20,20},ThermalPacer.range(ranges,5));
    }
}
