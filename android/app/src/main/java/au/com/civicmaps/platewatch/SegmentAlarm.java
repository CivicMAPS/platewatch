package au.com.civicmaps.platewatch;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONException;

/**
 * Web interface of the pre-expiry segment alarm (field test 2026-12-07 item 4; src/lib/segmentAlarm.ts):
 * `schedule` hands over the planned rings, `takeEvents` returns what happened since (fired,
 * confirm, snooze, missed; a "changed" event says when to ask), `status` and `openSettings` cover the
 * exact-alarm and full-screen permissions. The ringing itself is {@link SegmentAlarms}.
 */
@CapacitorPlugin(name = "SegmentAlarm")
public class SegmentAlarm extends Plugin {
    @Override public void load() {
        SegmentAlarms.listener = e -> notifyListeners("changed",new JSObject(),true);
    }

    @Override protected void handleOnDestroy() {
        SegmentAlarms.listener = null;
    }

    @PluginMethod public void schedule(PluginCall call) {
        try {
            JSArray alarms = call.getArray("alarms",new JSArray());
            SegmentAlarms.replace(getContext(),alarms);
            call.resolve();
        } catch (JSONException e) {
            call.reject("Bad alarm: "+e.getMessage());
        }
    }

    @PluginMethod public void takeEvents(PluginCall call) {
        JSONArray events = SegmentAlarms.takeEvents(getContext());
        JSObject r = new JSObject();
        try { r.put("events",new JSArray(events.toString())); } catch (JSONException e) { r.put("events",new JSArray()); }
        call.resolve(r);
    }

    /** 8 Dec item 5: sample every 5 min until `until` (0: no timing open), with what the WebView is using. */
    @PluginMethod public void sampling(PluginCall call) {
        BackgroundSamples.webGps = Boolean.TRUE.equals(call.getBoolean("gps",false));
        BackgroundSamples.webCamera = Boolean.TRUE.equals(call.getBoolean("camera",false));
        BackgroundSamples.webScreenWakeLock = Boolean.TRUE.equals(call.getBoolean("screenWakeLock",false));
        Double until = call.getDouble("until",0.0);
        BackgroundSamples.setUntil(getContext(),until!=null ? until.longValue() : 0L);
        call.resolve();
    }

    @PluginMethod public void takeSamples(PluginCall call) {
        JSONArray samples = BackgroundSamples.take(getContext());
        JSObject r = new JSObject();
        try { r.put("samples",new JSArray(samples.toString())); } catch (JSONException e) { r.put("samples",new JSArray()); }
        call.resolve(r);
    }

    @PluginMethod public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("exact",SegmentAlarms.canExact(getContext()));
        r.put("fullScreen",SegmentAlarms.canFullScreen(getContext()));
        call.resolve(r);
    }

    /** "exact": Alarms & reminders (Android 12+); "fullScreen": full-screen alerts (Android 14+). */
    @PluginMethod public void openSettings(PluginCall call) {
        String kind = call.getString("kind","exact");
        Uri pkg = Uri.parse("package:"+getContext().getPackageName());
        Intent i = null;
        if ("exact".equals(kind) && Build.VERSION.SDK_INT>=31) i = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,pkg);
        else if ("fullScreen".equals(kind) && Build.VERSION.SDK_INT>=34) i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,pkg);
        if (i==null) { call.resolve(); return; }
        try { getActivity().startActivity(i); call.resolve(); } catch (RuntimeException e) { call.reject(e.getMessage()); }
    }
}
