package au.com.civicmaps.platewatch;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.TreeSet;

/**
 * Starting the patrol camera after the scan camera hands over. Field diagnostics 24-25 Dec 2026: every
 * patrol began with CameraX error 1 (too many cameras open) milliseconds after the bind, which spent
 * the patrol's one retry. The wait looked at the first back camera only, while the phone's limit
 * counts every open camera.
 *
 * An in-use error before the first frame now waits once for the cameras to close and leaves the retry;
 * any other error, or a camera taken during the patrol, retries at once as before.
 */
final class CameraStart {
    /** CameraState.ERROR_MAX_CAMERAS_IN_USE and ERROR_CAMERA_IN_USE. */
    private static final int MAX_CAMERAS_IN_USE = 1, CAMERA_IN_USE = 2;

    enum Action { IGNORE, WAIT, RETRY }

    private boolean waitUsed, waiting;

    Action onError(int code,boolean hasFrames) {
        boolean inUse = code==MAX_CAMERAS_IN_USE || code==CAMERA_IN_USE;
        if (!inUse || hasFrames) return Action.RETRY;
        if (waiting) return Action.IGNORE;
        if (waitUsed) return Action.RETRY;
        waitUsed = waiting = true;
        return Action.WAIT;
    }

    void waited() { waiting = false; }

    /** Which of the phone's cameras are still open, from the camera service's availability callbacks. */
    static final class Release {
        private final List<String> known;
        /** Not reported free yet: the service reports every camera once on registration. */
        private final TreeSet<String> pending;

        Release(Collection<String> ids) { known = new ArrayList<>(ids); pending = new TreeSet<>(ids); }

        /** True once every camera is free. */
        boolean available(String id) { pending.remove(id); return pending.isEmpty(); }

        void unavailable(String id) { if (known.contains(id)) pending.add(id); }

        List<String> busy() { return new ArrayList<>(pending); }
    }
}
