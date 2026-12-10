package au.com.civicmaps.platewatch;

import static org.junit.Assert.*;

import org.junit.Test;

/** Field test item 2: the OCR crop is the on-screen guide box, in native frame coordinates. */
public class FrameGeometryTest {

    @Test public void bufferAndUprightRoundTripAtEveryRotation() {
        int w = 2560, h = 1440;
        int[] buffer = {100,200,900,700};
        for (int rotation:new int[]{0,90,180,270}) {
            int[] upright = FrameGeometry.toUpright(buffer,w,h,rotation);
            assertArrayEquals("rotation "+rotation,buffer,FrameGeometry.toBuffer(upright,w,h,rotation));
        }
    }

    @Test public void portraitPhoneMapsTheGuideIntoTheLandscapeBuffer() {
        // 2560x1440 buffer, sensor rotated 90 degrees: upright 1440x2560.
        int w = 2560, h = 1440;
        int[] visible = FrameGeometry.toUpright(new int[]{0,0,w,h},w,h,90);
        assertArrayEquals(new int[]{0,0,1440,2560},visible);
        // Guide: 82% of the width, 3:1, centred (as fitGuide sets guideNorm).
        float[] guide = {0.09f,0.4539f,0.91f,0.5461f};
        int[] g = FrameGeometry.guideIn(visible,guide);
        assertArrayEquals(new int[]{130,1162,1310,1398},g);
        int[] b = FrameGeometry.toBuffer(g,w,h,90);
        // The guide spans the buffer's short side (sensor height) and a band of its long side.
        assertArrayEquals(new int[]{1162,130,1398,1310},b);
        assertEquals(g[2]-g[0],b[3]-b[1]);
        assertEquals(g[3]-g[1],b[2]-b[0]);
    }

    @Test public void guideFollowsTheVisibleCropOfAWiderFrame() {
        // ViewPort crop: only the middle 1262 px of a 2736 px wide upright frame are on screen.
        int[] visible = {737,0,1999,2736};
        int[] g = FrameGeometry.guideIn(visible,new float[]{0.09f,0.4f,0.91f,0.6f});
        assertArrayEquals(new int[]{851,1094,1885,1642},g);
    }

    @Test public void clipsToTheFrame() {
        assertArrayEquals(new int[]{0,0,10,5},FrameGeometry.clip(new int[]{-3,-1,12,5},10,5));
        assertNull(FrameGeometry.clip(new int[]{20,0,30,5},10,5));
    }

    @Test public void aPlateTiltedThirtyDegreesStillMeasuresAsAPlate() {
        // A 300x60 plate line (5:1) rotated 30 degrees about its top-left corner.
        double c = Math.cos(Math.PI/6), s = Math.sin(Math.PI/6);
        int[] x = {0,(int)Math.round(300*c),(int)Math.round(300*c-60*s),(int)Math.round(-60*s)};
        int[] y = {0,(int)Math.round(300*s),(int)Math.round(300*s+60*c),(int)Math.round(60*c)};
        assertEquals(5.0,FrameGeometry.orientedAspect(x,y),0.05);
        // Its axis-aligned box: 290 wide, 202 high (1.43:1, borderline before).
        int bw = Math.max(Math.max(x[0],x[1]),Math.max(x[2],x[3]))-Math.min(Math.min(x[0],x[1]),Math.min(x[2],x[3]));
        int bh = Math.max(Math.max(y[0],y[1]),Math.max(y[2],y[3]))-Math.min(Math.min(y[0],y[1]),Math.min(y[2],y[3]));
        assertTrue(bw<1.5*bh);
    }

    @Test public void aPlateForeshortenedByASharpViewingAngleStillCounts() {
        // 6-character plate line, 5:1 face on, seen at about 74 degrees: width x 0.27.
        assertTrue(FrameGeometry.orientedAspect(new int[]{0,82,82,0},new int[]{0,0,60,60})>=FrameGeometry.MIN_PLATE_ASPECT);
        // A square sign glyph block does not.
        assertFalse(FrameGeometry.orientedAspect(new int[]{0,60,60,0},new int[]{0,0,60,60})>=FrameGeometry.MIN_PLATE_ASPECT);
        assertEquals(0,FrameGeometry.orientedAspect(null,null),0);
    }
}
