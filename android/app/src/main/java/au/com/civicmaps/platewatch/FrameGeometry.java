package au.com.civicmaps.platewatch;

/**
 * Pure rectangle maths for the patrol OCR crop (field test 2026-12-04, item 2), kept free of
 * android.graphics so it runs in plain JUnit. Rectangles are int[]{left, top, right, bottom}.
 *
 * "Upright" coordinates are the frame as the officer sees it (as ML Kit reports boxes); "buffer"
 * coordinates are the camera buffer before rotation (ImageProxy width/height, toBitmap()).
 */
final class FrameGeometry {
    private FrameGeometry() {}

    /** Buffer rect -> upright rect, for a buffer of w x h rotated clockwise by `rotation` degrees. */
    static int[] toUpright(int[] b,int w,int h,int rotation) {
        switch (rotation) {
            case 90: return new int[]{h-b[3],b[0],h-b[1],b[2]};
            case 180: return new int[]{w-b[2],h-b[3],w-b[0],h-b[1]};
            case 270: return new int[]{b[1],w-b[2],b[3],w-b[0]};
            default: return b.clone();
        }
    }

    /** Upright rect -> buffer rect: the inverse of toUpright. */
    static int[] toBuffer(int[] u,int w,int h,int rotation) {
        switch (rotation) {
            case 90: return new int[]{u[1],h-u[2],u[3],h-u[0]};
            case 180: return new int[]{w-u[2],h-u[3],w-u[0],h-u[1]};
            case 270: return new int[]{w-u[3],u[0],w-u[1],u[2]};
            default: return u.clone();
        }
    }

    /**
     * The guide box in upright frame pixels: `guide` holds the guide as fractions (left, top,
     * right, bottom) of the visible area, which is itself in upright frame pixels.
     */
    static int[] guideIn(int[] visible,float[] guide) {
        int vw = visible[2]-visible[0], vh = visible[3]-visible[1];
        return new int[]{
            visible[0]+Math.round(clamp(guide[0])*vw), visible[1]+Math.round(clamp(guide[1])*vh),
            visible[0]+Math.round(clamp(guide[2])*vw), visible[1]+Math.round(clamp(guide[3])*vh)};
    }

    /** `r` clipped to 0..w x 0..h; null when nothing is left. */
    static int[] clip(int[] r,int w,int h) {
        int[] c = {Math.max(0,r[0]),Math.max(0,r[1]),Math.min(w,r[2]),Math.min(h,r[3])};
        return c[2]>c[0] && c[3]>c[1] ? c : null;
    }

    /** Minimum width:height of a plate line, measured along the text (field test: angled plates). */
    static final double MIN_PLATE_ASPECT = 1.2;

    /**
     * Width:height of a text line from its four corner points (clockwise from top-left), measured
     * along the text: a tilted plate's axis-aligned box is taller than the plate, so the box ratio
     * rejects plates read at an angle. 0 when the points are unusable.
     */
    static double orientedAspect(int[] x,int[] y) {
        if (x==null || y==null || x.length<4 || y.length<4) return 0;
        double w = (Math.hypot(x[1]-x[0],y[1]-y[0])+Math.hypot(x[2]-x[3],y[2]-y[3]))/2;
        double h = (Math.hypot(x[3]-x[0],y[3]-y[0])+Math.hypot(x[2]-x[1],y[2]-y[1]))/2;
        return h>0 ? w/h : 0;
    }

    private static float clamp(float f) { return Math.max(0f,Math.min(1f,f)); }
}
