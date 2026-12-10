package au.com.civicmaps.platewatch;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.location.LocationManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.PowerManager;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Field test 2026-12-08 item 5: while any timing is open, a sample every 5 minutes (battery,
 * screen on/off, GPS, camera, wake locks), taken by an alarm so it runs with the app in the
 * background or closed. The web layer (src/lib/backgroundSample.ts) says until when
 * ({@link #setUntil}) and logs what was taken ({@link #take}) at each sample's own time.
 * What only the WebView knows (its GPS watch, its camera, its screen wake lock) is reported with
 * setUntil and kept in memory only, so after the process dies they read as off.
 */
final class BackgroundSamples {
    private BackgroundSamples() {}

    static final String ACTION_SAMPLE = "au.com.civicmaps.platewatch.sample.TAKE";
    static final long INTERVAL_MS = 5*60_000L;
    private static final int MAX_KEPT = 288; // a day of samples
    private static final String PREFS = "background_samples";

    /** Reported by the web layer at its last pass. */
    static volatile boolean webGps, webCamera, webScreenWakeLock;
    /** The native patrol camera is open ({@link PatrolCamera}). */
    static volatile boolean patrolCamera;
    /** The alarm screen keeps the screen on ({@link AlarmActivity}). */
    static volatile boolean alarmScreen;

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS,Context.MODE_PRIVATE); }

    /** The next sample after one at `now`: 5 minutes on, or the last timing's end if sooner; 0 when it has ended. */
    static long nextAt(long now,long until) {
        return until>now ? Math.min(now+INTERVAL_MS,until) : 0;
    }

    /** Sample until `until` (the end of the last open timing; 0: none open). */
    static synchronized void setUntil(Context c,long until) {
        long now = System.currentTimeMillis();
        SharedPreferences p = prefs(c);
        long scheduled = p.getLong("nextAt",0);
        p.edit().putLong("until",until).apply();
        if (until<=now) { cancel(c); p.edit().putLong("nextAt",0).apply(); return; }
        // Keep a pending sample (the 5-minute rhythm); start one only when none is due.
        if (scheduled>now && scheduled<=now+INTERVAL_MS) return;
        schedule(c,nextAt(now,until));
    }

    /** After a reboot or an app update. */
    static synchronized void restore(Context c) {
        long now = System.currentTimeMillis();
        long until = prefs(c).getLong("until",0);
        if (until>now) schedule(c,Math.max(prefs(c).getLong("nextAt",0),now+60_000L));
    }

    /** The alarm fired: take a sample and set the next one. */
    static synchronized void onAlarm(Context c) {
        long now = System.currentTimeMillis();
        long until = prefs(c).getLong("until",0);
        if (until<=now) { prefs(c).edit().putLong("nextAt",0).apply(); return; }
        keep(c,sample(c,now));
        long next = nextAt(now,until);
        if (next>0) schedule(c,next);
    }

    static JSONObject sample(Context c,long now) {
        JSONObject s = new JSONObject();
        try {
            s.put("at",now);
            try {
                BatteryManager bm = (BatteryManager) c.getSystemService(Context.BATTERY_SERVICE);
                if (bm!=null) s.put("battery",bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY));
                Intent b = c.registerReceiver(null,new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
                if (b!=null) s.put("charging",b.getIntExtra(BatteryManager.EXTRA_PLUGGED,0)!=0);
            } catch (RuntimeException ignored) { /* no battery reading */ }
            PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
            if (pm!=null) {
                s.put("screenOn",pm.isInteractive());
                if (Build.VERSION.SDK_INT>=23) s.put("idle",pm.isDeviceIdleMode());
            }
            LocationManager lm = (LocationManager) c.getSystemService(Context.LOCATION_SERVICE);
            s.put("gps",webGps);
            if (lm!=null) s.put("gpsProvider",lm.isProviderEnabled(LocationManager.GPS_PROVIDER));
            s.put("camera",patrolCamera || webCamera);
            JSONArray locks = new JSONArray();
            if (webScreenWakeLock) locks.put("camera_screen");
            if (alarmScreen) locks.put("alarm_screen");
            s.put("wakeLocks",locks);
        } catch (JSONException ignored) { /* diagnostics only */ }
        return s;
    }

    private static void keep(Context c,JSONObject s) {
        JSONArray all;
        try { all = new JSONArray(prefs(c).getString("samples","[]")); } catch (JSONException e) { all = new JSONArray(); }
        all.put(s);
        JSONArray kept = new JSONArray();
        for (int i=Math.max(0,all.length()-MAX_KEPT);i<all.length();i++) kept.put(all.opt(i));
        prefs(c).edit().putString("samples",kept.toString()).apply();
    }

    /** The samples taken since the last call, oldest first. */
    static synchronized JSONArray take(Context c) {
        JSONArray all;
        try { all = new JSONArray(prefs(c).getString("samples","[]")); } catch (JSONException e) { all = new JSONArray(); }
        prefs(c).edit().putString("samples","[]").apply();
        return all;
    }

    private static PendingIntent pending(Context c) {
        Intent i = new Intent(c,AlarmReceiver.class).setAction(ACTION_SAMPLE);
        return PendingIntent.getBroadcast(c,ACTION_SAMPLE.hashCode(),i,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    }

    private static void schedule(Context c,long at) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am==null) return;
        prefs(c).edit().putLong("nextAt",at).apply();
        PendingIntent pi = pending(c);
        // Allowed while idle: Doze may still space them out (about 9 minutes at most), never drop them.
        try {
            if (SegmentAlarms.canExact(c) && Build.VERSION.SDK_INT>=23) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,pi);
            else if (Build.VERSION.SDK_INT>=23) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,pi);
            else am.set(AlarmManager.RTC_WAKEUP,at,pi);
        } catch (SecurityException e) {
            am.set(AlarmManager.RTC_WAKEUP,at,pi);
        }
    }

    private static void cancel(Context c) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am!=null) am.cancel(pending(c));
    }
}
