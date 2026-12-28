package au.com.civicmaps.platewatch;

/**
 * OCR rate and camera frame rate as the phone heats up (owner decision 2026-12-06, after the 5 Dec
 * field test: battery +8.7 °C in 5 min off the charger, thermal status 0 → 2, frames/min down 43%).
 *
 * Heat level: the larger of Android's thermal status and a level from the thermal headroom
 * forecast (API 30+), so the phone slows down before it throttles instead of after.
 * Level 0: no cap. 1: about 6 reads/s. 2 or worse: about 3 reads/s. The shutter is never paced.
 *
 * Camera frame rate (17 Dec 2026, diagnostics of the 17 Dec patrol: at level 2 the camera still
 * sent ~25 full frames a second and 608 of 720 were discarded unread): the frames the pacer would
 * discard are not asked of the camera. Level 1 about 15 fps, level 2 or worse about 10 fps,
 * walking with no plate in view for 10 s about 15 fps, a result screen over the patrol about 5 fps.
 *
 * Hot hours (owner decision 17 Dec 2026): 14:00 to 18:00 on the device's own clock, the hottest part
 * of a Victorian summer day (the device time zone carries daylight saving). Inside them the headroom
 * forecast counts as warm from 0.70 instead of 0.80, and the no-plate-in-view slowdown applies.
 * Outside them that slowdown is off, so a dusk or night patrol keeps full-rate, short exposures.
 * Thermal status and the forecast still slow a hot phone at any hour.
 * Plain Java so it runs in JUnit.
 */
final class ThermalPacer {
    static final long GAP_LIGHT_MS = 1000/6, GAP_MODERATE_MS = 1000/3;
    /** Thermal headroom forecast (1.0 = severe throttling) from which the phone counts as warm or hot. */
    static final float HEADROOM_LIGHT = 0.80f, HEADROOM_MODERATE = 0.95f;
    /** Warm threshold during hot hours: slow down sooner on the afternoons most likely to overheat. */
    static final float HEADROOM_LIGHT_HOT_HOURS = 0.70f;
    /** Hot hours, minutes after local midnight: [14:00, 18:00). */
    static final int HOT_HOURS_START = 14*60, HOT_HOURS_END = 18*60;
    /** Walking with no plate-shaped line read for this long: the camera slows until one appears. */
    static final long IDLE_AFTER_MS = 10_000;
    static final int FPS_LIGHT = 15, FPS_MODERATE = 10, FPS_IDLE = 15, FPS_HIDDEN = 5;

    // At severe heat walking OCR averaged 121 ms. Two starts per second
    // budget about a quarter of a second for OCR at that observed mean.
    private static final long SEVERE_GAP_MS = 500, RECOVERY_MS = 10_000;
    private long severeUntil;
    private int thermal;
    private float headroom = Float.NaN;
    private boolean hotHours;
    private long lastRead = Long.MIN_VALUE/2;

    void thermal(int status) { thermal = Math.max(0,status); }

    int thermal() { return thermal; }

    /** PowerManager.getThermalHeadroom forecast; NaN when the phone does not report one. */
    void headroom(float forecast) { headroom = forecast; }

    float headroom() { return headroom; }

    /** Whether the device clock is in hot hours (see {@link #hotHours(int)}). */
    void hotHours(boolean in) { hotHours = in; }

    boolean hotHours() { return hotHours; }

    /** Minutes after local midnight (device clock) inside [14:00, 18:00). */
    static boolean hotHours(int minuteOfDay) { return minuteOfDay>=HOT_HOURS_START && minuteOfDay<HOT_HOURS_END; }

    /** 0 cool, 1 warm, 2 hot or worse. */
    int level() {
        float light = hotHours ? HEADROOM_LIGHT_HOT_HOURS : HEADROOM_LIGHT;
        int fromHeadroom = !(headroom>=light) ? 0 : headroom>=HEADROOM_MODERATE ? 2 : 1;
        return Math.min(2,Math.max(thermal,fromHeadroom));
    }

    /** The phone is hot enough that reads are slowed: the officer sees a heat indicator. */
    boolean hot() { return level()>=1; }

    /**
     * Android thermal status from which logos are not read. Outdoors in summer the phone is at 1 to 3 all
     * shift (field log 29/12/2026: not one logo read in a morning), and a logo is one short read a car.
     */
    static final int LOGOS_PAUSED_FROM = 4;

    static boolean logosPaused(int status) { return status>=LOGOS_PAUSED_FROM; }

    long gapMs() { int l = level(); return l>=2 ? GAP_MODERATE_MS : l==1 ? GAP_LIGHT_MS : 0; }

    /** Whether an automatic read may start at `now` (ms, monotonic); records it when it may. */
    boolean allow(long now) {
        return allow(now,true);
    }

    boolean allow(long now,boolean vehicle) {
        if (!vehicle && thermal>=3) severeUntil = now+RECOVERY_MS;
        long gap = !vehicle && now<severeUntil ? SEVERE_GAP_MS : gapMs();
        if (now-lastRead<gap) return false;
        lastRead = now;
        return true;
    }

    /**
     * Highest camera frame rate wanted, 0 for no cap (the camera's default).
     * @param hidden a result screen is open over the patrol (camera bound, no reads)
     * @param idle no plate in view for a while (see {@link #idle})
     */
    int fpsCap(boolean hidden,boolean idle) {
        if (hidden) return FPS_HIDDEN;
        int l = level();
        if (l>=2) return FPS_MODERATE;
        if (l==1) return FPS_LIGHT;
        return idle ? FPS_IDLE : 0;
    }

    /**
     * Walking in hot hours with no plate-shaped line read for {@link #IDLE_AFTER_MS}. Never in
     * vehicle mode (plates come into view fast), with the torch on, or outside hot hours (in low
     * light a longer exposure blurs).
     */
    static boolean idle(long now,long lastPlateAt,boolean vehicle,boolean torch,boolean hotHours) {
        return hotHours && !vehicle && !torch && now-lastPlateAt>=IDLE_AFTER_MS;
    }

    /**
     * The camera's auto-exposure frame-rate range for a cap: the highest top at or under the cap
     * (then the highest bottom, so exposures stay short and plates sharp); if every range is above
     * the cap, the lowest top. Null for no cap or no ranges. Ranges are {lower, upper} pairs.
     */
    static int[] range(int[][] available,int cap) {
        if (cap<=0 || available==null || available.length==0) return null;
        int[] best = null;
        for (int[] r:available) {
            if (r==null || r.length<2 || r[1]>cap) continue;
            if (best==null || r[1]>best[1] || (r[1]==best[1] && r[0]>best[0])) best = r;
        }
        if (best!=null) return new int[]{best[0],best[1]};
        for (int[] r:available) {
            if (r==null || r.length<2) continue;
            if (best==null || r[1]<best[1] || (r[1]==best[1] && r[0]>best[0])) best = r;
        }
        return best==null ? null : new int[]{best[0],best[1]};
    }
}
