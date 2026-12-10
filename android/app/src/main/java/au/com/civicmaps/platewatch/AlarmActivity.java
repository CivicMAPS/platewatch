package au.com.civicmaps.platewatch;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.text.Layout;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONObject;

/**
 * The full-screen segment alarm over the lock screen (field test 2026-12-07 item 4): street,
 * "between X and Y", restriction, scan count and expiry time, with Confirm and Snooze 5 min.
 * Owner 09/12/2026: laid out in parts (headline, street, side, cross streets, detail, time; the
 * text from alarmScreen in segmentAlarm.ts) with balanced line breaks, so no line is left with one
 * short word (a trailing "ln"). When
 * several are ringing it shows them one at a time, soonest expiry first. The sound is the
 * notification channel's (alarm usage), so it stops when the alarm is answered.
 */
public class AlarmActivity extends Activity {
    private TextView headline, title, side, between, detail, time;
    private String id;
    /**
     * Any change to the stored alarms (expiry, an answer from the notification, a new plan from the
     * app) refreshes the screen: the next ringing alarm, or close when none rings, so an expired
     * alarm does not stay on with the screen kept on. Held here: the preferences keep it weakly.
     */
    private final SharedPreferences.OnSharedPreferenceChangeListener changed = (p,key) -> {
        if ("alarms".equals(key)) runOnUiThread(() -> { if (!isFinishing()) show(null); });
    };

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        BackgroundSamples.alarmScreen = true;
        if (Build.VERSION.SDK_INT>=27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            if (km!=null) km.requestDismissKeyguard(this,null);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED|WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON|WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        int pad = dp(24);
        root.setPadding(pad,pad,pad,pad);
        root.setBackgroundColor(Color.rgb(20,24,31));
        headline = text(16,true,Color.rgb(245,166,35));
        headline.setLetterSpacing(0.12f);
        title = text(30,true,Color.WHITE);
        side = text(18,false,Color.rgb(176,184,196));
        between = text(21,false,Color.WHITE);
        between.setPadding(0,dp(16),0,dp(4));
        detail = text(21,false,Color.WHITE);
        time = text(24,true,Color.WHITE);
        for (TextView t : new TextView[]{headline,title,side,between,detail,time})
            root.addView(t,new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,LinearLayout.LayoutParams.WRAP_CONTENT));
        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        buttons.setPadding(0,dp(32),0,0);
        // Owner 09/12/2026: a bell and the time, not "Snooze 5 min" squeezed into half the width.
        Button snooze = button("5\u00a0min",Color.rgb(70,78,92));
        snooze.setContentDescription("Snooze 5 minutes");
        android.graphics.drawable.Drawable bell = getDrawable(R.drawable.ic_alarm_snooze);
        if (bell!=null) {
            // In the text, so bell and label stay centred together.
            bell.setBounds(0,0,dp(24),dp(24));
            android.text.SpannableString label = new android.text.SpannableString("\u00a0\u00a05\u00a0min");
            int align = Build.VERSION.SDK_INT>=29 ? android.text.style.DynamicDrawableSpan.ALIGN_CENTER : android.text.style.DynamicDrawableSpan.ALIGN_BOTTOM;
            label.setSpan(new android.text.style.ImageSpan(bell,align),0,1,android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            snooze.setText(label);
        }
        Button confirm = button("Confirm",Color.rgb(201,120,0));
        snooze.setOnClickListener(v -> answer(false));
        confirm.setOnClickListener(v -> answer(true));
        buttons.addView(snooze,new LinearLayout.LayoutParams(0,dp(64),1f));
        LinearLayout.LayoutParams gap = new LinearLayout.LayoutParams(0,dp(64),1f);
        gap.setMarginStart(dp(16));
        buttons.addView(confirm,gap);
        root.addView(buttons,new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,LinearLayout.LayoutParams.WRAP_CONTENT));
        setContentView(root);
        SegmentAlarms.prefs(this).registerOnSharedPreferenceChangeListener(changed);
        show(getIntent().getStringExtra(SegmentAlarms.EXTRA_ID));
    }

    @Override protected void onDestroy() {
        BackgroundSamples.alarmScreen = false;
        SegmentAlarms.prefs(this).unregisterOnSharedPreferenceChangeListener(changed);
        super.onDestroy();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        show(intent.getStringExtra(SegmentAlarms.EXTRA_ID));
    }

    /** The queue head (soonest expiry); `wanted` only when nothing else rings first. */
    private void show(String wanted) {
        String head = SegmentAlarms.head(this);
        id = head!=null ? head : wanted;
        JSONObject x = id!=null ? SegmentAlarms.alarms(this).optJSONObject(id) : null;
        if (x==null) { finish(); return; }
        JSONObject screen = x.optJSONObject("screen");
        if (screen!=null) {
            set(headline,screen.optString("headline"));
            set(title,screen.optString("street"));
            set(side,screen.optString("side"));
            set(between,screen.optString("between"));
            set(detail,screen.optString("detail"));
            set(time,screen.optString("time"));
        } else {
            // Planned by an older app: the notification's title and lines.
            set(headline,"");
            set(title,x.optString("title"));
            set(side,"");
            set(between,x.optString("body"));
            set(detail,"");
            set(time,"");
        }
    }

    /** Hidden when empty, so the parts stay evenly spaced. */
    private static void set(TextView t,String s) {
        t.setText(s);
        t.setVisibility(s==null || s.isEmpty() ? android.view.View.GONE : android.view.View.VISIBLE);
    }

    private void answer(boolean confirm) {
        if (id!=null) SegmentAlarms.acknowledge(this,id,confirm);
        // The next one due, if any, one at a time.
        if (SegmentAlarms.head(this)!=null) show(null); else finish();
    }

    @Override public void onBackPressed() {
        // The alarm is answered with Confirm or Snooze, never dismissed by Back.
    }

    private TextView text(int sp,boolean bold,int colour) {
        TextView t = new TextView(this);
        t.setTextColor(colour);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP,sp);
        t.setGravity(Gravity.CENTER);
        t.setPadding(0,dp(4),0,dp(4));
        // Lines of even length (no runt line); words are never hyphenated.
        t.setBreakStrategy(Layout.BREAK_STRATEGY_BALANCED);
        t.setHyphenationFrequency(Layout.HYPHENATION_FREQUENCY_NONE);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private Button button(String label,int colour) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextColor(Color.WHITE);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP,18);
        b.setBackgroundColor(colour);
        b.setAllCaps(false);
        return b;
    }

    private int dp(int v) { return Math.round(v*getResources().getDisplayMetrics().density); }
}
