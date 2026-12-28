package au.com.civicmaps.platewatch;

import static org.junit.Assert.*;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import org.junit.Test;

/** Runs the vectors shared with tests/plateRules.test.ts so the native and web readers agree. */
public class PlateRulesTest {

    private static List<String> vectors() throws Exception {
        // Gradle runs unit tests from android/app; the vectors live in the web project's tests.
        File f = new File("../../tests/fixtures/plate-readings.tsv");
        if (!f.exists()) f = new File("tests/fixtures/plate-readings.tsv");
        return Files.readAllLines(f.toPath(),StandardCharsets.UTF_8);
    }

    @Test public void sharedVectors() throws Exception {
        int checked = 0;
        for (String line:vectors()) {
            if (line.isBlank() || line.startsWith("#")) continue;
            String[] c = line.split("\t");
            // A fourth column (a state): the state format fix, which the patrol reader applies too
            // (8 Dec item 2), except the web-only lower-case glyph rule (a fifth column: web).
            if (c.length>4 && "web".equals(c[4])) continue;
            String canonical = c.length>3 ? PlateRules.reading(c[3],PlateRules.plateCharacters(c[0])) : PlateRules.canonical(c[0]);
            assertEquals("canonical "+c[0],c[1],canonical);
            assertEquals("auto-capture "+c[0],"yes".equals(c[2]),PlateRules.autoCapture(canonical));
            checked++;
        }
        assertTrue("vectors read",checked>20);
    }

    /** Field log 27/12/2026: VICTORIA read as 1CTORA in a VIC patrol area was captured as 1CT0RA. */
    @Test public void signTextIsNoPlateInAVicArea() {
        for (String text:new String[] {"1CTORA","1CTORIA","V1CT0RIA","200M-Z00M"})
            assertFalse(text,PlateRules.autoCapture(PlateRules.reading("VIC",PlateRules.plateCharacters(text))));
        assertEquals("1CT0RA",PlateRules.reading("VIC","1CT0RA"));
        assertTrue(PlateRules.autoCapture("1CT0RA"));
    }

    /** Field test 2026-12-08 item 2: up to 2 swaps, in patrol too (shared with tests/plateRules.test.ts). */
    @Test public void detectedStateWinsOverTheArea() {
        // A QLD plate read in a VIC patrol area keeps its QLD format (IPJ50D, not 1PJ5OD).
        assertEquals("QLD",PlateRules.registrationState("QLD","VIC"));
        assertEquals("IPJ50D",PlateRules.reading(PlateRules.registrationState("QLD","VIC"),"IPJ50D"));
        // No state read on the plate: the area's.
        assertEquals("VIC",PlateRules.registrationState("","VIC"));
        assertEquals("1PJ5OD",PlateRules.reading(PlateRules.registrationState("","VIC"),"IPJ50D"));
    }

    @Test public void stateFormatFix() {
        assertEquals("1PJ5OD",PlateRules.reading("VIC","IPJ50D"));
        assertEquals("ZEN393",PlateRules.reading("VIC","2EN393"));
        assertEquals("1OY3HW",PlateRules.reading("VIC","10Y3HW"));
        // Without the state, as before (canonical).
        assertEquals("IPJ50D",PlateRules.reading("","IPJ50D"));
        assertNull(PlateRules.stateFix("10Y3HW","NSW"));
        assertNull(PlateRules.stateFix("1OY3HW","VIC"));
        assertNull(PlateRules.stateFix("ALLPACE","VIC"));
        // The 9 true plates of the 8 Dec test stay as read.
        for (String p:new String[] {"1DU7LX","AQZ122","1WU6DL","TUH241","XZF157","BJA378","1IY2VY","1PJ5OD","ZEN393"})
            assertEquals(p,PlateRules.reading("VIC",p));
    }

    /** Field test 2026-12-07 item 3.1: accents folded before characters are dropped. */
    @Test public void accentsFolded() {
        assertEquals("UVR705",PlateRules.canonical("UVR7\u00D65"));
        assertEquals("1ZZ3CL",PlateRules.canonical("1\u017DZ3\u010CL"));
        assertEquals("1EAQ718",PlateRules.canonical("\u0130EAQ718"));
        assertEquals("UVR7O5",PlateRules.plateCharacters("VIC UVR7\u00D65"));
        assertEquals("1ZZ3CL",PlateRules.plateCharacters("1\u017DZ 3\u010CL"));
        assertEquals("1IEAQ718",PlateRules.normalise("1\u0130EAQ718"));
        assertTrue(PlateRules.variant("UVR7\u00D65","UVR705"));
    }

