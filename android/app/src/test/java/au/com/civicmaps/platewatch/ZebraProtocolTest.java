package au.com.civicmaps.platewatch;

import java.io.*;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import org.junit.Test;
import static org.junit.Assert.*;

public class ZebraProtocolTest {
    private static final String READY = "\002030,0,0,0600,000,0,0,0,000,0,0,0\003\r\n"
        + "\002000,0,0,0,0,0,0,0,00000000,1,000\003\r\n\0020000,0\003\r\n";
    private static final String PROBE = "\"hybrid_xml_zpl\"\r\n\"384\"\"continuous\"ZQ310 Plus,V1,8,000KB,X\r\n";
    private static final String JOB = "^XA^CI0^PW384^LL100^PQ1^XZ\n";
    private final ByteArrayOutputStream out = new ByteArrayOutputStream();
    private ZebraProtocol session(String reply) {
        // No available() polling and one byte at a time, including split quotes and STX frames.
        return new ZebraProtocol(new ByteArrayInputStream(reply.getBytes(StandardCharsets.US_ASCII)), out, () -> {});
    }

    @Test public void compatibleAndOnlyOneCopy() throws Exception {
        assertTrue(ZebraProtocol.zpl("zpl"));
        assertTrue(ZebraProtocol.zpl("epl_zpl"));
        ZebraProtocol s = session(PROBE + READY + READY);
        ZebraProtocol.Profile p = s.inspect("ZQ630", false);
        assertEquals(384, p.maximum);
        assertTrue(s.print(p,384,"continuous",JOB));
        assertThrows(IllegalStateException.class, () -> s.print(p,384,"continuous",JOB));
        assertEquals(out.toString().indexOf(JOB), out.toString().lastIndexOf(JOB));
        assertTrue(out.toString().contains(JOB));
    }

    @Test public void reportsTheStageItStoppedAt() throws Exception {
        ZebraProtocol s = session(PROBE + READY + READY);
        ZebraProtocol.Profile p = s.inspect("", false);
        assertEquals("ready", s.stage);
        assertTrue(s.print(p,384,"continuous",JOB));
        assertEquals("status", s.stage);
        ZebraProtocol cut = session(PROBE);
        assertThrows(IOException.class, () -> cut.inspect("", false));
        assertEquals("ready", cut.stage);
        ZebraProtocol none = session("");
        assertThrows(IOException.class, () -> none.inspect("", false));
        assertEquals("language", none.stage);
        ZebraProtocol busy = session(PROBE + READY.replace("030,0,0", "030,0,1"));
        ZebraProtocol.Profile q = busy.inspect("", false);
        assertThrows(IllegalArgumentException.class, () -> busy.print(q,384,"continuous",JOB));
        assertEquals("validate", busy.stage);
    }

    @Test public void rejectsUnknownLanguageBeforeAnyZpl() throws Exception {
        for (String lang : new String[]{"line_print","cpcl","","?","not_zpl"}) {
            ZebraProtocol s = session("\"" + lang + "\"");
            ZebraProtocol.Profile p = s.inspect("",false);
            assertThrows(IllegalArgumentException.class, () -> s.print(p,384,"continuous",JOB));
            assertFalse(s.attempted);
        }
        assertFalse(out.toString().contains("~"));
    }

    @Test public void disconnectedOrIncomplete() {
        for (String input : new String[]{"", "\"zpl", "zpl", "\"" + "a".repeat(170), PROBE}) {
            ZebraProtocol s = session(input);
            assertThrows(IOException.class, () -> s.inspect("",false));
            assertFalse(s.attempted);
        }
        ZebraProtocol s = new ZebraProtocol(new InputStream() {
            public int read() throws IOException { throw new SocketTimeoutException(); }
        }, out, () -> {});
        assertThrows(SocketTimeoutException.class, () -> s.inspect("",false));
        assertFalse(s.attempted);
    }

    @Test public void noTransmissionWhenPausedOrIncompatible() throws Exception {
        ZebraProtocol s = session(PROBE + READY.replace("030,0,0", "030,0,1"));
        ZebraProtocol.Profile p = s.inspect("",false);
        assertThrows(IllegalArgumentException.class, () -> s.print(p,384,"continuous",JOB));
        p.ready = true;
        assertThrows(IllegalArgumentException.class, () -> s.print(p,576,"continuous",JOB.replace("384","576")));
        assertThrows(IllegalArgumentException.class, () -> s.print(p,384,"mark",JOB));
        assertFalse(s.attempted);
    }

    @Test public void lostPostStatusAndWriteFailuresAreUncertain() throws Exception {
        ZebraProtocol s = session(PROBE + READY);
        ZebraProtocol.Profile p = s.inspect("",false);
        assertThrows(EOFException.class, () -> s.print(p,384,"continuous",JOB));
        assertTrue(s.attempted);
        ZebraProtocol broken = new ZebraProtocol(InputStream.nullInputStream(), new OutputStream() {
            public void write(int b) throws IOException { throw new IOException(); }
        }, () -> {});
        assertThrows(IOException.class, () -> broken.print(p,384,"continuous",JOB));
        assertTrue(broken.attempted);
    }

    @Test public void modelLimits() {
        assertEquals(576, ZebraProtocol.maximum("ZQ320 Plus"));
        assertEquals(576, ZebraProtocol.maximum("ZQ620"));
        assertEquals(832, ZebraProtocol.maximum("ZQ630 Plus"));
        assertEquals(832, ZebraProtocol.maximum("ZQ521"));
        assertEquals(0, ZebraProtocol.maximum("Other ZQ630"));
    }

    @Test public void fieldPrinterUsesConfiguredWidthWithinPhysicalMaximum() throws Exception {
        String probe = PROBE.replace("384", "380").replace("Plus,V1,", "Plus-200dpi,V101.21.26Z,");
        ZebraProtocol s = session(probe + READY + READY);
        ZebraProtocol.Profile p = s.inspect("", false);
        assertEquals(384, p.maximum);
        assertEquals(380, p.width);
        assertThrows(IllegalArgumentException.class, () -> s.print(p,384,"continuous",JOB));
        assertThrows(IllegalArgumentException.class, () -> s.print(p,380,"continuous",JOB));
        assertThrows(IllegalArgumentException.class, () -> s.print(p,379,"continuous",JOB.replace("384","379")));
        assertFalse(out.toString().contains("^XA"));
        assertTrue(s.print(p,380,"continuous",JOB.replace("384","380")));
    }
}
