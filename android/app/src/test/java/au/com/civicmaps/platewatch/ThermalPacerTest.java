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

    /** Field log 29/12/2026: status 1 to 3 through a whole summer morning, and not one logo was read. */
    @Test public void logosAreReadOnAHotPhoneUntilCritical() {
        for (int status=0; status<=3; status++) assertFalse("status "+status,ThermalPacer.logosPaused(status));
        for (int status=4; status<=6; status++) assertTrue("status "+status,ThermalPacer.logosPaused(status));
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

    @Test public void idleOnlyWhenWalkingWithoutTorchInHotHoursAfterTenSeconds() {
        long last = 1_000;
        assertFalse(ThermalPacer.idle(last+9_999,last,false,false,true));
        assertTrue(ThermalPacer.idle(last+10_000,last,false,false,true));
        assertFalse(ThermalPacer.idle(last+60_000,last,true,false,true));
        assertFalse(ThermalPacer.idle(last+60_000,last,false,true,true));
        assertFalse("outside hot hours",ThermalPacer.idle(last+60_000,last,false,false,false));
    }

    @Test public void hotHoursAreTwoToSixPmOnTheDeviceClock() {
        assertFalse(ThermalPacer.hotHours(13*60+59));
        assertTrue(ThermalPacer.hotHours(14*60));
        assertTrue(ThermalPacer.hotHours(17*60+59));
        assertFalse(ThermalPacer.hotHours(18*60));
        assertFalse(ThermalPacer.hotHours(0));
    }

    @Test public void hotHoursCountAWarmForecastSooner() {
        ThermalPacer p = new ThermalPacer();
        p.headroom(0.75f);
        assertEquals(0,p.level());
        p.hotHours(true);
        assertEquals(1,p.level());
        p.headroom(0.65f);
        assertEquals(0,p.level());
        p.headroom(0.96f);
        assertEquals(2,p.level());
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

    @Test public void severeWalkingHeatHoldsThroughBriefRecoveryButVehicleKeepsItsRate() {
        ThermalPacer p = new ThermalPacer();
        p.thermal(3);
        assertTrue(p.allow(1000,false));
        assertFalse(p.allow(1350,false));
        p.thermal(2);
        assertFalse(p.allow(1450,false));
        assertTrue(p.allow(1500,false));
        assertTrue(p.allow(1834,true));
        p.thermal(0);
        assertTrue(p.allow(12000,false));
        assertTrue(p.allow(12033,false));
    }
}
