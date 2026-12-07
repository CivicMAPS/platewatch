package au.techcorp.platewatch;

import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.text.Normalizer;
import java.util.Map;
import java.util.Set;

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
        "CHERY","DODGE","INFINITI","GENESIS","CUPRA","POLESTAR","VOLKSWAGEN","MERCEDES","CHEVROLET",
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

    /** See plateState in src/lib/plate.ts: the state named in a line of plate text, or "". */
    static String state(String line) {
        if (line==null) return "";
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
        StringBuilder all = new StringBuilder(), kept = new StringBuilder();
        boolean dropped = false;
        for (String t:line.toUpperCase(Locale.ROOT).split("[\\s\\-\u2013\u2014]+")) {
            String x = t.replaceAll("[^A-Z0-9]","");
            if (x.isEmpty()) continue;
            all.append(x);
            if (STATE_CODES.contains(x)) dropped = true; else kept.append(x);
        }
        // Only digits left: the code is part of the registration (ACT 123); TAS A12BC -> A12BC.
        return dropped && kept.length()>0 && kept.toString().matches("\\d+") ? all.toString() : kept.toString();
    }

    /** Short makes read only as a whole word: see SHORT_MAKES in src/lib/vehicleRead.ts. */
    static final Set<String> SHORT_MAKES = Set.of("FORD","KIA","AUDI","JEEP","MAZDA","BMW","BYD","LDV","GWM");

    /** A line naming the vehicle's make or model: a badge word, or a short make as a whole word (FORD). */
    static boolean makeBadge(String line) {
        if (line==null) return false;
        for (String t:line.toUpperCase(Locale.ROOT).split("[^A-Z0-9]+")) if (SHORT_MAKES.contains(t)) return true;
        return badgeWord(line);
    }

    /** See isBadgeWord in src/lib/plate.ts. */
    static boolean badgeWord(String input) {
        String p = normalise(input), loose = looseKey(p);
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
