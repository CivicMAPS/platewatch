package au.techcorp.platewatch;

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
            // A fourth column (a state) is the single-capture state format fix (3.2), web review only.
            if (c.length>3) continue;
            String canonical = PlateRules.canonical(c[0]);
            assertEquals("canonical "+c[0],c[1],canonical);
            assertEquals("auto-capture "+c[0],"yes".equals(c[2]),PlateRules.autoCapture(canonical));
            checked++;
        }
        assertTrue("vectors read",checked>20);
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
