package app.easycall.global;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;

public class IncomingCallActivity extends Activity {
    private static volatile IncomingCallActivity activeInstance = null;
    private static volatile String activeCallId = null;

    private String callId = "";
    private PowerManager.WakeLock wakeLock = null;
    private TextView badgeTv = null;
    private TextView avatarTv = null;
    private TextView nameTv = null;
    private TextView phoneTv = null;

    public static void dismissIfCallMatches(final String endedCallId) {
        final IncomingCallActivity inst = activeInstance;
        if (inst == null) return;
        if (endedCallId == null || endedCallId.isEmpty() || endedCallId.equals(activeCallId)) {
            inst.runOnUiThread(() -> {
                if (!inst.isFinishing()) inst.finish();
            });
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        getWindow().addFlags(
            WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
                | WindowManager.LayoutParams.FLAG_ALLOW_LOCK_WHILE_SCREEN_ON
        );

        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(
                    PowerManager.SCREEN_BRIGHT_WAKE_LOCK
                        | PowerManager.ACQUIRE_CAUSES_WAKEUP
                        | PowerManager.ON_AFTER_RELEASE,
                    "easycall:call_screen"
                );
                wakeLock.acquire(45000);
            }
        } catch (Throwable ignored) {}

        float dp = getResources().getDisplayMetrics().density;
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setBackground(new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[]{Color.parseColor("#0A1931"), Color.parseColor("#091324"), Color.parseColor("#060D1A")}
        ));
        root.setPadding((int) (24 * dp), (int) (56 * dp), (int) (24 * dp), (int) (52 * dp));

        View topSpacer = new View(this);
        topSpacer.setLayoutParams(new LinearLayout.LayoutParams(1, 0, 1f));
        root.addView(topSpacer);

        badgeTv = new TextView(this);
        badgeTv.setTextColor(Color.parseColor("#7DD3FC"));
        badgeTv.setTextSize(13f);
        badgeTv.setTypeface(Typeface.DEFAULT_BOLD);
        badgeTv.setGravity(Gravity.CENTER);
        root.addView(badgeTv);

        android.widget.FrameLayout avatarWrap = new android.widget.FrameLayout(this);
        int ringOuterSize = (int) (148 * dp);
        LinearLayout.LayoutParams wrapParams = new LinearLayout.LayoutParams(ringOuterSize, ringOuterSize);
        wrapParams.topMargin = (int) (24 * dp);
        wrapParams.gravity = Gravity.CENTER_HORIZONTAL;
        avatarWrap.setLayoutParams(wrapParams);

        View ringOuter = new View(this);
        GradientDrawable ringOuterBg = new GradientDrawable();
        ringOuterBg.setShape(GradientDrawable.OVAL);
        ringOuterBg.setColor(Color.TRANSPARENT);
        ringOuterBg.setStroke((int) Math.max(1f, 1.5f * dp), Color.parseColor("#3338BDF8"));
        ringOuter.setBackground(ringOuterBg);
        android.widget.FrameLayout.LayoutParams roLp = new android.widget.FrameLayout.LayoutParams(ringOuterSize, ringOuterSize);
        roLp.gravity = Gravity.CENTER;
        ringOuter.setLayoutParams(roLp);
        avatarWrap.addView(ringOuter);

        int ringInnerSize = (int) (118 * dp);
        View ringInner = new View(this);
        GradientDrawable ringInnerBg = new GradientDrawable();
        ringInnerBg.setShape(GradientDrawable.OVAL);
        ringInnerBg.setColor(Color.TRANSPARENT);
        ringInnerBg.setStroke((int) Math.max(1f, 1.5f * dp), Color.parseColor("#5938BDF8"));
        ringInner.setBackground(ringInnerBg);
        android.widget.FrameLayout.LayoutParams riLp = new android.widget.FrameLayout.LayoutParams(ringInnerSize, ringInnerSize);
        riLp.gravity = Gravity.CENTER;
        ringInner.setLayoutParams(riLp);
        avatarWrap.addView(ringInner);

        avatarTv = new TextView(this);
        avatarTv.setTextColor(Color.WHITE);
        avatarTv.setTextSize(30f);
        avatarTv.setTypeface(Typeface.DEFAULT_BOLD);
        avatarTv.setGravity(Gravity.CENTER);
        GradientDrawable avatarBg = new GradientDrawable();
        avatarBg.setShape(GradientDrawable.OVAL);
        avatarBg.setColor(Color.parseColor("#5B4AF0"));
        avatarTv.setBackground(avatarBg);
        int avatarSize = (int) (96 * dp);
        android.widget.FrameLayout.LayoutParams avParams = new android.widget.FrameLayout.LayoutParams(avatarSize, avatarSize);
        avParams.gravity = Gravity.CENTER;
        avatarTv.setLayoutParams(avParams);
        avatarWrap.addView(avatarTv);
        root.addView(avatarWrap);

        nameTv = new TextView(this);
        nameTv.setTextColor(Color.WHITE);
        nameTv.setTextSize(28f);
        nameTv.setTypeface(Typeface.DEFAULT_BOLD);
        nameTv.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams nmParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        nmParams.topMargin = (int) (22 * dp);
        nameTv.setLayoutParams(nmParams);
        root.addView(nameTv);

        phoneTv = new TextView(this);
        phoneTv.setTextColor(Color.parseColor("#94A3B8"));
        phoneTv.setTextSize(14f);
        phoneTv.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams phParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        phParams.topMargin = (int) (6 * dp);
        phoneTv.setLayoutParams(phParams);
        root.addView(phoneTv);

        TextView statusTv = new TextView(this);
        statusTv.setText("Incoming call");
        statusTv.setTextColor(Color.parseColor("#E0F2FE"));
        statusTv.setTextSize(20f);
        statusTv.setTypeface(Typeface.MONOSPACE);
        statusTv.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams stParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        stParams.topMargin = (int) (14 * dp);
        statusTv.setLayoutParams(stParams);
        root.addView(statusTv);

        View botSpacer = new View(this);
        botSpacer.setLayoutParams(new LinearLayout.LayoutParams(1, 0, 1.35f));
        root.addView(botSpacer);

        LinearLayout btnRow = new LinearLayout(this);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.CENTER);
        btnRow.setLayoutParams(new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        btnRow.addView(createActionButton("Reject", Color.parseColor("#E11D48"), dp, v -> {
            CallNotificationHelper.markCallHandled(callId);
            CallNotificationHelper.stopRinging(this);
            CallNotificationHelper.declineCallOnServer(this, callId);
            finish();
        }));

        View gap = new View(this);
        gap.setLayoutParams(new LinearLayout.LayoutParams((int) (88 * dp), 1));
        btnRow.addView(gap);

        btnRow.addView(createActionButton("Accept", Color.parseColor("#10B981"), dp, v -> {
            CallNotificationHelper.markCallHandled(callId);
            CallNotificationHelper.stopRinging(this);
            try {
                if (Build.VERSION.SDK_INT >= 26) {
                    KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
                    if (km != null) km.requestDismissKeyguard(this, null);
                }
            } catch (Throwable ignored) {}
            Intent main = new Intent(this, MainActivity.class);
            main.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            main.putExtra("incomingCallId", callId);
            main.putExtra("autoAcceptCallId", callId);
            startActivity(main);
            finish();
        }));

        root.addView(btnRow);
        setContentView(root);
        applyCallIntent(getIntent());
    }

    @Override
    protected void onResume() {
        super.onResume();
        CallNotificationHelper.dismissCallOverlay(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        applyCallIntent(intent);
    }

    private void applyCallIntent(Intent intent) {
        callId = intent != null && intent.getStringExtra("callId") != null ? intent.getStringExtra("callId") : "";
        String callerName = intent != null && intent.getStringExtra("callerName") != null ? intent.getStringExtra("callerName") : "Incoming Call";
        String callerPhone = intent != null && intent.getStringExtra("callerPhone") != null ? intent.getStringExtra("callerPhone") : "";
        boolean isVideo = intent != null && intent.getBooleanExtra("isVideo", false);

        activeInstance = this;
        activeCallId = callId;

        if (badgeTv != null) badgeTv.setText(isVideo ? "Incoming Video Call" : "Incoming Voice Call");
        if (avatarTv != null) {
            String trimmedName = callerName.trim();
            String initial = "?";
            if (!trimmedName.isEmpty()) {
                String[] parts = trimmedName.split("\\s+");
                if (parts.length >= 2 && !parts[0].isEmpty() && !parts[1].isEmpty()) {
                    initial = (parts[0].substring(0, 1) + parts[1].substring(0, 1)).toUpperCase();
                } else if (trimmedName.length() >= 2) {
                    initial = trimmedName.substring(0, 2).toUpperCase();
                } else {
                    initial = trimmedName.substring(0, 1).toUpperCase();
                }
            }
            avatarTv.setText(initial);
        }
        if (nameTv != null) nameTv.setText(callerName);
        if (phoneTv != null) {
            if (!callerPhone.isEmpty() && !callerPhone.equals(callerName)) {
                phoneTv.setText(callerPhone);
                phoneTv.setVisibility(View.VISIBLE);
            } else {
                phoneTv.setVisibility(View.GONE);
            }
        }
    }

    private LinearLayout createActionButton(String label, int circleColor, float dp, View.OnClickListener listener) {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER);
        col.setOnClickListener(listener);

        TextView circle = new TextView(this);
        circle.setText("Reject".equals(label) ? "✕" : "✓");
        circle.setTextColor(Color.WHITE);
        circle.setTextSize(26f);
        circle.setTypeface(Typeface.DEFAULT_BOLD);
        circle.setGravity(Gravity.CENTER);
        GradientDrawable gd = new GradientDrawable();
        gd.setShape(GradientDrawable.OVAL);
        gd.setColor(circleColor);
        circle.setBackground(gd);
        int size = (int) (72 * dp);
        circle.setLayoutParams(new LinearLayout.LayoutParams(size, size));
        col.addView(circle);

        TextView txt = new TextView(this);
        txt.setText(label);
        txt.setTextColor(Color.WHITE);
        txt.setTextSize(15f);
        txt.setTypeface(Typeface.DEFAULT_BOLD);
        txt.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.topMargin = (int) (10 * dp);
        txt.setLayoutParams(lp);
        col.addView(txt);
        return col;
    }

    @Override
    protected void onDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
            activeCallId = null;
        }
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Throwable ignored) {}
        super.onDestroy();
    }
}
