package au.com.civicmaps.platewatch;

import java.util.Arrays;

/**
 * Silent check for the tail of a Q (owner 26/12/2026), measurement only. In the field logs to 20/12 the
 * text reader read most Q plates as O or 0 in every frame, so frame counts cannot tell them apart. Here
 * the picture of each O, 0, Q or D is measured: its lower-right quarter against the opposite, upper-left
 * one. An O or 0 is even (about 0), a D is no fuller at the lower right (0 or less) and a tail adds to it
 * (above 0). A character that leans stays even, because opposite quarters change together. The quarters
 * meet at the middle of the hole, which a tail hanging below the letter does not move.
 *
 * The result is only logged beside the plate the officer confirms: it never changes a reading, its
 * confidence or what is accepted. Pure Java (no Android), tested in QTailTest.
 */
final class QTail {
    private QTail() {}

    /** Smaller characters than this (pixels high) are not measured. */
    static final int MIN_HEIGHT = 16;
    /** Least difference between character and background (0 to 255). */
    static final int MIN_CONTRAST = 40;

    static boolean lookAlike(char c) { return c=='O' || c=='0' || c=='Q' || c=='D'; }

    /** A crop of the camera buffer (`w` x `h`), turned clockwise by `rotation` degrees to upright. */
    static byte[] upright(byte[] px,int w,int h,int rotation) {
        if (rotation==0) return px;
        boolean side = rotation%180!=0;
        int uw = side ? h : w, uh = side ? w : h;
        byte[] out = new byte[px.length];
        for (int y=0;y<uh;y++) for (int x=0;x<uw;x++) {
            int bx = rotation==90 ? y : rotation==270 ? w-1-y : w-1-x;
            int by = rotation==90 ? h-1-x : rotation==270 ? x : h-1-y;
            out[y*uw+x] = px[by*w+bx];
        }
        return out;
    }

    /**
     * How much more ink the lower-right quarter holds than the upper-left one, as a share of the
     * average quarter, or NaN when the picture cannot be measured. `px` is the upright brightness of the
     * character with a little of its surroundings.
     */
    static double score(byte[] px,int w,int h) {
        if (w<8 || h<MIN_HEIGHT || px.length<w*h) return Double.NaN;
        int[] histogram = new int[256];
        for (int i=0;i<w*h;i++) histogram[px[i]&255]++;
        int cut = split(histogram,w*h);
        double low = mean(histogram,0,cut), high = mean(histogram,cut+1,255);
        if (!(high-low>=MIN_CONTRAST)) return Double.NaN;
        // The background is what most of the picture's edge shows: dark or light plates both work.
        int bright = 0, edge = 0;
        for (int x=0;x<w;x++) for (int y:new int[]{0,h-1}) { edge++; if ((px[y*w+x]&255)>cut) bright++; }
        for (int y=0;y<h;y++) for (int x:new int[]{0,w-1}) { edge++; if ((px[y*w+x]&255)>cut) bright++; }
        boolean darkInk = bright*2>=edge;
        double paper = darkInk ? high : low, ink = darkInk ? low : high;
        int[] shape = largest(px,w,h,cut,darkInk,false), hole = largest(px,w,h,cut,!darkInk,true);
        if (shape==null) return Double.NaN;
        int left = shape[0], top = shape[1], right = shape[2], bottom = shape[3];
        int sw = right-left, sh = bottom-top;
        // One upright character: not a sliver of a neighbour, a screw or two characters run together.
        if (sh<MIN_HEIGHT || sh<h*0.5 || sw<sh*0.25 || sw>sh*1.4) return Double.NaN;
        // The hole must be this character's: inside it and about half its height or more.
        if (hole==null || hole[0]<=left || hole[1]<=top || hole[2]>=right || hole[3]>=bottom || hole[3]-hole[1]<sh*0.4) return Double.NaN;
        double[] quarter = new double[4];
        double midX = (hole[0]+hole[2]-1)/2.0, midY = (hole[1]+hole[3]-1)/2.0;
        for (int y=top;y<bottom;y++) for (int x=left;x<right;x++) {
            double amount = Math.max(0,Math.min(1,(paper-(px[y*w+x]&255))/(paper-ink)));
            // A middle row or column counts half to each side.
            double r = x>midX ? 1 : x<midX ? 0 : 0.5, b = y>midY ? 1 : y<midY ? 0 : 0.5;
            quarter[0] += amount*(1-r)*(1-b); quarter[1] += amount*r*(1-b);
            quarter[2] += amount*(1-r)*b; quarter[3] += amount*r*b;
        }
        double average = (quarter[0]+quarter[1]+quarter[2]+quarter[3])/4;
        if (average<=0) return Double.NaN;
        return (quarter[3]-quarter[0])/average;
    }

