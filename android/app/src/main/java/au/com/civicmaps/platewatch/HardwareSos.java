package au.com.civicmaps.platewatch;

import android.content.Context;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Delivers the hardware SOS shortcut to the web app as an "sos" event (WS3 1.3). MainActivity feeds
 * volume-down presses to {@link SosKeyDetector}; on the pattern this vibrates once and notifies the
 * web layer, which raises Code 1 through the same path as the on-screen SOS buttons.
 */
@CapacitorPlugin(name = "HardwareSos")
public class HardwareSos extends Plugin {
    private static HardwareSos instance;

    @Override public void load() { instance = this; }

    static void fire() {
        HardwareSos p = instance;
        if (p == null) return;
        p.vibrate();
        p.notifyListeners("sos", new JSObject(), true);
    }

    private void vibrate() {
        try {
            Vibrator v = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null) return;
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(new long[] {0, 400, 150, 400}, -1));
            else v.vibrate(new long[] {0, 400, 150, 400}, -1);
        } catch (RuntimeException ignored) {
            // Vibration is confirmation only; Code 1 is raised regardless.
        }
    }
}
