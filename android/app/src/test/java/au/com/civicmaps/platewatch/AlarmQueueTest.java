package au.com.civicmaps.platewatch;

import static org.junit.Assert.*;

import java.util.HashMap;
import java.util.Map;
import org.junit.Test;

/** Pre-expiry segment alarm timing (field test 2026-12-07 item 4), as tests/segmentAlarm.test.ts. */
public class AlarmQueueTest {
    private static final long MIN = 60_000L;

    @Test public void repeatsEveryFiveMinutesUntilExpiry() {
        long expiry = 65*MIN;
        // 1P, last scan 10:20 → expiry 11:20, alarm 11:05: rings at 11:05, 11:10, 11:15, then missed.
        long at = 50*MIN;
        assertEquals(55*MIN,AlarmQueue.nextRing(at,expiry));
        assertEquals(60*MIN,AlarmQueue.nextRing(55*MIN,expiry));
        assertEquals(-1,AlarmQueue.nextRing(60*MIN,expiry));
        assertEquals(60_000L,AlarmQueue.RING_MS);
    }

    @Test public void markUpReturnRingsOnceWithoutRepeats() {
        // Workplan 17/12/2026 package 5: one audible delivery; unanswered it stays on screen until its end.
        assertEquals(-1,AlarmQueue.nextRing(50*MIN,80*MIN,false));
        assertEquals(55*MIN,AlarmQueue.nextRing(50*MIN,80*MIN,true));
        // A ringing return's stored `at` is its end: nothing to set again after a reboot.
        assertEquals(-1,AlarmQueue.restoredRing(80*MIN,80*MIN,60*MIN));
    }

    @Test public void snoozeIsFiveMinutesUnlessExpiryComesFirst() {
        assertEquals(57*MIN,AlarmQueue.afterSnooze(52*MIN,65*MIN));
        assertEquals(-1,AlarmQueue.afterSnooze(61*MIN,65*MIN));
    }

    @Test public void severalDueShowSoonestExpiryFirst() {
        Map<String,Long> ringing = new HashMap<>();
        assertNull(AlarmQueue.head(ringing));
        ringing.put("smith",70*MIN);
        ringing.put("marlborough",68*MIN);
        assertEquals("marlborough",AlarmQueue.head(ringing));
        ringing.remove("marlborough");
        assertEquals("smith",AlarmQueue.head(ringing));
        ringing.put("albert",70*MIN);
        assertEquals("albert",AlarmQueue.head(ringing));
    }

    @Test public void aRebootSetsTheNextRingAgainEvenWhileRinging() {
        long fired = 1_000_000, expires = fired+12*60_000;
        // fire() stored the 5-minute repeat as the next ring.
        long next = AlarmQueue.nextRing(fired,expires);
        assertEquals(next,AlarmQueue.restoredRing(next,expires,fired+2*60_000));
        // Rebooted after the repeat was due: it rings a second after the restore.
        assertEquals(fired+6*60_000+1000,AlarmQueue.restoredRing(next,expires,fired+6*60_000));
        // No ring left before expiry (stored at == expiry): only the missed mark.
        assertEquals(-1,AlarmQueue.restoredRing(expires,expires,fired+9*60_000));
        assertEquals(-1,AlarmQueue.restoredRing(next,expires,expires-500));
    }
}
