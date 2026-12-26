package au.com.civicmaps.platewatch;

import static org.junit.Assert.*;
import org.junit.Test;

public class LogoReaderTest {
    private static final String[] MAKES = {"Mazda","Toyota","Other","None"};
    private static final int GREY = 0xff7c7468;

    /** A finder that sees one badge: centred on this cell, this many input pixels wide and high. */
    private static LogoReader.Model finder(int col, int row, float w, float h) {
        return pixels -> {
            assertEquals(320*576*3,pixels.length);
            float[] out = new float[72*40*3];
            int at = (row*40+col)*3;
            out[at] = 0.9f; out[at+1] = w; out[at+2] = h;
            return out;
        };
    }
    private static LogoReader.Model says(float... p) { return pixels -> p; }
    private static int[] plain(int w, int h, int colour) {
        int[] a = new int[w*h];
        java.util.Arrays.fill(a,colour);
        return a;
    }
    private static LogoReader.Read read(float... p) {
        return new LogoReader(finder(20,60,40,40),says(p),MAKES).read(plain(300,500,GREY),300,500);
    }

    @Test public void givesAMakeOnlyWhenSure() {
        LogoReader.Read r = read(0.05f,0.85f,0.05f,0.05f);
        assertEquals("Toyota",r.make); assertEquals("read",r.why);
        assertEquals(0.85f,r.sure,0); assertEquals(0.9f,r.found,0);
        r = read(0.1f,0.79f,0.06f,0.05f);
        assertEquals("",r.make); assertEquals("unsure",r.why); assertEquals("Toyota",r.guess);
    }

    @Test public void neverGivesOtherOrNoneAsAMake() {
        assertEquals("other",read(0,0,0.99f,0.01f).why);
        assertEquals("none",read(0,0,0.01f,0.99f).why);
        assertEquals("",read(0,0,0.99f,0.01f).make+read(0,0,0.01f,0.99f).make);
    }

    @Test public void namesThePartTheFinderPointedAt() {
        // 640 x 1000 area, half size in the finder: 500 high, so its top is 76 down. A red badge at 300-340, 600-640.
        int[] area = plain(640,1000,0xff000000);
        for (int y = 600; y<640; y++) for (int x = 300; x<340; x++) area[y*640+x] = 0xffff0000;
        int col = 20, row = 48; // centre 164, 388 in the finder: 328, 624 in the area
        float[][] seen = new float[1][];
        new LogoReader(finder(col,row,20,20),p -> { seen[0] = p; return new float[]{1,0,0,0}; },MAKES).read(area,640,1000);
        // Cut from 304, 600 to 352, 648: red up to 340, 640.
        assertEquals(255,seen[0][0],1);
        assertEquals(255,seen[0][(80*128+80)*3],1);
        assertEquals(0,seen[0][(80*128+120)*3],1);
        assertEquals(0,seen[0][(120*128+80)*3],1);
    }

    @Test public void placesTheAreaAtTheBottomWithGreyAbove() {
        float[][] seen = new float[1][];
        new LogoReader(p -> { seen[0] = p; return new float[72*40*3]; },says(1,0,0,0),MAKES).read(plain(320,500,0xff0a141e),320,500);
        assertArrayEquals(new float[]{124,116,104},java.util.Arrays.copyOfRange(seen[0],75*320*3,75*320*3+3),0.01f);
        assertArrayEquals(new float[]{10,20,30},java.util.Arrays.copyOfRange(seen[0],76*320*3,76*320*3+3),0.01f);
    }

    /** A photo cut off at the side gives a tall, narrow area: the part nearest the plate is kept. */
    @Test public void copesWithATallAreaAndABadgeAtTheEdge() {
        LogoReader.Read r = new LogoReader(finder(0,0,40,40),says(1,0,0,0),MAKES).read(plain(100,400,GREY),100,400);
        assertEquals("Mazda",r.make);
        r = new LogoReader(finder(39,71,40,40),says(1,0,0,0),MAKES).read(plain(100,400,GREY),100,400);
        assertEquals("Mazda",r.make);
    }

    @Test public void leavesAnAreaOrBadgeTooSmallToReadBlank() {
        assertEquals("too_small",new LogoReader(finder(20,60,40,40),says(1,0,0,0),MAKES).read(plain(3,3,GREY),3,3).why);
        // The finder puts the badge in the grey above the photo.
        assertEquals("too_small",new LogoReader(finder(20,0,8,8),says(1,0,0,0),MAKES).read(plain(320,100,GREY),320,100).why);
    }

    /** Values from Pillow 13: Image.resize(BILINEAR) of the same picture. */
    @Test public void resizesAsTheTrainingScriptsDo() {
        int[] a = new int[7*5];
        for (int y = 0; y<5; y++) for (int x = 0; x<7; x++) a[y*7+x] = 0xff000000|((x*37+y*11)%256)<<16|((x*x*5+y*40)%256)<<8|((x*90+y*70)%256);
        assertClose(SMALLER,LogoReader.resize(a,7,0,0,7,5,3,2));
        assertClose(LARGER,LogoReader.resize(a,7,1,1,3,2,5,4));
    }
    private static void assertClose(int[] want, float[] got) {
        assertEquals(want.length,got.length);
        for (int i = 0; i<want.length; i++) assertEquals("at "+i,want[i],got[i],1.01f);
    }
    private static final int[] SMALLER = {43,46,127,122,90,129,201,150,108,65,126,126,144,165,138,194,133,147};
    private static final int[] LARGER = {48,45,160,63,51,196,85,60,250,107,75,150,122,85,84,51,55,178,66,61,188,88,70,204,110,85,142,125,95,102,56,75,213,71,81,172,93,90,111,115,105,126,130,115,137,59,85,230,74,91,164,96,100,64,118,115,118,133,125,154};
}
