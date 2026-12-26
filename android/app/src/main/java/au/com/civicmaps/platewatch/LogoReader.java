package au.com.civicmaps.platewatch;

/**
 * Names a vehicle's make from its emblem (docs/superpowers/specs/2026-12-24-logo-reader-design.md):
 * one model finds the emblem in the area above the plate, the other names it. No Android classes, so
 * the picture handling, which must match scripts/logo-reader/common.py, is unit tested.
 */
final class LogoReader {
    /** A model: pixels in (rows of red, green, blue, 0 to 255), numbers out. */
    interface Model { float[] run(float[] pixels); }

    static final int FINDER_W = 320, FINDER_H = 576, CELL = 8, NAMER = 128;
    /** The confidence at which a make is given. */
    static final float FILL_AT = 0.8f;
    static final float[] GREY = {124, 116, 104};
    /** Less than this, in pixels, is no picture of an emblem. */
    private static final int MIN_SIDE = 4;

    static final class Read {
        /** The make, or empty when blank. */
        String make = "";
        /** read; unsure; other: a make not taught; none: no emblem there; too_small. */
        String why = "too_small";
        /** The likeliest answer whatever its confidence, for the log. */
        String guess = "";
        float sure, found;
    }

    private final Model finder, namer;
    private final String[] classes;

    /** `classes`: the namer's answers in order, ending in Other and None. */
    LogoReader(Model finder, Model namer, String[] classes) {
        this.finder = finder; this.namer = namer; this.classes = classes;
    }

    /** `argb`: the area above the plate, its lower edge at the plate. */
    Read read(int[] argb, int width, int height) {
        Read out = new Read();
        if (width<MIN_SIDE || height<MIN_SIDE) return out;
        float scale = FINDER_W/(float)width;
        int h = Math.max(1,(int)(height*(double)FINDER_W/width)), top = FINDER_H-h;
        float[] p = finder.run(paste(resize(argb,width,0,0,width,height,FINDER_W,h),FINDER_W,h,FINDER_W,FINDER_H,0,top));
        int best = 0;
        for (int i = 3; i<p.length; i += 3) if (p[i]>p[best]) best = i;
        out.found = p[best];
        int cell = best/3, across = FINDER_W/CELL;
        // The badge with a fifth more around it, in the area's own pixels.
        float cx = (cell%across+0.5f)*CELL/scale, cy = ((cell/across+0.5f)*CELL-top)/scale;
        float bw = p[best+1]/scale*0.6f, bh = p[best+2]/scale*0.6f;
        int l = (int)Math.max(0,cx-bw), t = (int)Math.max(0,cy-bh), r = (int)Math.min(width,cx+bw), b = (int)Math.min(height,cy+bh);
        if (r-l<MIN_SIDE || b-t<MIN_SIDE) return out;
        float[] q = namer.run(square(argb,width,l,t,r-l,b-t));
        int top1 = 0;
        for (int i = 1; i<q.length; i++) if (q[i]>q[top1]) top1 = i;
        out.guess = classes[top1]; out.sure = q[top1];
        if ("None".equals(out.guess)) out.why = "none";
        else if ("Other".equals(out.guess)) out.why = "other";
        else if (out.sure<FILL_AT) out.why = "unsure";
        else { out.why = "read"; out.make = out.guess; }
        return out;
    }

    /** Part of a picture fitted inside the namer's square, grey around it. */
    static float[] square(int[] argb, int stride, int x, int y, int w, int h) {
        double s = NAMER/(double)Math.max(w,h);
        int nw = Math.max(1,(int)Math.rint(w*s)), nh = Math.max(1,(int)Math.rint(h*s));
        return paste(resize(argb,stride,x,y,w,h,nw,nh),nw,nh,NAMER,NAMER,(NAMER-nw)/2,(NAMER-nh)/2);
    }

    private static float[] paste(float[] pic, int w, int h, int outW, int outH, int x, int y) {
        float[] out = new float[outW*outH*3];
        for (int i = 0; i<out.length; i++) out[i] = GREY[i%3];
        for (int row = Math.max(0,-y); row<h && row+y<outH; row++) System.arraycopy(pic,row*w*3,out,((row+y)*outW+x)*3,w*3);
        return out;
    }

    /**
     * Resize as Pillow's BILINEAR does, which the models were taught with: when shrinking, every pixel
     * covered counts (Android's own filter reads four, and speckles a large photo).
     */
    static float[] resize(int[] argb, int stride, int x, int y, int w, int h, int outW, int outH) {
        float[][] across = weights(w,outW), down = weights(h,outH);
        float[] mid = new float[outW*h*3];
        for (int row = 0; row<h; row++) for (int o = 0; o<outW; o++) {
            float[] k = across[o];
            float r = 0, g = 0, b = 0;
            for (int i = 1, at = (y+row)*stride+x+(int)k[0]; i<k.length; i++, at++) {
                int c = argb[at];
                r += k[i]*(c>>16&255); g += k[i]*(c>>8&255); b += k[i]*(c&255);
            }
            int to = (row*outW+o)*3;
            mid[to] = r; mid[to+1] = g; mid[to+2] = b;
        }
        float[] out = new float[outW*outH*3];
        for (int o = 0; o<outH; o++) for (int i = 1, row = (int)down[o][0]; i<down[o].length; i++, row++) {
            float k = down[o][i];
            for (int c = 0, from = row*outW*3, to = o*outW*3; c<outW*3; c++) out[to+c] += k*mid[from+c];
        }
        return out;
    }

    /** For each output pixel: the first input pixel, then the weight of it and of each one after it. */
    private static float[][] weights(int in, int out) {
        double scale = in/(double)out, reach = Math.max(1,scale);
        float[][] all = new float[out][];
        for (int o = 0; o<out; o++) {
            double centre = (o+0.5)*scale, sum = 0;
            int from = Math.max(0,(int)(centre-reach+0.5)), to = Math.min(in,(int)(centre+reach+0.5));
            float[] k = new float[to-from+1];
            double[] raw = new double[to-from];
            for (int i = from; i<to; i++) sum += raw[i-from] = Math.max(0,1-Math.abs((i+0.5-centre)/reach));
            k[0] = from;
            for (int i = 0; i<raw.length; i++) k[i+1] = (float)(raw[i]/sum);
            all[o] = k;
        }
        return all;
    }
}
