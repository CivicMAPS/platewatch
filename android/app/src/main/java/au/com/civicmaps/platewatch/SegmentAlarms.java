package au.com.civicmaps.platewatch;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Pre-expiry segment alarm, native side (field test 2026-12-07 item 4). The web layer
 * (src/lib/segmentAlarm.ts) plans each segment's next ring and hands it over with {@link #replace};
 * from then on this rings with the app closed and the screen locked:
 * - an exact alarm (AlarmManager.setAlarmClock) fires {@link AlarmReceiver};
 * - a full-screen-intent notification opens {@link AlarmActivity} over the lock screen; its channel
 *   plays the alarm sound (USAGE_ALARM, category alarm, so it sounds through Do Not Disturb) for a
 *   minute, then it stays on screen silently;
 * - no answer: an alarm handed over with `repeat` false (the mark-up return, workplan 17/12/2026)
 *   stays on screen silently until its end, then it is missed (unanswered); an older app's alarm
 *   rings again 5 minutes after it started until expiry;
 * - several due: one at a time, soonest expiry first.
 * Field test 2026-12-08 item 1: each stage of a segment's alarm (Stage 1 heads-up "Expires HH:MM",
 * Stage 2 "Rescan now" at expiry) is handed over as its own alarm (ids `listId` and `listId#2`);
 * `expiresAt` is that stage's end, when it is missed.
 * What happened (fired, confirm, snooze, missed) is kept for the web layer's diagnostics and state
 * ({@link #takeEvents}). Alarms are set again after a reboot or an app update (AlarmReceiver).
 */
final class SegmentAlarms {
    private SegmentAlarms() {}

    static final String ACTION_FIRE = "au.com.civicmaps.platewatch.alarm.FIRE";
    static final String ACTION_QUIET = "au.com.civicmaps.platewatch.alarm.QUIET";
    static final String ACTION_MISSED = "au.com.civicmaps.platewatch.alarm.MISSED";
    static final String ACTION_CONFIRM = "au.com.civicmaps.platewatch.alarm.CONFIRM";
    static final String ACTION_SNOOZE = "au.com.civicmaps.platewatch.alarm.SNOOZE";
    static final String EXTRA_ID = "id";

    private static final String PREFS = "segment_alarms";
    private static final String CHANNEL_RING = "segment_alarm_ring";
    private static final String CHANNEL_QUIET = "segment_alarm_quiet";
    private static final int NOTIFICATION_ID = 7207;

    /** Called by the web layer (via the plugin) or the event sink: notified when something happened. */
    interface Listener { void onEvent(JSONObject event); }
    static volatile Listener listener;

    /* ───────────── Stored alarms: id → {at, expiresAt, title, body, screen, ringing, firedAt} ───────────── */

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS,Context.MODE_PRIVATE); }

    static synchronized JSONObject alarms(Context c) {
        try { return new JSONObject(prefs(c).getString("alarms","{}")); } catch (JSONException e) { return new JSONObject(); }
    }

    private static synchronized void saveAlarms(Context c,JSONObject a) { prefs(c).edit().putString("alarms",a.toString()).apply(); }

    /** The web layer's plan: these alarms, and no others (a ringing one keeps ringing). */
    static synchronized void replace(Context c,JSONArray planned) throws JSONException {
        JSONObject old = alarms(c), next = new JSONObject();
        for (int i=0;i<planned.length();i++) {
            JSONObject p = planned.getJSONObject(i);
            String id = p.getString("id");
            JSONObject prev = old.optJSONObject(id);
            JSONObject a = new JSONObject();
            a.put("at",p.getLong("at")); a.put("expiresAt",p.getLong("expiresAt"));
            a.put("title",p.optString("title")); a.put("body",p.optString("body"));
            // Workplan 17/12/2026: a mark-up return rings once (repeat false); an older app's alarms repeat.
            a.put("repeat",p.optBoolean("repeat",true));
            // The full-screen layout in parts (AlarmActivity); absent from alarms planned by an older app.
            JSONObject screen = p.optJSONObject("screen");
            if (screen!=null) a.put("screen",screen);
            boolean ringing = prev!=null && prev.optBoolean("ringing") && prev.optLong("expiresAt")==a.getLong("expiresAt");
            a.put("ringing",ringing);
            if (ringing) a.put("firedAt",prev.optLong("firedAt"));
            next.put(id,a);
        }
        java.util.Iterator<String> keys = old.keys();
        while (keys.hasNext()) { String id = keys.next(); if (!next.has(id)) cancelAll(c,id); }
        saveAlarms(c,next);
        for (java.util.Iterator<String> it = next.keys();it.hasNext();) {
            String id = it.next();
            JSONObject a = next.getJSONObject(id);
            if (!a.optBoolean("ringing") && a.getLong("at")<a.getLong("expiresAt")) set(c,ACTION_FIRE,id,a.getLong("at"));
            set(c,ACTION_MISSED,id,a.getLong("expiresAt"));
        }
        showHead(c,false);
    }

    /** After a reboot or an app update: set every stored alarm again. */
    static synchronized void restore(Context c) {
        JSONObject a = alarms(c);
        long now = System.currentTimeMillis();
        for (java.util.Iterator<String> it = a.keys();it.hasNext();) {
            String id = it.next();
            JSONObject x = a.optJSONObject(id);
            if (x==null) continue;
            long expiresAt = x.optLong("expiresAt");
            if (expiresAt<=now) { missed(c,id); continue; }
            // A ringing alarm's stored `at` is its next repeat (fire()), so it keeps repeating too.
            long ring = AlarmQueue.restoredRing(x.optLong("at"),expiresAt,now);
            if (ring>0) set(c,ACTION_FIRE,id,ring);
            set(c,ACTION_MISSED,id,expiresAt);
        }
        showHead(c,false);
    }

    /* ───────────── Ringing ───────────── */

    static synchronized void fire(Context c,String id) {
        JSONObject a = alarms(c);
        JSONObject x = a.optJSONObject(id);
        if (x==null) return;
        long now = System.currentTimeMillis();
        long expiresAt = x.optLong("expiresAt");
        if (now>=expiresAt) { missed(c,id); return; }
        boolean repeat = x.optBoolean("repeat",true);
        try {
            x.put("ringing",true); x.put("firedAt",now);
            long next = AlarmQueue.nextRing(now,expiresAt,repeat);
            x.put("at",next>0 ? next : expiresAt);
            saveAlarms(c,a);
        } catch (JSONException ignored) { return; }
        event(c,id,"fired",now);
        long next = AlarmQueue.nextRing(now,expiresAt,repeat);
        if (next>0) set(c,ACTION_FIRE,id,next);
        set(c,ACTION_QUIET,id,now+AlarmQueue.RING_MS);
        showHead(c,true);
    }

    /** A minute has passed: the alarm stays on screen, without sound. */
    static synchronized void quiet(Context c) { showHead(c,false); }

    static synchronized void missed(Context c,String id) {
        JSONObject a = alarms(c);
        if (!a.has(id)) return;
        a.remove(id);
        saveAlarms(c,a);
        cancelAll(c,id);
        event(c,id,"missed",System.currentTimeMillis());
        showHead(c,false);
    }

    /** Confirm, or snooze for 5 minutes, from the full-screen alert or the notification. */
    static synchronized void acknowledge(Context c,String id,boolean confirm) {
        JSONObject a = alarms(c);
        JSONObject x = a.optJSONObject(id);
        if (x==null) return;
        long now = System.currentTimeMillis();
        cancel(c,ACTION_FIRE,id); cancel(c,ACTION_QUIET,id);
        try {
            if (confirm) { a.remove(id); cancel(c,ACTION_MISSED,id); }
            else {
                long next = AlarmQueue.afterSnooze(now,x.optLong("expiresAt"));
                x.put("ringing",false);
                x.put("at",next>0 ? next : x.optLong("expiresAt"));
                if (next>0) set(c,ACTION_FIRE,id,next);
            }
            saveAlarms(c,a);
        } catch (JSONException ignored) { /* the stored alarm is left as it was */ }
        event(c,id,confirm ? "confirm" : "snooze",now);
        showHead(c,false);
    }

    /** The ringing alarm to show: soonest expiry first. Null when none. */
    static synchronized String head(Context c) {
        JSONObject a = alarms(c);
        Map<String,Long> ringing = new HashMap<>();
        for (java.util.Iterator<String> it = a.keys();it.hasNext();) {
            String id = it.next();
            JSONObject x = a.optJSONObject(id);
            if (x!=null && x.optBoolean("ringing")) ringing.put(id,x.optLong("expiresAt"));
        }
        return AlarmQueue.head(ringing);
    }

    /** Post (or take down) the notification for the queue head; `sound`: a fresh ring. */
    private static void showHead(Context c,boolean sound) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm==null) return;
        String id = head(c);
        if (id==null) { nm.cancel(NOTIFICATION_ID); return; }
        JSONObject x = alarms(c).optJSONObject(id);
        if (x==null) return;
        long firedAt = x.optLong("firedAt");
        boolean loud = sound || System.currentTimeMillis()-firedAt<AlarmQueue.RING_MS;
        channels(nm);
        Intent open = new Intent(c,AlarmActivity.class).putExtra(EXTRA_ID,id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_NO_USER_ACTION);
        PendingIntent full = PendingIntent.getActivity(c,id.hashCode(),open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT>=26 ? new Notification.Builder(c,loud ? CHANNEL_RING : CHANNEL_QUIET) : new Notification.Builder(c);
        b.setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(x.optString("title"))
            .setContentText(x.optString("body").replace('\n',' '))
            .setStyle(new Notification.BigTextStyle().bigText(x.optString("body")))
            .setCategory(Notification.CATEGORY_ALARM)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(!loud)
            .setContentIntent(full)
            .setFullScreenIntent(full,true)
            .addAction(new Notification.Action.Builder((android.graphics.drawable.Icon) null,"Confirm",broadcast(c,ACTION_CONFIRM,id)).build())
            .addAction(new Notification.Action.Builder((android.graphics.drawable.Icon) null,"Snooze 5 min",broadcast(c,ACTION_SNOOZE,id)).build());
        if (Build.VERSION.SDK_INT<26) {
            b.setPriority(Notification.PRIORITY_MAX);
            if (loud) b.setSound(alarmSound(),new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
        }
        Notification n = b.build();
        if (loud) n.flags |= Notification.FLAG_INSISTENT;
        try { nm.notify(NOTIFICATION_ID,n); } catch (SecurityException ignored) { /* notifications not allowed */ }
    }

    private static Uri alarmSound() {
        Uri u = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        return u!=null ? u : RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
    }

    private static void channels(NotificationManager nm) {
        if (Build.VERSION.SDK_INT<26 || nm.getNotificationChannel(CHANNEL_RING)!=null) return;
        NotificationChannel ring = new NotificationChannel(CHANNEL_RING,"Segment expiry alarm",NotificationManager.IMPORTANCE_HIGH);
        ring.setDescription("Rings before the timings in a segment expire.");
        ring.setSound(alarmSound(),new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        ring.enableVibration(true);
        ring.setVibrationPattern(new long[] {0,600,400,600,400,600});
        ring.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        ring.setBypassDnd(true);
        NotificationChannel quiet = new NotificationChannel(CHANNEL_QUIET,"Segment expiry alarm (after the first minute)",NotificationManager.IMPORTANCE_HIGH);
        quiet.setSound(null,null);
        quiet.enableVibration(false);
        quiet.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ring);
        nm.createNotificationChannel(quiet);
    }

    /* ───────────── AlarmManager ───────────── */

    private static int code(String action,String id) { return (action+"|"+id).hashCode(); }

    private static PendingIntent broadcast(Context c,String action,String id) {
        Intent i = new Intent(c,AlarmReceiver.class).setAction(action).putExtra(EXTRA_ID,id);
        return PendingIntent.getBroadcast(c,code(action,id),i,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    }

    /** True when exact alarms may be set (Android 12+: the "Alarms & reminders" permission). */
    static boolean canExact(Context c) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        return am!=null && (Build.VERSION.SDK_INT<31 || am.canScheduleExactAlarms());
    }

    /** True when the full-screen alert may open over the lock screen (Android 14+ asks). */
    static boolean canFullScreen(Context c) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        return nm!=null && (Build.VERSION.SDK_INT<34 || nm.canUseFullScreenIntent());
    }

    private static void set(Context c,String action,String id,long at) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am==null) return;
        PendingIntent pi = broadcast(c,action,id);
        try {
            if (ACTION_FIRE.equals(action) && canExact(c)) {
                Intent show = new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                PendingIntent showPi = PendingIntent.getActivity(c,code("show",id),show,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
                am.setAlarmClock(new AlarmManager.AlarmClockInfo(at,showPi),pi);
            } else if (canExact(c) && Build.VERSION.SDK_INT>=23) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,pi);
            } else if (Build.VERSION.SDK_INT>=23) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,pi);
            } else {
                am.set(AlarmManager.RTC_WAKEUP,at,pi);
            }
        } catch (SecurityException e) {
            am.set(AlarmManager.RTC_WAKEUP,at,pi);
        }
    }

    private static void cancel(Context c,String action,String id) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am!=null) am.cancel(broadcast(c,action,id));
    }

    private static void cancelAll(Context c,String id) {
        cancel(c,ACTION_FIRE,id); cancel(c,ACTION_QUIET,id); cancel(c,ACTION_MISSED,id);
    }

    /* ───────────── Events for the web layer ───────────── */

    private static synchronized void event(Context c,String id,String kind,long at) {
        try {
            JSONObject e = new JSONObject();
            e.put("id",id); e.put("kind",kind); e.put("at",at);
            JSONArray all = new JSONArray(prefs(c).getString("events","[]"));
            all.put(e);
            prefs(c).edit().putString("events",all.toString()).apply();
            Listener l = listener;
            if (l!=null) l.onEvent(e);
        } catch (JSONException ignored) { /* diagnostics only */ }
    }

    /** What happened since the last call (fired, confirm, snooze, missed), oldest first. */
    static synchronized JSONArray takeEvents(Context c) {
        JSONArray all;
        try { all = new JSONArray(prefs(c).getString("events","[]")); } catch (JSONException e) { all = new JSONArray(); }
        prefs(c).edit().putString("events","[]").apply();
        return all;
    }
}
