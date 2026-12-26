package au.com.civicmaps.platewatch;

import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * Plates on a hot list, during patrol. A reading one character from a plate just captured is taken
 * as a misread of it and gets no capture of its own (PlateRules.variant). A listed plate must not be
 * lost that way: read exactly in two frames close together, it is captured whatever was captured
 * before it (review of 99c904f, PW01). Pure Java, tested in HotPlatesTest.
 */
final class HotPlates {
    private Set<String> listed = new HashSet<>();
    /** When each listed plate was last read, and last read after its own capture. */
    private final Map<String,Long> seen = new HashMap<>(), done = new HashMap<>();

    void set(Collection<String> plates) {
        Set<String> next = new HashSet<>();
        for (String p:plates) { String key = PlateRules.normalise(p); if (!key.isEmpty()) next.add(key); }
        listed = next;
    }

    /**
     * The reading to use when a leading character was dropped (PlateRules.droppedEdge): the reading as
     * read when that one is listed and the shortened one is not, so a listed WA 1ABC123 is not lost.
     */
    String keepListed(String plate,String asRead) {
        return !listed.contains(plate) && listed.contains(asRead) ? asRead : plate;
    }

    /** A new patrol, or a finished one: the readings are forgotten, the list is kept. */
    void reset() { seen.clear(); done.clear(); }

    /** This frame's reading: true when it must be captured now. The window rolls while it stays in view. */
    boolean capture(String plate,long now,long gapMs,long windowMs) {
        if (!listed.contains(plate)) return false;
        if (capturedRecently(plate,now,windowMs)) { done.put(plate,now); return false; }
        Long before = seen.put(plate,now);
        if (before==null || now-before>gapMs) return false;
        done.put(plate,now);
        return true;
    }

    /** `plate` was captured (by the ordinary rules too). */
    void captured(String plate,long now) { if (listed.contains(plate)) done.put(plate,now); }

    boolean capturedRecently(String plate,long now,long windowMs) {
        Long at = done.get(plate);
        return at!=null && now-at<=windowMs;
    }
}
