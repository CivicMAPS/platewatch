package au.com.civicmaps.platewatch;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import java.util.Map;
import org.junit.Test;

/** Phase 02b: the readings of one car counted frame by frame (field test 15/12/2026). */
public class ReadVotesTest {
    private static final long WINDOW = 4000;

    @Test public void countsTheReadingsOfOneCar() {
        ReadVotes v = new ReadVotes();
        ReadVotes.Car a = v.add("UFH308",0,WINDOW);
        assertSame(a,v.add("UFH300",100,WINDOW));
        assertSame(a,v.add("UFH308",200,WINDOW));
        assertEquals("UFH308",a.leader());
        assertEquals(2,a.count("UFH308"));
        assertEquals(3,a.frames());
        assertEquals(1,v.size());
    }

    /** Capture workplan M0: the first frame of a car is kept, so the sighting can report it. */
    @Test public void remembersWhenTheCarWasFirstRead() {
        ReadVotes v = new ReadVotes();
        ReadVotes.Car a = v.add("UFH308",1_000,WINDOW);
        v.add("UFH300",1_400,WINDOW);
        v.add("UFH308",1_900,WINDOW);
        assertEquals(1_000,a.firstFrameAt());
        // Not read for longer than the window: the next read starts a new car with its own first frame.
        ReadVotes.Car b = v.add("UFH308",9_000,WINDOW);
        assertNotSame(a,b);
        assertEquals(9_000,b.firstFrameAt());
    }

    /** PR #143 review: the first frame's own time, not the time its OCR finished. */
    @Test public void keepsTheFirstFramesTakenTime() {
        ReadVotes v = new ReadVotes();
        // Frame taken at 50_000 (wall clock), its OCR finished at elapsed 1_120.
        ReadVotes.Car a = v.add("UFH308",1_120,WINDOW,50_000);
        // A later, slower frame: taken at 50_400, OCR finished at elapsed 1_900.
        assertSame(a,v.add("UFH308",1_900,WINDOW,50_400));
        assertEquals(50_000,a.firstFrameAt());
    }

    @Test public void anotherPlateIsAnotherCar() {
        ReadVotes v = new ReadVotes();
        ReadVotes.Car a = v.add("UFH308",0,WINDOW);
        ReadVotes.Car b = v.add("1NW7LM",50,WINDOW);
        assertNotSame(a,b);
        assertEquals(2,v.size());
    }

    @Test public void tiesGoToTheMostRecentReading() {
        ReadVotes v = new ReadVotes();
        ReadVotes.Car a = v.add("BKJ96E",0,WINDOW);
        v.add("BKJ966",100,WINDOW);
        assertEquals("BKJ966",a.leader());
        v.add("BKJ96E",200,WINDOW);
        assertEquals("BKJ96E",a.leader());
    }

    @Test public void captureTakesTheReadingMoreFramesSaw() {
        ReadVotes v = new ReadVotes();
        // Two frames read CHE860; the third frame reads CHE660 and completes the agreement.
        v.add("CHE860",0,WINDOW);
        v.add("CHE860",80,WINDOW);
        ReadVotes.Car a = v.add("CHE660",160,WINDOW);
        assertEquals("CHE860",a.captureReading("CHE660"));
        // One frame each: the current frame, as before.
        ReadVotes w = new ReadVotes();
        w.add("TGS392",0,WINDOW);
        ReadVotes.Car b = w.add("WGS392",80,WINDOW);
        assertEquals("WGS392",b.captureReading("WGS392"));
    }

    @Test public void forgetsACarOutOfView() {
        ReadVotes v = new ReadVotes();
        ReadVotes.Car a = v.add("1QV6HR",0,WINDOW);
        ReadVotes.Car b = v.add("1QV6HR",WINDOW+1,WINDOW);
        assertNotSame(a,b);
        assertEquals(1,b.frames());
        assertNull(v.carOf("ZZZ999"));
    }

    @Test public void reportsAfterCaptureWhenTheCountsChange() {
        ReadVotes v = new ReadVotes();
        ReadVotes.Car a = v.add("1OV6HR",0,WINDOW);
        v.add("1QV6HR",50,WINDOW);
        assertFalse("not before capture",v.reportDue(a,60,500));
        a.captured = "1QV6HR";
        assertTrue(v.reportDue(a,60,500));
        assertFalse("unchanged",v.reportDue(a,70,500));
        v.add("1QV6HR",100,WINDOW);
        assertFalse("same leader, too soon",v.reportDue(a,100,500));
        assertTrue("same leader, after the gap",v.reportDue(a,600,500));
        v.add("1OV6HR",650,WINDOW);
        v.add("1OV6HR",700,WINDOW);
        assertEquals("1OV6HR",a.leader());
        assertTrue("leader changed",v.reportDue(a,710,500));
        Map<String,Integer> votes = a.votes();
        assertEquals(Integer.valueOf(3),votes.get("1OV6HR"));
        assertEquals(Integer.valueOf(2),votes.get("1QV6HR"));
    }
}
