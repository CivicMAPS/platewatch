package au.com.civicmaps.platewatch;

import android.os.SystemClock;
import android.view.KeyEvent;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    /** Hardware SOS: volume-down ×3 within 2 s (WS3 1.3). */
    private final SosKeyDetector sos = new SosKeyDetector();

    @Override public void onCreate(android.os.Bundle state) {
        registerPlugin(PatrolCamera.class);
        registerPlugin(HardwareSos.class);
        registerPlugin(SegmentAlarm.class);
        registerPlugin(ZebraPrinter.class);
        registerPlugin(ManagedConfig.class);
        registerPlugin(AppUpdate.class);
        registerPlugin(SoftKeyboard.class);
        registerPlugin(DeviceUnlock.class);
        super.onCreate(state);
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        // A held key repeats; only fresh presses count. The key still changes the volume as usual.
        if (event.getKeyCode() == KeyEvent.KEYCODE_VOLUME_DOWN && event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
            if (sos.press(SystemClock.elapsedRealtime())) HardwareSos.fire();
        }
        return super.dispatchKeyEvent(event);
    }
}
