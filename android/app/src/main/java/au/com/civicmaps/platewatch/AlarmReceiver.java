package au.com.civicmaps.platewatch;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Pre-expiry segment alarm (field test 2026-12-07 item 4): the exact alarms (fire, a minute's ring
 * over, expiry), the notification's Confirm and Snooze 5 min, and setting the alarms again after a
 * reboot or an app update. See {@link SegmentAlarms}. Also the background sample (8 Dec item 5,
 * {@link BackgroundSamples}).
 */
public class AlarmReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context,Intent intent) {
        String action = intent.getAction();
        if (action==null) return;
        Context c = context.getApplicationContext();
        String id = intent.getStringExtra(SegmentAlarms.EXTRA_ID);
        switch (action) {
            case SegmentAlarms.ACTION_FIRE: if (id!=null) SegmentAlarms.fire(c,id); break;
            case SegmentAlarms.ACTION_QUIET: SegmentAlarms.quiet(c); break;
            case SegmentAlarms.ACTION_MISSED: if (id!=null) SegmentAlarms.missed(c,id); break;
            case SegmentAlarms.ACTION_CONFIRM: if (id!=null) SegmentAlarms.acknowledge(c,id,true); break;
            case SegmentAlarms.ACTION_SNOOZE: if (id!=null) SegmentAlarms.acknowledge(c,id,false); break;
            case BackgroundSamples.ACTION_SAMPLE: BackgroundSamples.onAlarm(c); break;
            case Intent.ACTION_BOOT_COMPLETED:
            case Intent.ACTION_MY_PACKAGE_REPLACED:
            case "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED":
                SegmentAlarms.restore(c);
                BackgroundSamples.restore(c);
                break;
            default:
                break;
        }
    }
}
