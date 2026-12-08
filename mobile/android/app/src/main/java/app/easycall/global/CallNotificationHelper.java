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
                PowerManager.WakeLock wl = pm.newWakeLock(
                    PowerManager.SCREEN_BRIGHT_WAKE_LOCK
                        | PowerManager.ACQUIRE_CAUSES_WAKEUP
                        | PowerManager.ON_AFTER_RELEASE,
                    "easycall:fcm_call_wake"
                );
                wl.acquire(15000);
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

        launchFullScreenCallActivity(appCtx, fullScreenPi, fullScreenIntent);
    }

    private static void launchFullScreenCallActivity(Context ctx, PendingIntent pi, Intent fallbackIntent) {
        if (Build.VERSION.SDK_INT >= 34) {
            try {
                ActivityOptions opts = ActivityOptions.makeBasic();
                ActivityOptions.class
                    .getMethod("setPendingIntentBackgroundActivityStartMode", int.class)
                    .invoke(opts, 1);
                pi.send(ctx, 0, null, null, null, null, opts.toBundle());
                return;
            } catch (Throwable ignored) {}
        }
        try {
            ctx.startActivity(fallbackIntent);
        } catch (Throwable ignored) {
            try {
                pi.send();
            } catch (Throwable ignored2) {}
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
