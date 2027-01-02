package au.com.civicmaps.platewatch;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Field test 15/12/2026, phase 02b (docs/plans/FIELD-TEST-2026-12-15.md): the readings of one car,
 * counted frame by frame. The patrol reader captures when two frames agree (exactly or as
 * variants), and the later frame's reading became the plate; the officer corrected 31 of 57 reads
 * that had another reading. Here every frame's reading of the car is counted, before and after the
 * capture: the capture takes the reading most frames agree on, and later frames report their
 * counts ("votes" event) so the review offers the reading most frames saw.
 *
 * Readings of one car are those PlateRules.variant relates to a reading already counted for it,
 * within `windowMs` of its last read. Pure Java (no Android), tested in ReadVotesTest.
 */
final class ReadVotes {
    /** The last car number given out: never used twice while the app runs, whatever is cleared. */
    private static final AtomicInteger IDS = new AtomicInteger();

    static final class Car {
        /** Which count a report belongs to: one car counted again after `clear` has a new number. */
        final int id = IDS.incrementAndGet();
        private final LinkedHashMap<String,Integer> counts = new LinkedHashMap<>();
        private final Map<String,Long> lastAt = new HashMap<>();
        private long last;
        /**
         * Capture workplan M0: when the first frame that read this car was taken (the frame time
         * `add` is given), so it compares with a sighting's own frame time (PR #143 review).
         */
        private long firstFrameAt = -1;
        /**
         * Readings as read whose leading character was dropped (PlateRules.droppedEdge): offered at
         * review beside the plate, never counted as another reading of the car.
         */
        final java.util.Set<String> asRead = new java.util.LinkedHashSet<>();
        /** Silent Q tail check (QTail): measurements per plate length and character position, diagnostics only. */
        private final Map<Integer,java.util.TreeMap<Integer,List<Double>>> tails = new HashMap<>();
        /** The plate captured for this car, once captured. */
        String captured;
        private String reported = "";
        private String reportedLeader = "";
        private long reportedAt;

        /** The reading most frames agree on; ties go to the most recent, then the first read. */
        String leader() {
            String best = null; int bestCount = -1; long bestAt = -1;
            for (Map.Entry<String,Integer> e:counts.entrySet()) {
                int n = e.getValue(); long at = lastAt.get(e.getKey());
                if (n>bestCount || (n==bestCount && at>bestAt)) { best = e.getKey(); bestCount = n; bestAt = at; }
            }
            return best;
        }

        /** Frames that read `reading` for this car. */
        int count(String reading) { Integer n = counts.get(reading); return n==null ? 0 : n; }

        /** Keep one frame's measurement of the character at `position` of `reading`; NaN is not kept. */
        void addTail(String reading,int position,double score) {
            if (Double.isNaN(score)) return;
            tails.computeIfAbsent(reading.length(),k -> new java.util.TreeMap<>()).computeIfAbsent(position,k -> new ArrayList<>()).add(score);
        }

        /** The measurements for readings of `length` characters, by position. */
        Map<Integer,double[]> tails(int length) {
            Map<Integer,double[]> out = new java.util.TreeMap<>();
            java.util.TreeMap<Integer,List<Double>> kept = tails.get(length);
            if (kept!=null) for (Map.Entry<Integer,List<Double>> e:kept.entrySet()) {
                double[] v = new double[e.getValue().size()];
                for (int i=0;i<v.length;i++) v[i] = e.getValue().get(i);
                out.put(e.getKey(),v);
            }
            return out;
        }

        /** When the first frame that read this car was taken, or -1 before any. */
        long firstFrameAt() { return firstFrameAt; }

        /** Frames read for this car. */
        int frames() { int n = 0; for (int c:counts.values()) n += c; return n; }

        /** The counts, in first-read order. */
        Map<String,Integer> votes() { return Collections.unmodifiableMap(new LinkedHashMap<>(counts)); }

        /**
         * The plate to capture when `reading` is the frame that completes the agreement: the leader
         * when more frames read it than `reading`, else `reading` (the current frame, as before).
         */
        String captureReading(String reading) {
            String lead = leader();
            return lead!=null && count(lead)>count(reading) ? lead : reading;
        }
    }

    private final List<Car> cars = new ArrayList<>();
    /** Captured cars forgotten before their last counts were reported. */
    private final List<Car> left = new ArrayList<>();

    /** Count one frame's reading. Returns the car it belongs to. */
    Car add(String reading,long now,long windowMs) { return add(reading,now,windowMs,now); }

    /** As above, with the time the frame was taken (`frameAt`, wall clock) kept for a new car. */
    Car add(String reading,long now,long windowMs,long frameAt) {
        prune(now,windowMs);
        Car car = carOf(reading);
        if (car==null) { car = new Car(); car.firstFrameAt = frameAt; cars.add(car); }
        car.counts.merge(reading,1,Integer::sum);
        car.lastAt.put(reading,now);
        car.last = now;
        return car;
    }

    /** The car `reading` belongs to (an exact or variant reading already counted), or null. */
    Car carOf(String reading) {
        for (Car car:cars) {
            if (car.counts.containsKey(reading)) return car;
        }
        for (Car car:cars) {
            for (String r:car.counts.keySet()) if (PlateRules.variant(r,reading)) return car;
        }
        return null;
    }

    /** Forget cars not read for `windowMs`. */
    void prune(long now,long windowMs) {
        for (Iterator<Car> it = cars.iterator(); it.hasNext();) {
            Car car = it.next();
            if (now-car.last<=windowMs) continue;
            it.remove();
            if (owed(car)) left.add(car);
        }
    }

    /**
     * Field test 2/1/2027: a car that left view between two reports never had its last frames
     * counted. Cars forgotten since the last call that are still owed a report, each once.
     */
    List<Car> departed() {
        List<Car> out = new ArrayList<>(left);
        left.clear();
        return out;
    }

    /** The patrol (or Multi) is ending: every car still owed a report, each once. */
    List<Car> settle() {
        List<Car> out = departed();
        for (Car car:cars) if (owed(car)) { out.add(car); car.reported = car.counts.toString(); }
        return out;
    }

    /** Captured, with counts that changed since they were last reported. */
    private static boolean owed(Car car) { return car.captured!=null && !car.counts.toString().equals(car.reported); }

    void clear() { cars.clear(); left.clear(); }

    int size() { return cars.size(); }

    /**
     * Whether a captured car's counts are worth reporting now: they changed since the last report,
     * and either the leader changed or `minGapMs` has passed (a car in view for seconds reports a
     * few times, not every frame). Marks them reported when it returns true.
     */
    boolean reportDue(Car car,long now,long minGapMs) {
        if (car.captured==null) return false;
        String signature = car.counts.toString();
        if (signature.equals(car.reported)) return false;
        String lead = car.leader();
        boolean first = car.reported.isEmpty();
        if (!first && lead.equals(car.reportedLeader) && now-car.reportedAt<minGapMs) return false;
        car.reported = signature;
        car.reportedLeader = lead;
        car.reportedAt = now;
        return true;
    }
}
