package au.com.civicmaps.platewatch;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.*;

/** One session per socket. The caller closes the socket on each operation deadline. */
final class ZebraProtocol {
    private final InputStream in;
    private final OutputStream out;
    private final Runnable deadline;
    boolean attempted;
    /** The step in progress (workplan 17/12/2026, P0.2): reported with a failure, never a printer reply. */
    String stage = "language";

    ZebraProtocol(InputStream in, OutputStream out, Runnable deadline) {
        this.in = in;
        this.out = out;
        this.deadline = deadline;
    }

    private void send(String command) throws IOException {
        deadline.run();
        out.write(command.getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private int next() throws IOException {
        int b = in.read();
        if (b < 0) throw new EOFException();
        return b;
    }

    // Consume only a complete reply. Never reuse the stream after a timeout.
    private String frame(int start, int end) throws IOException {
        int b = next();
        for (int i = 0; i < 8 && (b == 13 || b == 10); i++) b = next();
        if (start == 0 && b == 2) { start = 2; end = 3; }
        if (start != 0) {
            if (b != start) throw new IOException("Unexpected response");
            b = next();
        }
        StringBuilder s = new StringBuilder();
        while (b != end && !(end == 10 && b == 13)) {
            if (b < 32 || b > 126 || s.length() >= 160) throw new IOException("Invalid response");
            s.append((char)b);
            b = next();
        }
        return s.toString().trim();
    }

    String get(String key) throws IOException {
        send("! U1 getvar \"" + key + "\"\r\n");
        return frame('"', '"');
    }

    static boolean zpl(String language) {
        return "zpl".equalsIgnoreCase(language) || "hybrid_xml_zpl".equalsIgnoreCase(language)
            || "epl_zpl".equalsIgnoreCase(language);
    }

    static int maximum(String model) {
        // Field ~HI alias. The independent 8 dots/mm check still applies before transmission.
        if ("ZQ310 Plus-200dpi".equalsIgnoreCase(model)) return 384;
        Matcher m = Pattern.compile("^(?:ZEBRA )?ZQ(310|610|320|620|510|511|520|521|630)(?:[ -]?(?:PLUS|\\+))?(?:[ -]203DPI)?$")
            .matcher(model.toUpperCase(Locale.ROOT));
        if (!m.matches()) return 0;
        switch (m.group(1)) {
            case "310": case "610": return 384;
            case "320": case "620": case "510": case "511": return 576;
            default: return 832;
        }
    }

    static class Profile {
        String language, media, model, firmware, battery;
        int width, maximum, dpm;
        boolean ready, manual;
    }

    Profile inspect(String manual, boolean diagnostics) throws IOException {
        Profile p = new Profile();
        stage = "language";
        p.language = get("device.languages");
        if (!zpl(p.language)) return p;
        String width = get("ezpl.print_width");
        p.width = width.matches("[0-9]{1,4}") ? Integer.parseInt(width) : 0;
        p.media = get("ezpl.media_type");
        stage = "identify";
        send("~HI\r\n");
        String[] id = frame(0, 10).split(",", -1);
        if (id.length < 4) throw new IOException("Incomplete identification");
        p.model = id[0].trim();
        p.firmware = id[1].trim();
        p.dpm = id[2].trim().matches("0?8") ? 8 : 0;
        p.maximum = maximum(p.model);
        if (p.maximum == 0 && maximum(manual) > 0) {
            p.manual = true;
            p.maximum = maximum(manual);
        }
        stage = "ready";
        p.ready = status();
        if (diagnostics) {
            // Optional query last. A missing reply must never shift subsequent responses.
            try { p.battery = get("power.remaining_capacity"); } catch (IOException ignored) {}
        }
        return p;
    }

    private boolean status() throws IOException {
        send("~HS\r\n");
        String[] a = frame(2, 3).split(",", -1);
        String[] b = frame(2, 3).split(",", -1);
        String c = frame(2, 3);
        if (a.length != 12 || b.length != 11 || !c.matches("[0-9]+,[01]")) return false;
        for (int i : new int[]{1,2,4,5,6,7,9,10,11}) if (!a[i].matches("0+")) return false;
        for (int i : new int[]{2,3,7,8}) if (!b[i].matches("0+")) return false;
        return true;
    }

    boolean print(Profile p, int width, String media, String data) throws IOException {
        stage = "validate";
        if (attempted) throw new IllegalStateException("Check the previous job before retrying.");
        if (!zpl(p.language)) throw new IllegalArgumentException("ZPL unverified. Ask an authorised administrator to select ZPL in Zebra Printer Setup Utility and reconnect.");
        if (!p.ready) throw new IllegalArgumentException("Printer busy or not ready. Check paper, cover, temperature and pause.");
        if (p.dpm != 8 || (width != 380 && width < 384) || width > (p.maximum == 0 ? 384 : p.maximum)
                || width > p.width || !p.media.equals(media) || !data.startsWith("^XA^CI0^PW" + width + "^LL")
                || data.length() > 65536 || !data.endsWith("^PQ1^XZ\n") || data.indexOf("^XZ") != data.length()-4)
            throw new IllegalArgumentException("Check printer resolution, width, media and calibration in Settings.");
        attempted = true;
        stage = "write";
        send(data);
        stage = "status";
        return status(); // Readiness snapshot only, never a receipt.
    }
}
