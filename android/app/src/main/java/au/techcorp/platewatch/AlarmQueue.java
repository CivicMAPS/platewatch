package au.techcorp.platewatch;

import java.util.Map;

/**
 * Timing of the pre-expiry segment alarm (field test 2026-12-07 item 4), mirroring
 * src/lib/segmentAlarm.ts: a ring sounds for a minute; if not answered it rings again 5 minutes
 * after it started, until expiry, when it is missed. Several ringing at once are shown one at a
 * time, soonest expiry first. Plain Java with no Android dependencies (AlarmQueueTest).
 */
final class AlarmQueue {
    private AlarmQueue() {}

    static final long RING_MS = 60_000L;
    static final long REPEAT_MS = 5 * 60_000L;
    static final long SNOOZE_MS = 5 * 60_000L;

    /** The next ring after one that started at `firedAt`, or -1 when expiry comes first (then missed). */
    static long nextRing(long firedAt,long expiresAt) {
        long next = firedAt+REPEAT_MS;
        return next<expiresAt ? next : -1;
    }

    /** The ring after a snooze at `now`, or -1 when expiry comes first. */
    static long afterSnooze(long now,long expiresAt) {
        long next = now+SNOOZE_MS;
        return next<expiresAt ? next : -1;
    }

    /** The alarm to show now among those ringing (id to expiry): soonest expiry, then id. Null when none. */
    static String head(Map<String,Long> ringing) {
        String best = null;
        long bestAt = Long.MAX_VALUE;
        for (Map.Entry<String,Long> e:ringing.entrySet()) {
            long at = e.getValue();
            if (at<bestAt || (at==bestAt && best!=null && e.getKey().compareTo(best)<0)) { best = e.getKey(); bestAt = at; }
        }
        return best;
    }
}
