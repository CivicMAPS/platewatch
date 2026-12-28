package au.com.civicmaps.platewatch;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.text.Normalizer;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Plate reading clean-up for the native patrol reader. Mirrors canonicalPlate, isAutoCapturePlate
 * and isPlateVariant in src/lib/plate.ts; both run the shared vectors in
 * tests/fixtures/plate-readings.tsv (PlateRulesTest here, plateRules.test.ts there).
 * Plain Java with no Android dependencies, so it runs as a local unit test.
 */
final class PlateRules {
    private PlateRules() {}

    /** General-issue formats (D digit, L letter): Victoria first, then NSW, QLD, WA, SA. */
    static final String[] FORMATS = {"DLLDLL","LLLDDD","LLDDLL","LLLDDL","DDDLLL","DLLLDDD","LDDDLLL"};
    private static final Map<Character,Character> LETTER_AS_DIGIT = new HashMap<>();
    private static final Map<Character,Character> LOOSE = new HashMap<>();
    private static final Set<Character> EMBLEM = Set.of('X','V','Y');
    private static final Set<Character> EDGE = Set.of('E','I','L','J','1');
    private static final int MAX_FIXES = 2;
    /** Vehicle badge and dealer words: see BADGE_WORDS in src/lib/plate.ts (keep the lists equal). */
    static final String[] BADGE_WORDS = {
        "NISSAN","TOYOTA","HOLDEN","MAZDA","HONDA","SUBARU","SUZUKI","HYUNDAI","ISUZU","MITSUBISHI",
        "LEXUS","VOLVO","SKODA","TESLA","HAVAL","PEUGEOT","RENAULT","CITROEN","PORSCHE","JAGUAR",
        "CHERY","DODGE","INFINITI","GENESIS","CUPRA","POLESTAR","VOLKSWAGEN","MERCEDES","CHEVROLET","CHRYSLER",
        "COROLLA","CAMRY","HILUX","PRADO","YARIS","KLUGER","LANDCRUISER","RANGER","EVEREST",
        "NAVARA","XTRAIL","PATROL","QASHQAI","OUTLANDER","TRITON","PAJERO","FORESTER","OUTBACK",
        "IMPREZA","COMMODORE","COLORADO","TUCSON","SPORTAGE","CERATO","SORENTO",
        "TIGUAN","AMAROK","CIVIC","ACCORD","HYBRID","TURBO","DIESEL","SPORT","MOTORS","AUTOS",
    };
    static {
        String[][] asDigit = {{"O","0"},{"Q","0"},{"D","0"},{"I","1"},{"L","1"},{"Z","2"},{"S","5"},{"G","6"},{"B","8"},{"T","7"}};
        for (String[] p:asDigit) LETTER_AS_DIGIT.put(p[0].charAt(0),p[1].charAt(0));
        // looseKey in plate.ts
        // Look-alike classes (WF-S28 OQ28-1): adds R·P (owner) and A·4, F·E, N·M (proposed).
        String[][] loose = {{"O","0"},{"Q","0"},{"I","1"},{"D","0"},{"B","8"},{"S","5"},{"Z","2"},{"G","6"},{"L","1"},{"T","7"},{"U","V"},{"P","R"},{"4","A"},{"E","F"},{"M","N"}};
        for (String[] p:loose) LOOSE.put(p[0].charAt(0),p[1].charAt(0));
    }

