package au.com.civicmaps.platewatch;

import static org.junit.Assert.*;

import java.util.Set;
import org.junit.Test;

/** Badge-to-vehicle association during patrol (review 30/11/2026: a badge must not reach the wrong scan). */
public class BadgeTrackerTest {
    private static final long W = 4_000;

    @Test public void badgeWithThePlateGoesWithItsCapture() {
        BadgeTracker t = new BadgeTracker();
        assertNull(t.seen("TOYOTA",Set.of("1AB2CD"),1_000,W));
        assertEquals("TOYOTA",t.forCapture("1AB2CD",1_500,W));
        assertEquals("used once","",t.forCapture("1AB2CD",1_600,W));
    }

    @Test public void lateBadgeGoesToTheSameVehicleOnly() {
        BadgeTracker t = new BadgeTracker();
        t.captured("1AB2CD",false,1_000);
        assertEquals("1AB2CD",t.seen("TOYOTA",Set.of("1AB2CD"),2_000,W));
        // A variant reading of the same plate counts as the same vehicle.
        BadgeTracker u = new BadgeTracker();
        u.captured("1QR6QX",false,1_000);
        assertEquals("1QR6QX",u.seen("TOYOTA",Set.of("1QP6QX"),2_000,W));
    }

    /** Codex P1: capture A without a badge, then vehicle B with a Toyota badge within the window. */
    @Test public void badgeOnAnotherVehicleIsNotGivenToTheEarlierCapture() {
        BadgeTracker t = new BadgeTracker();
        t.captured("1AB2CD",false,1_000);
        assertNull("not A's badge",t.seen("TOYOTA",Set.of("2XY9ZZ"),2_000,W));
        assertEquals("","",t.forCapture("1AB2CD",2_100,W));
        assertEquals("B's capture gets it","TOYOTA",t.forCapture("2XY9ZZ",2_200,W));
        assertEquals("and only once","",t.forCapture("2XY9ZZ",2_300,W));
    }

    @Test public void badgeWithNoPlateOrSeveralPlatesIsNotUsed() {
        BadgeTracker t = new BadgeTracker();
        t.captured("1AB2CD",false,1_000);
        assertNull(t.seen("TOYOTA",Set.of(),1_500,W));
        assertEquals("",t.forCapture("1AB2CD",1_600,W));
        assertNull(t.seen("TOYOTA",Set.of("1AB2CD","2XY9ZZ"),1_700,W));
        assertEquals("",t.forCapture("1AB2CD",1_800,W));
        assertEquals("",t.forCapture("2XY9ZZ",1_800,W));
    }

    @Test public void staleBadgeIsNotUsed() {
        BadgeTracker t = new BadgeTracker();
        t.seen("TOYOTA",Set.of("1AB2CD"),1_000,W);
        assertEquals("",t.forCapture("1AB2CD",1_000+W+1,W));
        t.captured("1AB2CD",false,10_000);
        assertNull(t.seen("TOYOTA",Set.of("1AB2CD"),10_000+W+1,W));
    }

    @Test public void captureThatHadABadgeGetsNoSecond() {
        BadgeTracker t = new BadgeTracker();
        t.captured("1AB2CD",true,1_000);
        assertNull(t.seen("HILUX",Set.of("1AB2CD"),1_500,W));
    }
}
