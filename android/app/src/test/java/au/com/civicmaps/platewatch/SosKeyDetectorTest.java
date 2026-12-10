package au.com.civicmaps.platewatch;

import static org.junit.Assert.*;

import org.junit.Test;

/** WS3 1.3: volume-down ×3 within 2 s raises Code 1; slower presses never do. */
public class SosKeyDetectorTest {
    @Test public void threePressesWithinTwoSecondsTrigger() {
        SosKeyDetector d = new SosKeyDetector();
        assertFalse(d.press(1000));
        assertFalse(d.press(1500));
        assertTrue(d.press(2900));
    }

    @Test public void slowPressesNeverTrigger() {
        SosKeyDetector d = new SosKeyDetector();
        assertFalse(d.press(0));
        assertFalse(d.press(1500));
        assertFalse(d.press(3000)); // the first press fell out of the window
        assertTrue(d.press(3400)); // 1500, 3000, 3400 are within 2 s
    }

    @Test public void countRestartsAfterATrigger() {
        SosKeyDetector d = new SosKeyDetector();
        d.press(0); d.press(100);
        assertTrue(d.press(200));
        assertFalse(d.press(300));
        assertFalse(d.press(400));
        assertTrue(d.press(500));
    }
}
