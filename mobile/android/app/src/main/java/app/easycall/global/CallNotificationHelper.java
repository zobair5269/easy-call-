package app.easycall.global;

import android.app.ActivityOptions;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import org.json.JSONObject;

public final class CallNotificationHelper {
    public static final String PREFS_NAME = "easycall_prefs";
    public static final String ACTION_DECLINE_CALL = "app.easycall.global.ACTION_DECLINE_CALL";
    public static final String EXTRA_CALL_ID = "call_id";
    public static final String CHANNEL_INCOMING_CALL = "easycall_incoming_calls_fcm_v1";
    public static final String CHANNEL_MESSAGES = "easycall_messages_fcm_v1";
    public static final int CALL_NOTIF_ID = 202;

    private static final Object RING_LOCK = new Object();
    private static volatile Ringtone activeRingtone = null;
    private static volatile Vibrator activeVibrator = null;
    private static volatile String activeRingingCallId = null;
    private static volatile View activeCallOverlayView = null;
    private static final Set<String> handledCallIds = Collections.synchronizedSet(new LinkedHashSet<String>());
    private static int msgSeq = 400;

    private CallNotificationHelper() {}

    public static void markCallHandled(String callId) {
        if (callId == null || callId.trim().isEmpty()) return;
        synchronized (handledCallIds) {
            handledCallIds.add(callId.trim());
            while (handledCallIds.size() > 150) {
                String oldest = handledCallIds.iterator().next();
                handledCallIds.remove(oldest);
            }
        }
    }

    public static boolean isCallHandled(String callId) {
        if (callId == null || callId.trim().isEmpty()) return false;
        synchronized (handledCallIds) {
            return handledCallIds.contains(callId.trim());
        }
    }

    public static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel callChannel = new NotificationChannel(
            CHANNEL_INCOMING_CALL,
            "Incoming Calls (Full Screen)",
            NotificationManager.IMPORTANCE_HIGH
        );
        callChannel.setSound(null, null);
        callChannel.enableLights(true);
        callChannel.enableVibration(true);
        callChannel.setVibrationPattern(new long[]{0L, 450L, 550L});
        callChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        callChannel.setBypassDnd(true);
        nm.createNotificationChannel(callChannel);