    /** Look-alike classes shared with tests/plate.test.ts (tests/fixtures/plate-lookalikes.tsv). */
    @Test public void lookalikes() throws Exception {
        File f = new File("../../tests/fixtures/plate-lookalikes.tsv");
        if (!f.exists()) f = new File("tests/fixtures/plate-lookalikes.tsv");
        int checked = 0;
        for (String line:Files.readAllLines(f.toPath(),StandardCharsets.UTF_8)) {
            if (line.isBlank() || line.startsWith("#")) continue;
            String[] c = line.split("\t");
            assertEquals("lookalike "+c[0]+" / "+c[1],"possible".equals(c[2]),PlateRules.lookalike(c[0],c[1]));
            checked++;
        }
        assertTrue("look-alike vectors read",checked>10);
    }

    /** States printed on plates, shared with tests/vehicleRead.test.ts (tests/fixtures/plate-states.tsv). */
    @Test public void states() throws Exception {
        File f = new File("../../tests/fixtures/plate-states.tsv");
        if (!f.exists()) f = new File("tests/fixtures/plate-states.tsv");
        int checked = 0;
        for (String line:Files.readAllLines(f.toPath(),StandardCharsets.UTF_8)) {
            if (line.isBlank() || line.startsWith("#")) continue;
            String[] c = line.split("\t",-1);
            assertEquals("state "+c[0],c[1],PlateRules.state(c[0]));
            checked++;
        }
        assertTrue("state vectors read",checked>15);
    }

    /** Plate characters of a line, shared with tests/plateRules.test.ts (tests/fixtures/plate-lines.tsv). */
    @Test public void plateLines() throws Exception {
        File f = new File("../../tests/fixtures/plate-lines.tsv");
        if (!f.exists()) f = new File("tests/fixtures/plate-lines.tsv");
        int checked = 0;
        for (String line:Files.readAllLines(f.toPath(),StandardCharsets.UTF_8)) {
            if (line.isBlank() || line.startsWith("#")) continue;
            String[] c = line.split("\t",-1);
            assertEquals("plate characters "+c[0],c[1],PlateRules.plateCharacters(c[0]));
            checked++;
        }
        assertTrue("line vectors read",checked>8);
    }

    @Test public void shortMakesAreBadges() {
        assertTrue(PlateRules.makeBadge("FORD"));
        assertTrue(PlateRules.makeBadge("BMW"));
        assertTrue(PlateRules.makeBadge("KIA"));
        assertTrue(PlateRules.makeBadge("NISSAN"));
        assertTrue(PlateRules.makeBadge("MG"));
        assertTrue(PlateRules.makeBadge("RANGE ROVER SPORT"));
        assertTrue(PlateRules.makeBadge("HILUX TURBO"));
        // Spaced letters with look-alikes: the same in makeFromText (tests/review99c904f.test.ts).
        assertTrue(PlateRules.makeBadge("T 0 Y 0 T A"));
        assertFalse(PlateRules.makeBadge("T U R B 0"));
        assertFalse(PlateRules.makeBadge("M 6"));
        assertFalse(PlateRules.makeBadge("KIA 123"));
        assertTrue(PlateRules.makeBadge("KIA EV6"));
        // Field log 29/12/2026: read as a plate, with a timer started.
        for (String text:new String[] {"MODEL 3","MODEL3","M0DEL 3","MODEL Y"}) {
            assertTrue(text,PlateRules.makeBadge(text));
            assertFalse(text,PlateRules.autoCapture(PlateRules.reading("VIC",text)));
        }
        assertFalse(PlateRules.makeBadge("ALL MODELS"));
        // Names no make: must not use up the capture's one badge. Still never a plate.
        assertFalse(PlateRules.makeBadge("TURBO"));
        assertFalse(PlateRules.makeBadge("SPORT"));
        assertTrue(PlateRules.badgeWord("TURBO"));
        assertFalse(PlateRules.makeBadge("KIA123"));
        assertFalse(PlateRules.makeBadge("1QR6QX"));
    }

    @Test public void variants() {
        assertTrue(PlateRules.variant("1QR6QX","1QP6QX"));
        assertTrue(PlateRules.variant("1QR6QX","1QD6QX"));
        assertTrue(PlateRules.variant("EQF8877","EQFB877"));
        assertTrue(PlateRules.variant("EQF8877","QF8877"));
        assertTrue(PlateRules.variant("ABO123","AB0123"));
        assertFalse(PlateRules.variant("1QR6QX","3QF90T"));
        assertFalse(PlateRules.variant("ZQF907","5QX5QZ"));
        assertFalse(PlateRules.variant("ABC123","ABC789"));
    }
}