    /**
     * Where each character of `plate` was read in `read` (the line's letters and digits), or null when
     * that is not clear. The clean-up may have dropped one run of characters (VIC, the triangle, an edge).
     */
    static int[] positions(String read,String plate) {
        int n = plate.length(), extra = read.length()-n;
        if (n==0 || extra<0) return null;
        int best = -1, bestSame = -1; boolean tie = false;
        for (int cut=0;cut<=(extra==0 ? 0 : n);cut++) {
            int same = 0;
            for (int i=0;i<n;i++) {
                char a = read.charAt(i<cut ? i : i+extra), b = plate.charAt(i);
                if (a==b || (lookAlike(a) && lookAlike(b))) same++;
            }
            if (same>bestSame) { best = cut; bestSame = same; tie = false; } else if (same==bestSame) tie = true;
        }
        // Up to two characters may have been corrected to fit the plate format.
        if (tie || bestSame<n-2) return null;
        int[] at = new int[n];
        for (int i=0;i<n;i++) at[i] = i<best ? i : i+extra;
        return at;
    }

    /** The middle value. */
    static double middle(double[] values) {
        double[] v = values.clone(); Arrays.sort(v);
        int n = v.length;
        return n==0 ? Double.NaN : n%2==1 ? v[n/2] : (v[n/2-1]+v[n/2])/2;
    }

    /** Otsu's threshold: the brightness that best parts the picture in two. */
    private static int split(int[] histogram,int total) {
        double sum = 0; for (int i=0;i<256;i++) sum += (double)i*histogram[i];
        double below = 0, best = -1; int count = 0, cut = 127;
        for (int i=0;i<255;i++) {
            count += histogram[i]; below += (double)i*histogram[i];
            if (count==0 || count==total) continue;
            double d = below/count-(sum-below)/(total-count), between = d*d*count*(total-count);
            if (between>best) { best = between; cut = i; }
        }
        return cut;
    }

    private static double mean(int[] histogram,int from,int to) {
        double sum = 0; int n = 0;
        for (int i=from;i<=to;i++) { sum += (double)i*histogram[i]; n += histogram[i]; }
        return n==0 ? Double.NaN : sum/n;
    }

    /**
     * The bounds {left, top, right, bottom} of the largest connected piece that is dark (or light), or
     * null. `inside` leaves out pieces that touch the picture's edge: the hole, not the surroundings.
     */
    private static int[] largest(byte[] px,int w,int h,int cut,boolean dark,boolean inside) {
        boolean[] open = new boolean[w*h];
        for (int i=0;i<w*h;i++) open[i] = ((px[i]&255)>cut)!=dark;
        int[] stack = new int[w*h], best = null; int bestSize = 0;
        for (int start=0;start<w*h;start++) {
            if (!open[start]) continue;
            int n = 0, size = 0, left = w, top = h, right = 0, bottom = 0;
            stack[n++] = start; open[start] = false;
            while (n>0) {
                int p = stack[--n], x = p%w, y = p/w;
                size++;
                left = Math.min(left,x); right = Math.max(right,x+1); top = Math.min(top,y); bottom = Math.max(bottom,y+1);
                if (x>0 && open[p-1]) { open[p-1] = false; stack[n++] = p-1; }
                if (x<w-1 && open[p+1]) { open[p+1] = false; stack[n++] = p+1; }
                if (y>0 && open[p-w]) { open[p-w] = false; stack[n++] = p-w; }
                if (y<h-1 && open[p+w]) { open[p+w] = false; stack[n++] = p+w; }
            }
            if (inside && (left==0 || top==0 || right==w || bottom==h)) continue;
            if (size>bestSize) { bestSize = size; best = new int[]{left,top,right,bottom}; }
        }
        return best;
    }
}
