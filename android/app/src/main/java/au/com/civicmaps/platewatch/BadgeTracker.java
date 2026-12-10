package au.com.civicmaps.platewatch;

import java.util.Set;

/**
 * Ties badge text (NISSAN, HILUX, FORD: the vehicle's make) to one vehicle during patrol.
 * A badge belongs to a vehicle only when read in the same frame as exactly one plate reading;
 * with no plate or several plates on screen it is not used. It goes with that plate's capture,
 * or with a capture of that plate made just before (reported as a late badge), and is used once.
 * Plain Java with no Android dependencies, so it runs as a local unit test (BadgeTrackerTest).
 */
final class BadgeTracker {
    private String badge = "", badgePlate = "", capture = "";
    private long badgeAt, captureAt;
    private boolean captureHasBadge;

    void reset() { badge = ""; badgePlate = ""; capture = ""; captureHasBadge = false; }

    /**
     * A badge read at `now` with these plate readings on screen. Returns the earlier capture the
     * badge belongs to (send it as a late "badge" event), or null when it is kept for a capture
     * still to come, or not used.
     */
    String seen(String text,Set<String> plates,long now,long window) {
        if (plates.size()!=1) { badge = ""; badgePlate = ""; return null; }
        String plate = plates.iterator().next();
        if (!capture.isEmpty() && !captureHasBadge && now-captureAt<=window && PlateRules.variant(capture,plate)) {
            captureHasBadge = true;
            badge = ""; badgePlate = "";
            return capture;
        }
        badge = text; badgePlate = plate; badgeAt = now;
        return null;
    }

    /** The badge for a capture of `plate` at `now` (read with this vehicle's plate within the window), or "". */
    String forCapture(String plate,long now,long window) {
        if (badge.isEmpty() || plate.isEmpty() || now-badgeAt>window || !PlateRules.variant(badgePlate,plate)) return "";
        String b = badge;
        badge = ""; badgePlate = "";
        return b;
    }

    /** A capture of `plate` was sent at `now`, with or without a badge. */
    void captured(String plate,boolean hasBadge,long now) {
        capture = plate; captureAt = now; captureHasBadge = hasBadge;
    }
}
