package au.com.civicmaps.platewatch;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Drawn characters only: how well the check does on real plates is measured from the field logs. */
public class QTailTest {
    private static final int W = 44, H = 60;

    /** An O, D or Q (q: its tail hangs below the letter) drawn in `ink` on `paper`, leaning by `lean` pixels from middle to edge. */
    private static byte[] draw(char c,int paper,int ink,double lean) {
        byte[] px = new byte[W*H];
        for (int y=0;y<H;y++) for (int x=0;x<W;x++) {
            double dy = (y-29.5)/24, dx = (x-21.5+lean*dy)/16;
            double outer = dx*dx+dy*dy, iy = dy*24/19, ix = dx*16/11, inner = ix*ix+iy*iy;
            boolean on = outer<=1 && inner>1;
            if (c=='D' && dx<0) on = Math.abs(dy)<=1 && dx>=-1 && (dx*16<=-11 || Math.abs(dy*24)>=19);
            if (c=='Q') on |= x>=25 && x<=38 && y>=40 && y<=54 && Math.abs((y-40)-(x-25))<=3;
            if (c=='q') on |= x>=22 && x<=34 && y>=50 && y<=59 && Math.abs((y-50)-(x-23))<=3;
            px[y*W+x] = (byte)(on ? ink : paper);
        }
        return px;
    }

    @Test public void theTailOfAQStandsOut() {
        double q = QTail.score(draw('Q',220,40,0),W,H);
        assertTrue("Q "+q,q>0.15);
        assertTrue("tail below",QTail.score(draw('q',220,40,0),W,H)>0.15);
        assertEquals(0,QTail.score(draw('O',220,40,0),W,H),0.03);
        assertTrue(QTail.score(draw('D',220,40,0),W,H)<0.03);
    }

    @Test public void lightOnDarkAndLeaningCharactersMeasureTheSame() {
        assertTrue(QTail.score(draw('Q',30,210,0),W,H)>0.15);
        assertEquals(0,QTail.score(draw('O',30,210,0),W,H),0.03);
        assertEquals(0,QTail.score(draw('O',220,40,4),W,H),0.03);
        assertEquals(0,QTail.score(draw('O',220,40,-4),W,H),0.03);
    }

    @Test public void anUnusablePictureIsNotMeasured() {
        assertTrue(Double.isNaN(QTail.score(draw('Q',120,100,0),W,H)));
        assertTrue(Double.isNaN(QTail.score(new byte[W*H],W,H)));
        assertTrue(Double.isNaN(QTail.score(new byte[10*10],10,10)));
    }

    @Test public void turnsTheCameraBufferUpright() {
        // 1 2 3 / 4 5 6
        byte[] b = {1,2,3,4,5,6};
        assertArrayEquals(new byte[]{4,1,5,2,6,3},QTail.upright(b,3,2,90));
        assertArrayEquals(new byte[]{6,5,4,3,2,1},QTail.upright(b,3,2,180));
        assertArrayEquals(new byte[]{3,6,2,5,1,4},QTail.upright(b,3,2,270));
        assertArrayEquals(b,QTail.upright(b,3,2,0));
    }

    @Test public void findsEachPlateCharacterInTheLineRead() {
        assertArrayEquals(new int[]{0,1,2,3,4,5},QTail.positions("AOC123","AOC123"));
        assertArrayEquals(new int[]{3,4,5,6,7,8},QTail.positions("VICAOC123","AOC123"));
        assertArrayEquals(new int[]{0,1,2,4,5,6},QTail.positions("1OBX2CD","1OB2CD"));
        // Corrected to the plate format: 10B2CD read, 1OB2CD kept.
        assertArrayEquals(new int[]{0,1,2,3,4,5},QTail.positions("10B2CD","1OB2CD"));
        // Which of two equal characters was dropped is not known.
        assertNull(QTail.positions("AAOC123","AOC123"));
        assertNull(QTail.positions("AOC12","AOC123"));
        assertNull(QTail.positions("XYZ789","AOC123"));
    }

    @Test public void aCarKeepsEachCharactersMeasurements() {
        ReadVotes votes = new ReadVotes();
        ReadVotes.Car car = votes.add("AOC120",1000,5000);
        car.addTail("AOC120",1,0.1); car.addTail("AOC120",1,0.5); car.addTail("AOC120",1,0.3);
        car.addTail("AOC120",5,Double.NaN);
        // Another length: its positions do not line up.
        car.addTail("1AOC120",2,0.9);
        assertEquals(1,car.tails(6).size());
        assertArrayEquals(new double[]{0.1,0.5,0.3},car.tails(6).get(1),0);
        assertTrue(car.tails(5).isEmpty());
        assertEquals(0.3,QTail.middle(car.tails(6).get(1)),0);
    }
}
