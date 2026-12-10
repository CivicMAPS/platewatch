package au.com.civicmaps.platewatch;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.RestrictionsManager;
import android.os.Bundle;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The managed configuration a council's device management (e.g. Microsoft Intune) sets for this
 * app (owner 10/12/2026): keys in res/xml/app_restrictions.xml. The web layer decides what they
 * mean (src/lib/updatePolicy.ts). Android sends the change broadcast only to receivers registered
 * at run time, so one is held while the app is in the foreground.
 */
@CapacitorPlugin(name = "ManagedConfig")
public class ManagedConfig extends Plugin {
    private BroadcastReceiver receiver;

    private JSObject read() {
        JSObject out = new JSObject();
        RestrictionsManager rm = (RestrictionsManager) getContext().getSystemService(Context.RESTRICTIONS_SERVICE);
        Bundle b = rm == null ? null : rm.getApplicationRestrictions();
        boolean managed = b != null && !b.isEmpty();
        out.put("managed", managed);
        if (managed) {
            if (b.containsKey("apk_updates")) out.put("apkUpdates", b.getString("apk_updates"));
            if (b.containsKey("web_updates")) out.put("webUpdates", b.getBoolean("web_updates"));
        }
        return out;
    }

    @PluginMethod
    public void get(PluginCall call) {
        call.resolve(read());
    }

    private void listen() {
        if (receiver != null) return;
        receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                notifyListeners("change", read());
            }
        };
        // A system broadcast still reaches a not-exported receiver (Android 14 needs the flag).
        ContextCompat.registerReceiver(getContext(), receiver, new IntentFilter(Intent.ACTION_APPLICATION_RESTRICTIONS_CHANGED), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    private void stopListening() {
        if (receiver == null) return;
        try { getContext().unregisterReceiver(receiver); } catch (IllegalArgumentException ignored) { }
        receiver = null;
    }

    @Override public void load() { listen(); }

    @Override protected void handleOnResume() {
        listen();
        // A change made while the app was in the background is not broadcast to it: read it now.
        notifyListeners("change", read());
    }

    @Override protected void handleOnPause() { stopListening(); }

    @Override protected void handleOnDestroy() { stopListening(); }
}
