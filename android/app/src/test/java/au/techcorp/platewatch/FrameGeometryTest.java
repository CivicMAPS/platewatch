package au.techcorp.platewatch;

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
}
