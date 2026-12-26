package au.com.civicmaps.platewatch;

import static org.junit.Assert.*;

import java.util.Arrays;
import org.junit.Test;

public class HotPlatesTest {
    private static final long GAP = 1500, WINDOW = 10_000;

    private static HotPlates listed(String... plates) { HotPlates h = new HotPlates(); h.set(Arrays.asList(plates)); return h; }

    @Test public void aListedPlateReadInTwoFramesIsCapturedOnce() {
        HotPlates h = listed("abc-124");
        assertFalse(h.capture("ABC124",0,GAP,WINDOW));
        assertTrue(h.capture("ABC124",300,GAP,WINDOW));
        assertFalse(h.capture("ABC124",600,GAP,WINDOW));
        assertTrue(h.capturedRecently("ABC124",600,WINDOW));
    }

    @Test public void oneFrameOrFramesTooFarApartAreNotEnough() {
        HotPlates h = listed("ABC124");
        assertFalse(h.capture("ABC124",0,GAP,WINDOW));
        assertFalse(h.capture("ABC124",2_000,GAP,WINDOW));
        assertTrue(h.capture("ABC124",2_300,GAP,WINDOW));
    }

    @Test public void aListedPlateKeepsItsLeadingCharacter() {
        assertEquals("1ABC124",listed("1ABC124").keepListed("ABC124","1ABC124"));
        // Both listed: the reading as read is the exact match (PR #183 review).
        assertEquals("1ABC124",listed("ABC124","1ABC124").keepListed("ABC124","1ABC124"));
        assertEquals("ABC124",listed("ABC124").keepListed("ABC124","1ABC124"));
        assertEquals("ABC124",listed("XYZ987").keepListed("ABC124","1ABC124"));
    }

    @Test public void aLookAlikeOfAListedPlateIsNotOne() {
        HotPlates h = listed("ABC124");
        assertFalse(h.capture("ABC123",0,GAP,WINDOW));
        assertFalse(h.capture("ABC123",300,GAP,WINDOW));
    }

    @Test public void aPlateTheCameraCapturedItselfIsNotCapturedAgainWhileInView() {
        HotPlates h = listed("ABC124");
        h.captured("ABC124",0);
        assertFalse(h.capture("ABC124",300,GAP,WINDOW));
        assertFalse(h.capture("ABC124",9_000,GAP,WINDOW));
        assertFalse(h.capture("ABC124",18_000,GAP,WINDOW)); // the window rolls while it is in view
        assertFalse(h.capture("ABC124",40_000,GAP,WINDOW));
        assertTrue(h.capture("ABC124",40_300,GAP,WINDOW));
    }

    @Test public void aNewListReplacesTheOldOne() {
        HotPlates h = listed("ABC124");
        h.set(Arrays.asList("XYZ789"));
        h.capture("ABC124",0,GAP,WINDOW);
        assertFalse(h.capture("ABC124",300,GAP,WINDOW));
        h.capture("XYZ789",0,GAP,WINDOW);
        assertTrue(h.capture("XYZ789",300,GAP,WINDOW));
    }
}
