package au.com.civicmaps.platewatch;

import static org.junit.Assert.*;
import java.util.Arrays;
import org.junit.Test;

/** Field diagnostics 24-25 Dec 2026: every patrol began with "error 1" (too many cameras open). */
public class CameraStartTest {
    @Test public void waitsForEveryCameraNotOnlyTheFirstOne() {
        CameraStart.Release r = new CameraStart.Release(Arrays.asList("0","1","2"));
        assertFalse(r.available("0"));
        r.unavailable("2");
        assertFalse(r.available("1"));
        assertEquals(Arrays.asList("2"),r.busy());
        assertTrue(r.available("2"));
        assertTrue(r.busy().isEmpty());
    }

    @Test public void aCameraTakenAgainWhileWaitingCountsAsBusy() {
        CameraStart.Release r = new CameraStart.Release(Arrays.asList("0","1"));
        assertFalse(r.available("0"));
        r.unavailable("0");
        assertFalse(r.available("1"));
        assertTrue(r.available("0"));
    }

    @Test public void camerasNotListedDoNotHoldUpThePatrol() {
        CameraStart.Release r = new CameraStart.Release(Arrays.asList("0"));
        r.unavailable("virtual-7");
        assertTrue(r.available("0"));
    }

    @Test public void theFirstInUseErrorWaitsAndLeavesTheOneRetry() {
        CameraStart s = new CameraStart();
        assertEquals(CameraStart.Action.WAIT,s.onError(1,false));
        assertEquals(CameraStart.Action.IGNORE,s.onError(1,false));
        assertEquals(CameraStart.Action.IGNORE,s.onError(2,false));
        s.waited();
        assertEquals(CameraStart.Action.RETRY,s.onError(1,false));
    }

    @Test public void aRealFaultOrACameraTakenDuringPatrolRetriesAtOnce() {
        assertEquals(CameraStart.Action.RETRY,new CameraStart().onError(6,false));
        assertEquals(CameraStart.Action.RETRY,new CameraStart().onError(2,true));
        CameraStart s = new CameraStart();
        s.onError(1,false);
        assertEquals(CameraStart.Action.RETRY,s.onError(6,false));
    }
}