    static String normalise(String input) {
        return input==null ? "" : fold(input).toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]","");
    }

    /**
     * See foldAccents in src/lib/plate.ts (field test 2026-12-07 item 3.1): İ to I, then NFKD with
     * the combining marks stripped (UVR7Ö5 -> UVR7O5), before anything else drops characters.
     */
    static String fold(String input) {
        return input==null ? "" : Normalizer.normalize(input.replace("\u0130","I"),Normalizer.Form.NFKD).replaceAll("\\p{M}","");
    }

    private static boolean isDigit(char c) { return c>='0' && c<='9'; }

    private static String fit(String p,int maxFixes) {
        String best = null;
        int bestFixes = Integer.MAX_VALUE;
        for (String format:FORMATS) {
            if (format.length()!=p.length()) continue;
            StringBuilder out = new StringBuilder();
            int fixes = 0;
            for (int i=0;i<p.length() && out.length()==i;i++) {
                char c = p.charAt(i);
                if (format.charAt(i)=='L') { if (!isDigit(c)) out.append(c); }
                else if (isDigit(c)) out.append(c);
                else if (LETTER_AS_DIGIT.containsKey(c)) { out.append(LETTER_AS_DIGIT.get(c)); fixes++; }
            }
            // Ties go to the earlier (local) format.
            if (out.length()==p.length() && fixes<=maxFixes && fixes<bestFixes) { best = out.toString(); bestFixes = fixes; }
        }
        return best;
    }

    /** State codes printed on plates: see PLATE_STATE_CODES in src/lib/plate.ts. */
    static final Set<String> STATE_CODES = Set.of("NSW","VIC","QLD","SA","WA","TAS","ACT","NT");
    private static final String[][] STATE_NAMES = {
        {"NEWSOUTHWALES","NSW"},{"VICTORIA","VIC"},{"QUEENSLAND","QLD"},{"SOUTHAUSTRALIA","SA"},
        {"WESTERNAUSTRALIA","WA"},{"TASMANIA","TAS"},{"AUSTRALIANCAPITALTERRITORY","ACT"},{"NORTHERNTERRITORY","NT"},
    };

    private static List<String> pieces(String line) {
        List<String> all = new ArrayList<>();
        for (String t:fold(line).toUpperCase(Locale.ROOT).split("[\\s\\-\u2013\u2014]+")) {
            String x = t.replaceAll("[^A-Z0-9]","");
            if (!x.isEmpty()) all.add(x);
        }
        return all;
    }

    /** See registrationSpan in src/lib/plate.ts: the pieces {from,to} that are one whole registration, or null. */
    private static int[] registrationSpan(List<String> all) {
        int n = all.size();
        if (n==0) return null;
        int first = STATE_CODES.contains(all.get(0)) ? 1 : 0, last = STATE_CODES.contains(all.get(n-1)) ? n-1 : n;
        for (int[] s:new int[][]{{0,n},{first,n},{0,last},{first,last}})
            if (s[0]<s[1] && fit(String.join("",all.subList(s[0],s[1])),0)!=null) return s;
        return null;
    }

    /** See plateState in src/lib/plate.ts: the state named in a line of plate text, or "". */
    static String state(String line) {
        if (line==null) return "";
        List<String> all = pieces(line);
        int[] whole = registrationSpan(all);
        if (whole!=null) return whole[0]>0 ? all.get(0) : whole[1]<all.size() ? all.get(whole[1]) : "";
        for (String t:line.toUpperCase(Locale.ROOT).split("[^A-Z0-9]+")) if (STATE_CODES.contains(t)) return t;
        String joined = normalise(line);
        for (String[] n:STATE_NAMES) if (joined.contains(n[0])) return n[1];
        return "";
    }

    private static boolean hasStateName(String line) {
        String joined = normalise(line);
        for (String[] n:STATE_NAMES) if (joined.contains(n[0])) return true;
        return false;
    }

    /**
     * See plateTokens in src/lib/plate.ts: the plate characters of a line ("VIC 1AB 2CD" and
     * "VIC-1AB2CD" -> "1AB2CD"; "ACT 123" -> "ACT123"; "TAS A12BC" -> "A12BC"; "NEW SOUTH WALES" -> "").
     */
    static String plateCharacters(String line) {
        if (line==null) return "";
        line = fold(line);
        if (hasStateName(line)) return "";
        List<String> pieces = pieces(line);
        int[] whole = registrationSpan(pieces);
        if (whole!=null) return String.join("",pieces.subList(whole[0],whole[1]));
        StringBuilder all = new StringBuilder(), kept = new StringBuilder();
        boolean dropped = false;
        for (String x:pieces) {
            all.append(x);
            if (STATE_CODES.contains(x)) dropped = true; else kept.append(x);
        }
        // Only digits left: the code is part of the registration (ACT 123); TAS A12BC -> A12BC.
        return dropped && kept.length()>0 && kept.toString().matches("\\d+") ? all.toString() : kept.toString();
    }

    /** Short makes read only as a whole word: see SHORT_MAKES in src/lib/vehicleRead.ts. */
    static final Set<String> SHORT_MAKES = Set.of("FORD","KIA","AUDI","JEEP","MAZDA","BMW","BYD","LDV","GWM","MG","MINI","RAM","ROVER","LANDROVER","RANGEROVER","GEELY","KGM","OMODA","JAECOO","ZEEKR","FIAT","JAC","LEAPMOTOR","ALFA","ROMEO","DEEPAL","GMC","LAMBORGHINI","MASERATI","FERRARI","ASTON","FOTON","BENTLEY","LOTUS","MCLAREN","ROLLS","DENZA","DAEWOO","DAIHATSU","HINO","PROTON","SAAB","SSANGYONG");

    /** Badge words that name no make (null in MAKE_OF_BADGE): never a plate, but no use as a make either. */
    static final Set<String> NO_MAKE = Set.of("HYBRID","TURBO","DIESEL","SPORT","MOTORS","AUTOS");

    /** Tesla's boot badge, as a whole reading (look-alikes too): see TESLA_MODEL in src/lib/plate.ts. */
    private static final Set<String> TESLA_MODEL = Set.of(looseKey("MODEL"),looseKey("MODEL3"),looseKey("MODELY"),looseKey("MODELS"),looseKey("MODELX"));
    /** See TESLA_BADGE in src/lib/vehicleRead.ts. */
    private static final Pattern TESLA_BADGE = Pattern.compile("\\bM[O0]DEL ?[3YX]\\b|\\bM[O0]DEL S\\b");

    /** A line naming the vehicle's make or model: a badge word, or a short make as a whole word (FORD). */
    static boolean makeBadge(String line) {
        // A plate that spells a make (KIA 123) is no badge.
        if (line==null || registrationSpan(pieces(line))!=null) return false;
        for (String t:line.toUpperCase(Locale.ROOT).split("[^A-Z0-9]+")) if (SHORT_MAKES.contains(t)) return true;
        if (TESLA_BADGE.matcher(line.toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]+"," ")).find()) return true;
        // TURBO or SPORT alone would take the capture's one badge and keep out the NISSAN read next.
        String p = normalise(line), loose = looseKey(p);
        for (String w:BADGE_WORDS) if (!NO_MAKE.contains(w) && (p.contains(w) || loose.contains(looseKey(w)))) return true;
        return false;
    }

    /** See isSignText in src/lib/plate.ts: ZOOM-ZOOM, or VICTORIA read as a plate (1CTORA, never 1CT0RA). */
    static boolean signText(String input) {
        String p = normalise(input), loose = looseKey(p);
        if (loose.contains(looseKey("ZOOMZOOM")) || loose.contains(looseKey("VICTORIA"))) return true;
        return loose.matches("1C70R1?A") && p.replaceAll("[^0-9]","").length()<=1;
    }

    /** See isBadgeWord in src/lib/plate.ts. */
    static boolean badgeWord(String input) {
        String p = normalise(input), loose = looseKey(p);
        if (signText(p) || TESLA_MODEL.contains(loose)) return true;
        // Also with OCR look-alikes (T0Y0TA): a misread badge must not become a plate either.
        for (String w:BADGE_WORDS) if (p.contains(w) || loose.contains(looseKey(w))) return true;
        return false;
    }

    /** See canonicalPlate in src/lib/plate.ts. */
    static String canonical(String input) {
        String p = normalise(input);
        if (p.length()<5 || p.length()>8 || badgeWord(p)) return p;
        // Owner decision 2026-12-06: an all-letter reading is a custom plate as read, never turned into digits.
        if (!p.matches(".*\\d.*")) return p;
        String direct = fit(p,MAX_FIXES);
        if (direct!=null) return direct;
        if (p.length()==7 && EMBLEM.contains(p.charAt(3))) {
            String f = fit(p.substring(0,3)+p.substring(4),0);
            if (f!=null) return f;
        }
        Set<String> trimmed = new HashSet<>();
        if (EDGE.contains(p.charAt(0))) { String f = fit(p.substring(1),0); if (f!=null) trimmed.add(f); }
        if (EDGE.contains(p.charAt(p.length()-1))) { String f = fit(p.substring(0,p.length()-1),0); if (f!=null) trimmed.add(f); }
        return trimmed.size()==1 ? trimmed.iterator().next() : p;
    }

    /* ───────────── State format fix (field test 2026-12-08 item 2) ───────────── */

    /** See STATE_FORMATS in src/lib/plate.ts: VIC 1AB2CD and ABC123, SA S123ABC. */
    static final Map<String,String[]> STATE_FORMATS = Map.of("VIC",new String[] {"DLLDLL","LLLDDD"},"SA",new String[] {"LDDDLLL"});
    /** See DIGIT_AS_LETTER and STATE_LETTER_AS_DIGIT in src/lib/plate.ts (D is a plate letter here). */
    private static final Map<Character,Character> DIGIT_AS_LETTER = Map.of('0','O','1','I','2','Z');
    private static final Map<Character,Character> STATE_LETTER_AS_DIGIT = Map.of('O','0','Q','0','I','1','L','1','Z','2','S','5','G','6','B','8','T','7');
    static final int MAX_STATE_SWAPS = 2;

    /** Swaps needed for `p` to fit `format`, or -1 when it cannot within MAX_STATE_SWAPS; `out` gets the fit. */
    private static int fitState(String p,String format,StringBuilder out) {
        if (p.length()!=format.length()) return -1;
        int fixes = 0;
        for (int i=0;i<p.length();i++) {
            char c = p.charAt(i);
            boolean digit = isDigit(c);
            if (format.charAt(i)=='L') {
                if (!digit) out.append(c);
                else if (DIGIT_AS_LETTER.containsKey(c)) { out.append(DIGIT_AS_LETTER.get(c)); fixes++; }
                else return -1;
            } else if (digit) out.append(c);
            else if (STATE_LETTER_AS_DIGIT.containsKey(c)) { out.append(STATE_LETTER_AS_DIGIT.get(c)); fixes++; }
            else return -1;
        }
        return fixes<=MAX_STATE_SWAPS ? fixes : -1;
    }

    /**
     * See stateFormatFix in src/lib/plate.ts: the reading (as read, before canonical) in the format of
     * the state, when exactly one state format fits within up to 2 look-alike swaps (IPJ50D -> 1PJ5OD,
     * 2EN393 -> ZEN393, 10Y3HW -> 1OY3HW). Null when it already fits, when none or several fit, or for an
     * all-letter custom plate. (The web's lower-case glyph rule needs the case, which patrol lines lose.)
     */
    static String stateFix(String reading,String state) {
        String[] formats = state==null ? null : STATE_FORMATS.get(state.toUpperCase(Locale.ROOT));
        if (formats==null) return null;
        String p = normalise(reading);
        if (!p.matches(".*\\d.*") || !p.matches(".*[A-Z].*") || badgeWord(p)) return null;
        // Field test 15/12/2026: a VIC reading that fits as read can still be outside the issued series.
        for (String f:formats) if (fitState(p,f,new StringBuilder())==0) return issuedSeries(p,state);
        String edge = droppedEdge(p,state);
        if (edge!=null) return edge;
        Set<String> outs = new HashSet<>();
        for (String f:formats) { StringBuilder out = new StringBuilder(); if (fitState(p,f,out)>=0) outs.add(out.toString()); }
        if (outs.size()!=1) return null;
        String out = outs.iterator().next();
        String series = issuedSeries(out,state);
        return series!=null ? series : out;
    }

    /**
     * See droppedEdge in src/lib/plate.ts (owner decision 21/12/2026): a leading L, I, 1, E or T is
     * dropped when the remaining 6 characters are a VIC format as they stand. Null otherwise.
     */
    static String droppedEdge(String reading,String state) {
        if (!"VIC".equalsIgnoreCase(state)) return null;
        String p = normalise(reading);
        if (p.length()!=7 || "LI1ET".indexOf(p.charAt(0))<0 || badgeWord(p)) return null;
        String rest = p.substring(1);
        for (String f:STATE_FORMATS.get("VIC")) if (fitState(rest,f,new StringBuilder())==0) {
            String series = issuedSeries(rest,state);
            return series!=null ? series : rest;
        }
        return null;
    }

    /**
     * See issuedSeries in src/lib/plate.ts (phase 02a): a VIC 7AB2CD reading is the leading 1 misread
     * (VIC general issue runs 1AA1AA to 2AGxx in December 2026). Null when nothing changes.
     */
    static String issuedSeries(String plate,String state) {
        return state!=null && "VIC".equalsIgnoreCase(state) && plate.matches("7[A-Z]{2}\\d[A-Z]{2}") ? "1"+plate.substring(1) : null;
    }

    /**
     * The state whose format fix applies: the one printed on the plate when read, else the patrol
     * area's (as resolveState does for the record; PR #23 review: an interstate plate keeps its
     * own format).
     */
    static String registrationState(String detected,String area) {
        return detected!=null && !detected.isEmpty() ? detected : (area!=null ? area : "");
    }

    /** See stateReading in src/lib/plate.ts: the state fix when it applies, else canonical. */
    static String reading(String state,String input) {
        String fixed = stateFix(input,state);
        return fixed!=null ? fixed : canonical(input);
    }

    /** 6–8 characters with at least one letter and one digit: see isAutoCapturePlate in src/lib/plate.ts. */
    static boolean autoCapture(String plate) {
        // A badge misread with digits (T0Y0TA) is still a badge.
        return plate!=null && plate.matches("(?=.*\\d)(?=.*[A-Z])[A-Z0-9]{6,8}") && !badgeWord(plate);
    }

    private static String looseKey(String p) {
        StringBuilder out = new StringBuilder();
        for (char c:p.toCharArray()) out.append(LOOSE.getOrDefault(c,c));
        return out.toString();
    }

    /** comparePlates(a, b) === 'possible' in src/lib/plate.ts: equal after the look-alike classes, not exactly equal. */
    static boolean lookalike(String a,String b) {
        String x = normalise(a), y = normalise(b);
        return !x.equals(y) && looseKey(x).equals(looseKey(y));
    }

    /** See isPlateVariant in src/lib/plate.ts. */
    static boolean variant(String a,String b) {
        Set<String> xs = new LinkedHashSet<>(); xs.add(normalise(a)); xs.add(canonical(a));
        Set<String> ys = new LinkedHashSet<>(); ys.add(normalise(b)); ys.add(canonical(b));
        for (String x:xs) for (String y:ys) if (close(x,y)) return true;
        return false;
    }

    private static boolean close(String x,String y) {
        if (x.equals(y) || looseKey(x).equals(looseKey(y))) return true;
        if (Math.min(x.length(),y.length())<5) return false;
        if (x.length()==y.length()) {
            int diff = 0;
            for (int i=0;i<x.length();i++) if (x.charAt(i)!=y.charAt(i)) diff++;
            return diff<=1;
        }
        if (Math.abs(x.length()-y.length())!=1) return false;
        String lng = x.length()>y.length() ? x : y, shrt = x.length()>y.length() ? y : x;
        for (int i=0;i<lng.length();i++) if ((lng.substring(0,i)+lng.substring(i+1)).equals(shrt)) return true;
        return false;
    }
}
