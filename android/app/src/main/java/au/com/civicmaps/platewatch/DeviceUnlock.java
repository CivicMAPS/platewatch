package au.com.civicmaps.platewatch;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * D51: unlock PlateWatch with the phone's own unlock (fingerprint, face or screen lock) after
 * less than 15 minutes idle. Android 11+ uses the system biometric prompt with the screen lock as
 * the fallback; older phones show the screen-lock confirmation. A phone with no screen lock
 * reports secure=false and the app asks for the officer number and PIN instead.
 */
@CapacitorPlugin(name = "DeviceUnlock")
public class DeviceUnlock extends Plugin {
    private KeyguardManager keyguard() {
        return (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
    }

    @PluginMethod
    public void status(PluginCall call) {
        KeyguardManager km = keyguard();
        JSObject out = new JSObject();
        out.put("secure", km != null && km.isDeviceSecure());
        call.resolve(out);
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void confirm(PluginCall call) {
        String title = call.getString("title", "Unlock PlateWatch");
        String subtitle = call.getString("subtitle", "");
        KeyguardManager km = keyguard();
        if (km == null || !km.isDeviceSecure()) {
            done(call, false, "not_secure");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            BiometricPrompt prompt = new BiometricPrompt.Builder(getContext())
                .setTitle(title)
                .setSubtitle(subtitle)
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                .build();
            prompt.authenticate(new CancellationSignal(), getContext().getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    done(call, true, null);
                }

                @Override
                public void onAuthenticationError(int code, CharSequence message) {
                    done(call, false, "error_" + code);
                }
            });
            return;
        }
        Intent intent = km.createConfirmDeviceCredentialIntent(title, subtitle);
        if (intent == null) {
            done(call, false, "not_secure");
            return;
        }
        startActivityForResult(call, intent, "confirmed");
    }

    @ActivityCallback
    private void confirmed(PluginCall call, ActivityResult result) {
        if (call == null) return;
        done(call, result.getResultCode() == Activity.RESULT_OK, null);
    }

    private static void done(PluginCall call, boolean ok, String reason) {
        JSObject out = new JSObject();
        out.put("ok", ok);
        if (reason != null) out.put("reason", reason);
        call.resolve(out);
    }
}
