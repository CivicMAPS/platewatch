package au.com.civicmaps.platewatch;

import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ModeExplainerTest {
    @Test public void oneLinePerMode() {
        assertTrue(ModeExplainer.text(true).startsWith("Multi:"));
        assertTrue(ModeExplainer.text(false).startsWith("Single:"));
        assertTrue(ModeExplainer.text(true).length() <= 70);
        assertTrue(ModeExplainer.text(false).length() <= 70);
    }

    @Test public void dontShowAgainIsPerMode() {
        assertNotEquals(ModeExplainer.prefKey(true), ModeExplainer.prefKey(false));
    }
}
