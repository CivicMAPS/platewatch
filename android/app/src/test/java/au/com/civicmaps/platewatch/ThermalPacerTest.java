package au.com.civicmaps.platewatch;

import static org.junit.Assert.assertEquals;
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
}