        NotificationChannel msgChannel = new NotificationChannel(
            CHANNEL_MESSAGES,
            "Messages & Voice Notes",
            NotificationManager.IMPORTANCE_HIGH
        );
        msgChannel.enableLights(true);
        msgChannel.enableVibration(true);
        msgChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(msgChannel);
    }

    @SuppressWarnings("deprecation")
    public static void showIncomingCall(Context ctx, Map<String, String> data) {
        if (data == null) return;
        String callId = safeStr(data.get("callId"));
        if (callId.isEmpty() || isCallHandled(callId)) return;

        long expiresAt = 0L;
        try {
            String expStr = safeStr(data.get("expiresAt"));
            if (!expStr.isEmpty()) expiresAt = Long.parseLong(expStr);
        } catch (Throwable ignored) {}
        if (expiresAt > 0L && System.currentTimeMillis() > expiresAt) {
            markCallHandled(callId);
            return;
        }

        synchronized (RING_LOCK) {
            if (callId.equals(activeRingingCallId)) return;
            activeRingingCallId = callId;
        }

        ensureChannels(ctx);

        String callType = "video".equalsIgnoreCase(safeStr(data.get("callType"))) ? "video" : "audio";
        boolean isVideo = "video".equals(callType);
        String privacy = safeStr(data.get("callNotificationPrivacy"));
        String callerName = safeStr(data.get("callerName"));
        String callerPhone = safeStr(data.get("callerPhone"));
        if ("hide_caller".equals(privacy)) {
            callerName = "Incoming Call";
            callerPhone = "";
        } else if ("minimal".equals(privacy)) {
            if (callerName.isEmpty()) callerName = "Incoming Call";
            callerPhone = "";
        } else if (callerName.isEmpty()) {
            callerName = callerPhone.isEmpty() ? "Incoming Call" : callerPhone;
        }

        startRinging(ctx);

        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                try {
                    PowerManager.WakeLock wl = pm.newWakeLock(
                        PowerManager.SCREEN_BRIGHT_WAKE_LOCK
                            | PowerManager.ACQUIRE_CAUSES_WAKEUP
                            | PowerManager.ON_AFTER_RELEASE,
                        "easycall:fcm_call_wake"
                    );
                    wl.acquire(18000);
                } catch (Throwable ignored) {
                    PowerManager.WakeLock cpuWl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "easycall:fcm_cpu");
                    cpuWl.acquire(18000);
                }
            }
        } catch (Throwable ignored) {}

        Context appCtx = ctx.getApplicationContext();
        NotificationManager nm = (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent fullScreenIntent = new Intent(appCtx, IncomingCallActivity.class);
        fullScreenIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
                | Intent.FLAG_ACTIVITY_NO_USER_ACTION
        );
        fullScreenIntent.putExtra("callId", callId);
        fullScreenIntent.putExtra("callerName", callerName);
        fullScreenIntent.putExtra("callerPhone", callerPhone);
        fullScreenIntent.putExtra("isVideo", isVideo);
        PendingIntent fullScreenPi = PendingIntent.getActivity(appCtx, 21, fullScreenIntent, piFlags);

        Intent answerIntent = new Intent(appCtx, MainActivity.class);
        answerIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        answerIntent.putExtra("incomingCallId", callId);
        answerIntent.putExtra("autoAcceptCallId", callId);
        PendingIntent answerPi = PendingIntent.getActivity(appCtx, 23, answerIntent, piFlags);

        Intent declineIntent = new Intent(appCtx, CallActionReceiver.class);
        declineIntent.setAction(ACTION_DECLINE_CALL);
        declineIntent.putExtra(EXTRA_CALL_ID, callId);
        PendingIntent declinePi = PendingIntent.getBroadcast(appCtx, 22, declineIntent, piFlags);

        if (nm != null) {
            boolean notified = false;
            if (Build.VERSION.SDK_INT >= 31) {
                try {
                    Notification.Builder callStyleNb = new Notification.Builder(appCtx, CHANNEL_INCOMING_CALL)
                        .setSmallIcon(R.mipmap.ic_launcher)
                        .setContentTitle(callerName)
                        .setContentText(isVideo ? "Incoming video call" : "Incoming audio call")
                        .setPriority(Notification.PRIORITY_MAX)
                        .setCategory(Notification.CATEGORY_CALL)
                        .setVisibility(Notification.VISIBILITY_PUBLIC)
                        .setOngoing(true)
                        .setAutoCancel(false)
                        .setContentIntent(fullScreenPi)
                        .setFullScreenIntent(fullScreenPi, true);
                    Person callerPerson = new Person.Builder().setName(callerName).setImportant(true).build();
                    callStyleNb.setStyle(
                        Notification.CallStyle.forIncomingCall(callerPerson, declinePi, answerPi).setIsVideo(isVideo)
                    );
                    nm.notify(CALL_NOTIF_ID, callStyleNb.build());
                    notified = true;
                } catch (Throwable ignored) {}
            }
            if (!notified) {
                Notification.Builder fallbackNb = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(appCtx, CHANNEL_INCOMING_CALL)
                    : new Notification.Builder(appCtx);
                fallbackNb.setSmallIcon(R.mipmap.ic_launcher)
                    .setContentTitle(callerName)
                    .setContentText(isVideo ? "Incoming video call" : "Incoming audio call")
                    .setPriority(Notification.PRIORITY_MAX)
                    .setCategory(Notification.CATEGORY_CALL)
                    .setVisibility(Notification.VISIBILITY_PUBLIC)
                    .setOngoing(true)
                    .setAutoCancel(false)
                    .setContentIntent(fullScreenPi)
                    .setFullScreenIntent(fullScreenPi, true)
                    .addAction(0, "Decline", declinePi)
                    .addAction(0, "Answer", answerPi);
                nm.notify(CALL_NOTIF_ID, fallbackNb.build());
            }
        }

        if (Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(appCtx)) {
            showCallOverlayOnMainThread(appCtx, callId, callerName, callerPhone, isVideo, fullScreenIntent);
        }

        launchFullScreenCallActivity(appCtx, fullScreenPi, fullScreenIntent);
    }

    private static void showCallOverlayOnMainThread(
        final Context ctx,
        final String callId,
        final String callerName,
        final String callerPhone,
        final boolean isVideo,
        final Intent fullScreenIntent
    ) {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                if (!callId.equals(activeRingingCallId) || isCallHandled(callId)) return;
                if (Build.VERSION.SDK_INT >= 23 && !Settings.canDrawOverlays(ctx)) return;
                final WindowManager wm = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
                if (wm == null) return;

                dismissCallOverlayLocked(ctx);

                float dp = ctx.getResources().getDisplayMetrics().density;
                LinearLayout root = new LinearLayout(ctx);
                root.setOrientation(LinearLayout.VERTICAL);
                root.setGravity(Gravity.CENTER_HORIZONTAL);
                root.setBackground(new GradientDrawable(
                    GradientDrawable.Orientation.TOP_BOTTOM,
                    new int[]{Color.parseColor("#0A1931"), Color.parseColor("#091324"), Color.parseColor("#060D1A")}
                ));
                root.setPadding((int) (24 * dp), (int) (56 * dp), (int) (24 * dp), (int) (52 * dp));

                View topSpacer = new View(ctx);
                topSpacer.setLayoutParams(new LinearLayout.LayoutParams(1, 0, 1f));
                root.addView(topSpacer);

                TextView labelTv = new TextView(ctx);
                labelTv.setText(isVideo ? "Incoming Video Call" : "Incoming Voice Call");
                labelTv.setTextColor(Color.parseColor("#7DD3FC"));
                labelTv.setTextSize(13f);
                labelTv.setTypeface(Typeface.DEFAULT_BOLD);
                labelTv.setGravity(Gravity.CENTER);
                root.addView(labelTv);

                android.widget.FrameLayout avatarWrap = new android.widget.FrameLayout(ctx);
                int ringOuterSize = (int) (148 * dp);
                LinearLayout.LayoutParams wrapLp = new LinearLayout.LayoutParams(ringOuterSize, ringOuterSize);
                wrapLp.topMargin = (int) (24 * dp);
                wrapLp.gravity = Gravity.CENTER_HORIZONTAL;
                avatarWrap.setLayoutParams(wrapLp);

                View ringOuter = new View(ctx);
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
                View ringInner = new View(ctx);
                GradientDrawable ringInnerBg = new GradientDrawable();
                ringInnerBg.setShape(GradientDrawable.OVAL);
                ringInnerBg.setColor(Color.TRANSPARENT);
                ringInnerBg.setStroke((int) Math.max(1f, 1.5f * dp), Color.parseColor("#5938BDF8"));
                ringInner.setBackground(ringInnerBg);
                android.widget.FrameLayout.LayoutParams riLp = new android.widget.FrameLayout.LayoutParams(ringInnerSize, ringInnerSize);
                riLp.gravity = Gravity.CENTER;
                ringInner.setLayoutParams(riLp);
                avatarWrap.addView(ringInner);

                TextView avatar = new TextView(ctx);
                String trimmedName = callerName != null ? callerName.trim() : "";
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
                avatar.setText(initial);
                avatar.setTextColor(Color.WHITE);
                avatar.setTextSize(30f);
                avatar.setTypeface(Typeface.DEFAULT_BOLD);
                avatar.setGravity(Gravity.CENTER);
                GradientDrawable avBg = new GradientDrawable();
                avBg.setShape(GradientDrawable.OVAL);
                avBg.setColor(Color.parseColor("#5B4AF0"));
                avatar.setBackground(avBg);
                int avSize = (int) (96 * dp);
                android.widget.FrameLayout.LayoutParams avLp = new android.widget.FrameLayout.LayoutParams(avSize, avSize);
                avLp.gravity = Gravity.CENTER;
                avatar.setLayoutParams(avLp);
                avatarWrap.addView(avatar);
                root.addView(avatarWrap);

                TextView nameTv = new TextView(ctx);
                nameTv.setText(callerName != null ? callerName : "Incoming Call");
                nameTv.setTextColor(Color.WHITE);
                nameTv.setTextSize(28f);
                nameTv.setTypeface(Typeface.DEFAULT_BOLD);
                nameTv.setGravity(Gravity.CENTER);
                LinearLayout.LayoutParams nameLp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                );
                nameLp.topMargin = (int) (22 * dp);
                nameTv.setLayoutParams(nameLp);
                root.addView(nameTv);

                if (callerPhone != null && !callerPhone.isEmpty() && !callerPhone.equals(callerName)) {
                    TextView phoneTv = new TextView(ctx);
                    phoneTv.setText(callerPhone);
                    phoneTv.setTextColor(Color.parseColor("#94A3B8"));
                    phoneTv.setTextSize(14f);
                    phoneTv.setGravity(Gravity.CENTER);
                    LinearLayout.LayoutParams phLp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    );
                    phLp.topMargin = (int) (6 * dp);
                    phoneTv.setLayoutParams(phLp);
                    root.addView(phoneTv);
                }

                TextView statusTv = new TextView(ctx);
                statusTv.setText("Incoming call");
                statusTv.setTextColor(Color.parseColor("#E0F2FE"));
                statusTv.setTextSize(20f);
                statusTv.setTypeface(Typeface.MONOSPACE);
                statusTv.setGravity(Gravity.CENTER);
                LinearLayout.LayoutParams stLp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                );
                stLp.topMargin = (int) (14 * dp);
                statusTv.setLayoutParams(stLp);
                root.addView(statusTv);

                View botSpacer = new View(ctx);
                botSpacer.setLayoutParams(new LinearLayout.LayoutParams(1, 0, 1.35f));
                root.addView(botSpacer);

                LinearLayout btnRow = new LinearLayout(ctx);
                btnRow.setOrientation(LinearLayout.HORIZONTAL);
                btnRow.setGravity(Gravity.CENTER);
                btnRow.setLayoutParams(new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ));

                int btnCircleSize = (int) (72 * dp);
                LinearLayout rejectCol = new LinearLayout(ctx);
                rejectCol.setOrientation(LinearLayout.VERTICAL);
                rejectCol.setGravity(Gravity.CENTER);
                TextView declineCircle = new TextView(ctx);
                declineCircle.setText("✕");
                declineCircle.setTextColor(Color.WHITE);
                declineCircle.setTextSize(26f);
                declineCircle.setTypeface(Typeface.DEFAULT_BOLD);
                declineCircle.setGravity(Gravity.CENTER);
                GradientDrawable decBg = new GradientDrawable();
                decBg.setShape(GradientDrawable.OVAL);
                decBg.setColor(Color.parseColor("#E11D48"));
                declineCircle.setBackground(decBg);
                declineCircle.setLayoutParams(new LinearLayout.LayoutParams(btnCircleSize, btnCircleSize));
                rejectCol.addView(declineCircle);
                TextView declineLbl = new TextView(ctx);
                declineLbl.setText("Reject");
                declineLbl.setTextColor(Color.WHITE);
                declineLbl.setTextSize(14f);
                declineLbl.setTypeface(Typeface.DEFAULT_BOLD);
                LinearLayout.LayoutParams decLblLp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                );
                decLblLp.topMargin = (int) (10 * dp);
                declineLbl.setLayoutParams(decLblLp);
                rejectCol.addView(declineLbl);
                rejectCol.setOnClickListener(v -> {
                    markCallHandled(callId);
                    stopRinging(ctx);
                    IncomingCallActivity.dismissIfCallMatches(callId);
                    declineCallOnServer(ctx, callId);
                });
                btnRow.addView(rejectCol);

                View gap = new View(ctx);
                gap.setLayoutParams(new LinearLayout.LayoutParams((int) (88 * dp), 1));
                btnRow.addView(gap);

                LinearLayout acceptCol = new LinearLayout(ctx);
                acceptCol.setOrientation(LinearLayout.VERTICAL);
                acceptCol.setGravity(Gravity.CENTER);
                TextView acceptCircle = new TextView(ctx);
                acceptCircle.setText("✓");
                acceptCircle.setTextColor(Color.WHITE);
                acceptCircle.setTextSize(28f);
                acceptCircle.setTypeface(Typeface.DEFAULT_BOLD);
                acceptCircle.setGravity(Gravity.CENTER);
                GradientDrawable ansBg = new GradientDrawable();
                ansBg.setShape(GradientDrawable.OVAL);
                ansBg.setColor(Color.parseColor("#10B981"));
                acceptCircle.setBackground(ansBg);
                acceptCircle.setLayoutParams(new LinearLayout.LayoutParams(btnCircleSize, btnCircleSize));
                acceptCol.addView(acceptCircle);
                TextView acceptLbl = new TextView(ctx);
                acceptLbl.setText("Accept");
                acceptLbl.setTextColor(Color.WHITE);
                acceptLbl.setTextSize(14f);
                acceptLbl.setTypeface(Typeface.DEFAULT_BOLD);
                LinearLayout.LayoutParams ansLblLp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                );
                ansLblLp.topMargin = (int) (10 * dp);
                acceptLbl.setLayoutParams(ansLblLp);
                acceptCol.addView(acceptLbl);
                acceptCol.setOnClickListener(v -> {
                    markCallHandled(callId);
                    stopRinging(ctx);
                    IncomingCallActivity.dismissIfCallMatches(callId);
                    Intent main = new Intent(ctx, MainActivity.class);
                    main.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                    main.putExtra("incomingCallId", callId);
                    main.putExtra("autoAcceptCallId", callId);
                    int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
                    PendingIntent pi = PendingIntent.getActivity(ctx, 24, main, piFlags);
                    launchFullScreenCallActivity(ctx, pi, main);
                });
                btnRow.addView(acceptCol);

                root.addView(btnRow);

                int overlayType = Build.VERSION.SDK_INT >= 26
                    ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                    : WindowManager.LayoutParams.TYPE_PHONE;
                int overlayFlags =
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
                        | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                        | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                        | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;

                WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                    WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.MATCH_PARENT,
                    overlayType,
                    overlayFlags,
                    PixelFormat.OPAQUE
                );
                params.gravity = Gravity.FILL;
                if (Build.VERSION.SDK_INT >= 28) {
                    try {
                        WindowManager.LayoutParams.class.getField("layoutInDisplayCutoutMode").setInt(params, 1);
                    } catch (Throwable ignored) {}
                }

                wm.addView(root, params);
                activeCallOverlayView = root;
            } catch (Throwable ignored) {}
        });
    }

    private static void dismissCallOverlayLocked(Context ctx) {
        final View view = activeCallOverlayView;
        activeCallOverlayView = null;
        if (view != null && ctx != null) {
            try {
                WindowManager wm = (WindowManager) ctx.getApplicationContext().getSystemService(Context.WINDOW_SERVICE);
                if (wm != null) wm.removeViewImmediate(view);
            } catch (Throwable ignored) {}
        }
    }

    public static void dismissCallOverlay(final Context ctx) {
        if (activeCallOverlayView == null || ctx == null) return;
        new Handler(Looper.getMainLooper()).post(() -> dismissCallOverlayLocked(ctx));
    }

    private static void launchFullScreenCallActivity(Context ctx, PendingIntent pi, Intent fallbackIntent) {
        boolean canOverlay = Build.VERSION.SDK_INT < 29 || Settings.canDrawOverlays(ctx);
        boolean startedDirect = false;
        if (canOverlay && fallbackIntent != null) {
            try {
                ctx.startActivity(fallbackIntent);
                startedDirect = true;
            } catch (Throwable ignored) {}
        }
        if (!startedDirect) {
            if (Build.VERSION.SDK_INT >= 34 && pi != null) {
                try {
                    ActivityOptions opts = ActivityOptions.makeBasic();
                    ActivityOptions.class
                        .getMethod("setPendingIntentBackgroundActivityStartMode", int.class)
                        .invoke(opts, 1);
                    pi.send(ctx, 0, null, null, null, null, opts.toBundle());
                } catch (Throwable ignored) {}
            } else if (pi != null) {
                try { pi.send(); } catch (Throwable ignored) {}
            }
            if (fallbackIntent != null) {
                try { ctx.startActivity(fallbackIntent); } catch (Throwable ignored) {}
            }
        }
    }

    public static void handleCallEndedSignal(Context ctx, String callId) {
        markCallHandled(callId);
        stopRinging(ctx);
        IncomingCallActivity.dismissIfCallMatches(callId);
    }

    public static void showMessageNotification(Context ctx, Map<String, String> data) {
        if (MainActivity.isForegroundActive()) return;
        ensureChannels(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String title = safeStr(data.get("notificationTitle"));
        if (title.isEmpty()) title = safeStr(data.get("senderName"));
        if (title.isEmpty()) title = "Easy Call";
        String body = safeStr(data.get("notificationBody"));
        if (body.isEmpty()) body = "sent you a message";

        int seq = msgSeq = msgSeq >= 499 ? 400 : msgSeq + 1;
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        openIntent.putExtra("openTargetType", safeStr(data.get("openTargetType")));
        openIntent.putExtra("openTargetId", safeStr(data.get("openTargetId")));
        PendingIntent openPi = PendingIntent.getActivity(ctx, seq, openIntent, piFlags);

        Notification.Builder nb = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(ctx, CHANNEL_MESSAGES)
            : new Notification.Builder(ctx);
        nb.setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setCategory(Notification.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(openPi);
        nm.notify(seq, nb.build());
    }

    @SuppressWarnings("deprecation")
    private static void startRinging(final Context ctx) {
        stopRinging(ctx);
        try {
            Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            if (uri != null) {
                Ringtone rt = RingtoneManager.getRingtone(ctx, uri);
                if (rt != null) {
                    if (Build.VERSION.SDK_INT >= 28) rt.setLooping(true);
                    rt.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
                    synchronized (RING_LOCK) {
                        activeRingtone = rt;
                        rt.play();
                    }
                }
            }
            Vibrator vib = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
            if (vib != null && vib.hasVibrator()) {
                long[] pattern = new long[]{0L, 600L, 800L};
                synchronized (RING_LOCK) {
                    activeVibrator = vib;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        vib.vibrate(VibrationEffect.createWaveform(pattern, 0));
                    } else {
                        vib.vibrate(pattern, 0);
                    }
                }
            }
            new Handler(Looper.getMainLooper()).postDelayed(() -> stopRinging(ctx), 50000);
        } catch (Throwable ignored) {}
    }

    public static void stopRinging(Context ctx) {
        synchronized (RING_LOCK) {
            activeRingingCallId = null;
            if (activeRingtone != null) {
                try { activeRingtone.stop(); } catch (Throwable ignored) {}
                activeRingtone = null;
            }
            if (activeVibrator != null) {
                try { activeVibrator.cancel(); } catch (Throwable ignored) {}
                activeVibrator = null;
            }
        }
        dismissCallOverlay(ctx);
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(CALL_NOTIF_ID);
        } catch (Throwable ignored) {}
    }

    public static void declineCallOnServer(final Context ctx, final String callId) {
        if (callId == null || callId.trim().isEmpty()) return;
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                String serverUrl = prefs.getString("serverUrl", "").replaceAll("/+$", "");
                String token = prefs.getString("authToken", "");
                if (serverUrl.isEmpty() || token.isEmpty()) return;
                String enc = URLEncoder.encode(callId, "UTF-8").replace("+", "%20");
                URL url = new URL(serverUrl + "/api/calls/" + enc + "/decline");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setRequestProperty("X-Requested-With", "EasyCallClient");
                conn.setDoOutput(true);
                OutputStream os = conn.getOutputStream();
                os.write(new byte[0]);
                os.flush();
                conn.getResponseCode();
            } catch (Throwable ignored) {
            } finally {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Throwable ignored) {}
                }
            }
        }).start();
    }

    public static void uploadFcmTokenIfAuthenticated(final Context ctx, final String fcmToken) {
        if (fcmToken == null || fcmToken.trim().isEmpty()) return;
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                String serverUrl = prefs.getString("serverUrl", "").replaceAll("/+$", "");
                String token = prefs.getString("authToken", "");
                if (serverUrl.isEmpty() || token.isEmpty()) return;
                URL url = new URL(serverUrl + "/api/devices/token");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("X-Requested-With", "EasyCallClient");
                conn.setDoOutput(true);
                JSONObject payload = new JSONObject();
                payload.put("platform", "android");
                payload.put("token", fcmToken.trim());
                byte[] bytes = payload.toString().getBytes("UTF-8");
                conn.getOutputStream().write(bytes);
                conn.getResponseCode();
            } catch (Throwable ignored) {
            } finally {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Throwable ignored) {}
                }
            }
        }).start();
    }

    private static String safeStr(String s) {
        return s != null ? s.trim() : "";
    }
}
