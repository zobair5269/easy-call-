package app.easycall.global;

import android.Manifest;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int PERMISSION_REQUEST_CODE = 1001;
    private static final int CALL_PERM_ONBOARDING_CODE = 1003;

    private static volatile MainActivity activeInstance = null;
    private static volatile boolean foregroundActive = false;
    private static volatile String pendingAutoAcceptCallId = "";
    private static volatile String pendingNotificationTargetJson = "";

    private volatile boolean inCallAudioActive = false;
    private volatile boolean callSpeakerDesired = false;
    private volatile boolean callUserSpeakerOverride = false;
    private volatile boolean openFsiSettingsAfterNotifPrompt = false;
    private AudioDeviceCallback audioDeviceCallback = null;

    public static boolean isForegroundActive() {
        return foregroundActive;
    }

    public static void notifyFcmTokenUpdated(final String token) {
        final MainActivity inst = activeInstance;
        if (inst == null || inst.bridge == null || inst.bridge.getWebView() == null) return;
        inst.runOnUiThread(() -> {
            if (inst.bridge != null && inst.bridge.getWebView() != null) {
                inst.bridge.getWebView().evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('easycall:fcm-token', { detail: { token: '"
                        + token.replace("'", "") + "' } }))",
                    null
                );
            }
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        activeInstance = this;
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        handleCallLaunchIntent(getIntent());
        handleNotificationLaunchIntent(getIntent());
        CallNotificationHelper.ensureChannels(this);
        refreshFcmTokenAsync();
        registerAudioDeviceWatcher();
        requestRuntimePermissions();
    }

    @Override
    public void onStart() {
        super.onStart();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().addJavascriptInterface(new EasyCallNativeBridge(), "EasyCallNative");
            this.bridge.getWebView().setWebChromeClient(new WebChromeClient() {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    runOnUiThread(() -> request.grant(request.getResources()));
                }
            });
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        foregroundActive = true;
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().evaluateJavascript("window.dispatchEvent(new Event('easycall:resume'))", null);
        }
    }

    @Override
    public void onPause() {
        foregroundActive = false;
        try { CookieManager.getInstance().flush(); } catch (Throwable ignored) {}
        super.onPause();
    }

    @Override
    public void onStop() {
        foregroundActive = false;
        try { CookieManager.getInstance().flush(); } catch (Throwable ignored) {}
        super.onStop();
    }

    @Override
    public void onDestroy() {
        foregroundActive = false;
        if (activeInstance == this) activeInstance = null;
        unregisterAudioDeviceWatcher();
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleCallLaunchIntent(intent);
        handleNotificationLaunchIntent(intent);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().evaluateJavascript("window.dispatchEvent(new Event('easycall:resume'))", null);
        }
    }

    private void refreshFcmTokenAsync() {
        try {
            FirebaseMessaging.getInstance().getToken().addOnSuccessListener(tok -> {
                if (tok != null && !tok.trim().isEmpty()) {
                    String clean = tok.trim();
                    getSharedPreferences(CallNotificationHelper.PREFS_NAME, MODE_PRIVATE)
                        .edit()
                        .putString("fcmToken", clean)
                        .apply();
                    CallNotificationHelper.uploadFcmTokenIfAuthenticated(this, clean);
                    notifyFcmTokenUpdated(clean);
                }
            });
        } catch (Throwable ignored) {}
    }

    private void handleCallLaunchIntent(Intent intent) {
        if (intent == null) return;
        String acceptId = intent.getStringExtra("autoAcceptCallId");
        if (acceptId != null && !acceptId.trim().isEmpty()) {
            pendingAutoAcceptCallId = acceptId.trim();
            CallNotificationHelper.markCallHandled(pendingAutoAcceptCallId);
            CallNotificationHelper.stopRinging(this);
            try {
                if (Build.VERSION.SDK_INT >= 26) {
                    KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
                    if (km != null) km.requestDismissKeyguard(this, null);
                }
            } catch (Throwable ignored) {}
            if (this.bridge != null && this.bridge.getWebView() != null) {
                try {
                    JSONObject detail = new JSONObject();
                    detail.put("action", "accept");
                    detail.put("callId", pendingAutoAcceptCallId);
                    this.bridge.getWebView().evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('easycall:native-action', { detail: " + detail.toString() + " }))",
                        null
                    );
                } catch (Throwable ignored) {}
            }
        }
    }

    private void handleNotificationLaunchIntent(Intent intent) {
        if (intent == null) return;
        try {
            String targetType = intent.getStringExtra("openTargetType");
            String targetId = intent.getStringExtra("openTargetId");
            if (targetType != null && !targetType.trim().isEmpty()) {
                JSONObject obj = new JSONObject();
                obj.put("targetType", targetType.trim());
                obj.put("targetId", targetId != null ? targetId.trim() : "");
                pendingNotificationTargetJson = obj.toString();
            }
        } catch (Throwable ignored) {}
    }

    private void requestRuntimePermissions() {
        List<String> needed = new ArrayList<>();
        String[] basePerms = new String[] {
            Manifest.permission.CAMERA,
            Manifest.permission.RECORD_AUDIO
        };
        for (String p : basePerms) {
            if (ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) {
                needed.add(p);
            }
        }
        if (Build.VERSION.SDK_INT >= 31 && ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.BLUETOOTH_CONNECT);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), PERMISSION_REQUEST_CODE);
        }
    }

    private void openOemAutostartOrDetails() {
        Intent[] candidates = new Intent[] {
            new Intent().setComponent(new android.content.ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")),
            new Intent().setComponent(new android.content.ComponentName("com.miui.securitycenter", "com.miui.permcenter.permissions.PermissionsEditorActivity")).putExtra("extra_pkgname", getPackageName()),
            new Intent().setComponent(new android.content.ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity")),
            new Intent().setComponent(new android.content.ComponentName("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity")),
            new Intent().setComponent(new android.content.ComponentName("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity")),
            new Intent().setComponent(new android.content.ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity")),
            new Intent().setComponent(new android.content.ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity")),
            new Intent().setComponent(new android.content.ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity")),
            new Intent().setComponent(new android.content.ComponentName("com.transsion.phonemaster", "com.itel.autobootmanager.activity.AutoBootMgrActivity"))
        };
        for (Intent cand : candidates) {
            try {
                if (getPackageManager().resolveActivity(cand, PackageManager.MATCH_DEFAULT_ONLY) != null) {
                    cand.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(cand);
                    return;
                }
            } catch (Throwable ignored) {}
        }
        try {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
        } catch (Throwable ignored) {}
    }

    private void openMissingNotificationOrFsiSettings() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= 24 && nm != null && !nm.areNotificationsEnabled()) {
                Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                i.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                startActivity(i);
                return;
            }
            if (Build.VERSION.SDK_INT >= 34 && nm != null && !nm.canUseFullScreenIntent()) {
                Intent i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getPackageName()));
                startActivity(i);
                return;
            }
            if (Build.VERSION.SDK_INT >= 23 && !Settings.canDrawOverlays(this)) {
                Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()));
                startActivity(i);
                return;
            }
            if (Build.VERSION.SDK_INT >= 23) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
                    Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()));
                    startActivity(i);
                    return;
                }
            }
            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('easycall:permissions-updated'))",
                    null
                );
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == CALL_PERM_ONBOARDING_CODE && openFsiSettingsAfterNotifPrompt) {
            openFsiSettingsAfterNotifPrompt = false;
            openMissingNotificationOrFsiSettings();
        }
        if ((requestCode == PERMISSION_REQUEST_CODE || requestCode == CALL_PERM_ONBOARDING_CODE)
                && this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('easycall:permissions-updated'))",
                null
            );
        }
    }

    private void registerAudioDeviceWatcher() {
        if (Build.VERSION.SDK_INT < 23 || audioDeviceCallback != null) return;
        AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return;
        audioDeviceCallback = new AudioDeviceCallback() {
            @Override
            public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
                if (inCallAudioActive) new Handler(Looper.getMainLooper()).post(() -> applyCallAudioRouting(false));
            }
            @Override
            public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
                if (inCallAudioActive) new Handler(Looper.getMainLooper()).post(() -> applyCallAudioRouting(false));
            }
        };
        am.registerAudioDeviceCallback(audioDeviceCallback, new Handler(Looper.getMainLooper()));
    }

    private void unregisterAudioDeviceWatcher() {
        if (Build.VERSION.SDK_INT < 23 || audioDeviceCallback == null) return;
        AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (am != null) am.unregisterAudioDeviceCallback(audioDeviceCallback);
        audioDeviceCallback = null;
    }

    private void notifyWebAudioRoute(final boolean speakerActive, final String routeName) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final String safeRoute = routeName != null ? routeName : "earpiece";
        runOnUiThread(() -> {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('easycall:audio-route', { detail: { speakerOn: "
                        + (speakerActive ? "true" : "false")
                        + ", route: '" + safeRoute + "' } }))",
                    null
                );
            }
        });
    }

    @SuppressWarnings("deprecation")
    private void applyCallAudioRouting(boolean explicitUserToggle) {
        AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return;
        if (!inCallAudioActive) {
            if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice();
            try { am.stopBluetoothSco(); am.setBluetoothScoOn(false); } catch (Throwable ignored) {}
            am.setSpeakerphoneOn(false);
            am.setMode(AudioManager.MODE_NORMAL);
            am.abandonAudioFocus(null);
            notifyWebAudioRoute(false, "earpiece");
            return;
        }

        am.requestAudioFocus(null, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
        am.setMode(AudioManager.MODE_IN_COMMUNICATION);

        if (Build.VERSION.SDK_INT >= 31) {
            List<AudioDeviceInfo> devices = am.getAvailableCommunicationDevices();
            AudioDeviceInfo speakerDev = null, btDev = null, wiredDev = null, earpieceDev = null;
            for (AudioDeviceInfo d : devices) {
                int t = d.getType();
                if (t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER && speakerDev == null) speakerDev = d;
                else if ((t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t == AudioDeviceInfo.TYPE_BLE_HEADSET) && btDev == null) btDev = d;
                else if ((t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_USB_HEADSET) && wiredDev == null) wiredDev = d;
                else if (t == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE && earpieceDev == null) earpieceDev = d;
            }
            AudioDeviceInfo chosen = null;
            String route = "earpiece";
            boolean actualSpeaker = false;

            if (explicitUserToggle) {
                if (callSpeakerDesired && speakerDev != null) { chosen = speakerDev; route = "speaker"; actualSpeaker = true; }
                else if (btDev != null) { chosen = btDev; route = "bluetooth"; }
                else if (wiredDev != null) { chosen = wiredDev; route = "wired"; }
                else if (earpieceDev != null) { chosen = earpieceDev; route = "earpiece"; }
            } else if (!callUserSpeakerOverride && (btDev != null || wiredDev != null)) {
                chosen = btDev != null ? btDev : wiredDev;
                route = btDev != null ? "bluetooth" : "wired";
                callSpeakerDesired = false;
            } else if (callSpeakerDesired && speakerDev != null) {
                chosen = speakerDev; route = "speaker"; actualSpeaker = true;
            } else if (btDev != null) { chosen = btDev; route = "bluetooth"; }
            else if (wiredDev != null) { chosen = wiredDev; route = "wired"; }
            else if (earpieceDev != null) { chosen = earpieceDev; route = "earpiece"; }

            if (chosen != null) {
                am.setCommunicationDevice(chosen);
                am.setSpeakerphoneOn(actualSpeaker);
                notifyWebAudioRoute(actualSpeaker, route);
                return;
            }
        }

        boolean hasBt = false, hasWired = false;
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            int t = d.getType();
            if (t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) hasBt = true;
            else if (t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_USB_HEADSET) hasWired = true;
        }
        if (!explicitUserToggle && !callUserSpeakerOverride && (hasBt || hasWired)) callSpeakerDesired = false;
        if (callSpeakerDesired) {
            try { am.stopBluetoothSco(); am.setBluetoothScoOn(false); } catch (Throwable ignored) {}
            am.setSpeakerphoneOn(true);
            notifyWebAudioRoute(true, "speaker");
        } else if (hasBt) {
            am.setSpeakerphoneOn(false);
            try { am.startBluetoothSco(); am.setBluetoothScoOn(true); } catch (Throwable ignored) {}
            notifyWebAudioRoute(false, "bluetooth");
        } else {
            try { am.stopBluetoothSco(); am.setBluetoothScoOn(false); } catch (Throwable ignored) {}
            am.setSpeakerphoneOn(false);
            notifyWebAudioRoute(false, hasWired ? "wired" : "earpiece");
        }
    }

    private static String sanitizeHistoryKey(String phoneKey) {
        if (phoneKey == null) return "";
        String digits = phoneKey.trim().replaceAll("[^0-9+]", "");
        return digits.isEmpty() ? "" : ("hist_" + digits);
    }

    private boolean writeDurableStoreFile(String fileName, String content) {
        if (fileName == null || fileName.isEmpty() || content == null) return false;
        try {
            File target = new File(getFilesDir(), fileName);
            File tmp = new File(getFilesDir(), fileName + ".tmp");
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                fos.write(content.getBytes(StandardCharsets.UTF_8));
                fos.getFD().sync();
            }
            if (!tmp.renameTo(target)) {
                try (FileOutputStream fos = new FileOutputStream(target)) {
                    fos.write(content.getBytes(StandardCharsets.UTF_8));
                    fos.getFD().sync();
                }
                try { tmp.delete(); } catch (Throwable ignored) {}
            }
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private String readDurableStoreFile(String fileName) {
        if (fileName == null || fileName.isEmpty()) return "";
        try {
            File target = new File(getFilesDir(), fileName);
            if (!target.exists() || !target.isFile()) return "";
            try (FileInputStream fis = new FileInputStream(target);
                 ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = fis.read(buf)) != -1) {
                    bos.write(buf, 0, n);
                }
                return new String(bos.toByteArray(), StandardCharsets.UTF_8);
            }
        } catch (Throwable ignored) {
            return "";
        }
    }

    private void deleteDurableStoreFile(String fileName) {
        if (fileName == null || fileName.isEmpty()) return;
        try {
            File target = new File(getFilesDir(), fileName);
            if (target.exists()) target.delete();
        } catch (Throwable ignored) {}
    }

    private class EasyCallNativeBridge {
        @JavascriptInterface
        public void setSessionAuth(String serverUrl, String token, String userId) {
            SharedPreferences prefs = getSharedPreferences(CallNotificationHelper.PREFS_NAME, MODE_PRIVATE);
            SharedPreferences.Editor editor = prefs.edit();
            if (serverUrl != null && !serverUrl.trim().isEmpty()) {
                editor.putString("serverUrl", serverUrl.trim());
            }
            if (token != null && !token.trim().isEmpty()) {
                editor.putString("authToken", token.trim());
            }
            if (userId != null && !userId.trim().isEmpty()) {
                editor.putString("userId", userId.trim());
            }
            editor.commit();
            try { CookieManager.getInstance().flush(); } catch (Throwable ignored) {}
            String fcmTok = prefs.getString("fcmToken", "");
            if (fcmTok != null && !fcmTok.trim().isEmpty()) {
                CallNotificationHelper.uploadFcmTokenIfAuthenticated(MainActivity.this, fcmTok);
            }
        }

        @JavascriptInterface
        public String getSessionAuth() {
            return getSharedPreferences(CallNotificationHelper.PREFS_NAME, MODE_PRIVATE).getString("authToken", "");
        }

        @JavascriptInterface
        public void clearSessionAuth() {
            getSharedPreferences(CallNotificationHelper.PREFS_NAME, MODE_PRIVATE)
                .edit().remove("authToken").remove("userId").commit();
            try { CookieManager.getInstance().flush(); } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public void saveSelfProfile(String json) {
            try {
                if (json == null || json.trim().isEmpty()) return;
                writeDurableStoreFile("easycall_self_profile_v1.json", json);
                SharedPreferences prefs = getSharedPreferences("easycall_history_store", MODE_PRIVATE);
                prefs.edit().putString("self_profile_v1", json).commit();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public String getSelfProfile() {
            try {
                String fromFile = readDurableStoreFile("easycall_self_profile_v1.json");
                if (fromFile != null && !fromFile.trim().isEmpty()) return fromFile;
                SharedPreferences prefs = getSharedPreferences("easycall_history_store", MODE_PRIVATE);
                String val = prefs.getString("self_profile_v1", "");
                return val != null ? val : "";
            } catch (Throwable ignored) {
                return "";
            }
        }

        @JavascriptInterface
        public void clearSelfProfile() {
            try {
                deleteDurableStoreFile("easycall_self_profile_v1.json");
                SharedPreferences prefs = getSharedPreferences("easycall_history_store", MODE_PRIVATE);
                prefs.edit().remove("self_profile_v1").commit();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public void saveHistorySnapshot(String phoneKey, String json) {
            try {
                String safeKey = sanitizeHistoryKey(phoneKey);
                if (safeKey.isEmpty() || json == null) return;
                boolean wroteFile = writeDurableStoreFile("easycall_" + safeKey + ".json", json);
                SharedPreferences prefs = getSharedPreferences("easycall_history_store", MODE_PRIVATE);
                if (!wroteFile || json.length() <= 250000) {
                    prefs.edit().putString(safeKey, json).commit();
                } else {
                    prefs.edit().remove(safeKey).commit();
                }
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public String getHistorySnapshot(String phoneKey) {
            try {
                String safeKey = sanitizeHistoryKey(phoneKey);
                if (safeKey.isEmpty()) return "";
                String fromFile = readDurableStoreFile("easycall_" + safeKey + ".json");
                if (fromFile != null && !fromFile.trim().isEmpty()) return fromFile;
                SharedPreferences prefs = getSharedPreferences("easycall_history_store", MODE_PRIVATE);
                String val = prefs.getString(safeKey, "");
                return val != null ? val : "";
            } catch (Throwable ignored) {
                return "";
            }
        }

        @JavascriptInterface
        public void clearHistorySnapshot(String phoneKey) {
            try {
                String safeKey = sanitizeHistoryKey(phoneKey);
                if (safeKey.isEmpty()) return;
                deleteDurableStoreFile("easycall_" + safeKey + ".json");
                SharedPreferences prefs = getSharedPreferences("easycall_history_store", MODE_PRIVATE);
                prefs.edit().remove(safeKey).commit();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public void setNotificationPrefsJson(String json) {
            try {
                getSharedPreferences(CallNotificationHelper.PREFS_NAME, MODE_PRIVATE)
                    .edit()
                    .putString("notifPrefsJson", json != null ? json : "")
                    .commit();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public void setRingtone(String ringtoneId) {
            try {
                getSharedPreferences(CallNotificationHelper.PREFS_NAME, MODE_PRIVATE)
                    .edit()
                    .putString("ringtoneId", ringtoneId != null ? ringtoneId.trim() : "imo_velvet")
                    .commit();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public String getFcmToken() {
            return getSharedPreferences(CallNotificationHelper.PREFS_NAME, MODE_PRIVATE).getString("fcmToken", "");
        }

        @JavascriptInterface
        public String consumePendingAcceptCallId() {
            String v = pendingAutoAcceptCallId;
            pendingAutoAcceptCallId = "";
            return v != null ? v : "";
        }

        @JavascriptInterface
        public String consumePendingNotificationTarget() {
            String v = pendingNotificationTargetJson;
            pendingNotificationTargetJson = "";
            return v != null ? v : "";
        }

        @JavascriptInterface
        public void stopRinging() {
            CallNotificationHelper.stopRinging(MainActivity.this);
        }

        @JavascriptInterface
        public void setCallAudioMode(boolean inCall, boolean speakerOn) {
            runOnUiThread(() -> {
                inCallAudioActive = inCall;
                callSpeakerDesired = speakerOn;
                if (!inCall) callUserSpeakerOverride = false;
                applyCallAudioRouting(false);
                if (inCall) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface
        public void setSpeakerphone(boolean speakerOn) {
            runOnUiThread(() -> {
                callSpeakerDesired = speakerOn;
                callUserSpeakerOverride = true;
                applyCallAudioRouting(true);
            });
        }

        @JavascriptInterface
        public String getCallDisplayStatusJson() {
            try {
                boolean canOverlay = Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(MainActivity.this);
                boolean canFullScreen = true;
                boolean notifEnabled = true;
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    if (Build.VERSION.SDK_INT >= 24) notifEnabled = nm.areNotificationsEnabled();
                    if (Build.VERSION.SDK_INT >= 34) canFullScreen = nm.canUseFullScreenIntent();
                }
                boolean ignoringBattery = true;
                if (Build.VERSION.SDK_INT >= 23) {
                    PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                    if (pm != null) ignoringBattery = pm.isIgnoringBatteryOptimizations(getPackageName());
                }
                JSONObject obj = new JSONObject();
                obj.put("nativeVersion", 2);
                obj.put("manufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "");
                obj.put("canDrawOverlays", canOverlay);
                obj.put("canUseFullScreenIntent", canFullScreen);
                obj.put("ignoringBatteryOptimizations", ignoringBattery);
                obj.put("notificationsEnabled", notifEnabled);
                return obj.toString();
            } catch (Throwable ignored) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void requestIncomingCallPermissions() {
            runOnUiThread(() -> {
                List<String> needed = new ArrayList<>();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                        && ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.POST_NOTIFICATIONS);
                }
                if (!needed.isEmpty()) {
                    openFsiSettingsAfterNotifPrompt = true;
                    ActivityCompat.requestPermissions(MainActivity.this, needed.toArray(new String[0]), CALL_PERM_ONBOARDING_CODE);
                    return;
                }
                openMissingNotificationOrFsiSettings();
            });
        }

        @JavascriptInterface
        public void openCallDisplayPermissions() {
            runOnUiThread(() -> openMissingNotificationOrFsiSettings());
        }

        @JavascriptInterface
        public void openCallDisplayPermission(String kind) {
            runOnUiThread(() -> {
                String target = kind != null ? kind.trim().toLowerCase() : "";
                try {
                    if ("fullscreen".equals(target) && Build.VERSION.SDK_INT >= 34) {
                        startActivity(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getPackageName())));
                    } else if ("notifications".equals(target) && Build.VERSION.SDK_INT >= 26) {
                        Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                        i.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                        startActivity(i);
                    } else if ("overlay".equals(target) && Build.VERSION.SDK_INT >= 23) {
                        startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
                    } else if ("battery".equals(target) && Build.VERSION.SDK_INT >= 23) {
                        startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
                    } else if ("autostart".equals(target)) {
                        openOemAutostartOrDetails();
                    } else {
                        openMissingNotificationOrFsiSettings();
                    }
                } catch (Throwable ignored) {}
            });
        }
    }
}
