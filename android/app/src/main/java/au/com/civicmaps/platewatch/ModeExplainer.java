package au.com.civicmaps.platewatch;

/**
 * Capture-mode explainer (WS3 3.4, owner decision OQ33-1, 29/11/2026). A one-line card each time a
 * capture mode is used, until the officer taps "Don't show again" for that mode. Pure, so the text
 * and the preference keys are unit tested.
 */
final class ModeExplainer {
    static final String PREFS = "platewatch";

    private ModeExplainer() {}

    static String text(boolean multi) {
        return multi
            ? "Multi: plates are captured automatically and kept for review."
            : "Single: press the shutter to capture one plate.";
    }

    static String prefKey(boolean multi) {
        return multi ? "explainer_hidden_multi" : "explainer_hidden_single";
    }
}
