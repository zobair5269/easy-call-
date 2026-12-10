import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { prepareApkIndexHtml } from './apkRepackager.ts';

const execFileAsync = promisify(execFile);

export interface ApkBuildConfig {
  appName: string;
  applicationId: string;
  versionName: string;
  versionCode: number;
  serverUrl: string;
}

export interface ApkToolchain {
  available: boolean;
  hasJava: boolean;
  hasKeytool: boolean;
  sdkRoot: string | null;
  aapt2Path: string | null;
  d8Path: string | null;
  zipalignPath: string | null;
  apksignerPath: string | null;
  androidJarPath: string | null;
}

async function resolveBinary(name: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('which', [name]);
    const p = stdout.trim();
    return p && fs.existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

function findSdkRoot(): string | null {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    '/opt/android-sdk',
    '/usr/local/android-sdk',
  ].filter((x): x is string => Boolean(x && x.trim()));

  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

function findLatestSubdir(parent: string): string | null {
  if (!fs.existsSync(parent)) return null;
  const entries = fs
    .readdirSync(parent, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  return entries.length > 0 ? path.join(parent, entries[0]) : null;
}

export async function detectApkToolchain(): Promise<ApkToolchain> {
  const [javacPath, keytoolPath] = await Promise.all([
    resolveBinary('javac'),
    resolveBinary('keytool'),
  ]);
  const sdkRoot = findSdkRoot();

  let aapt2Path: string | null = null;
  let d8Path: string | null = null;
  let zipalignPath: string | null = null;
  let apksignerPath: string | null = null;
  let androidJarPath: string | null = null;

  if (sdkRoot) {
    const buildToolsDir = findLatestSubdir(path.join(sdkRoot, 'build-tools'));
    if (buildToolsDir) {
      const a2 = path.join(buildToolsDir, 'aapt2');
      const d8 = path.join(buildToolsDir, 'd8');
      const za = path.join(buildToolsDir, 'zipalign');
      const as = path.join(buildToolsDir, 'apksigner');
      if (fs.existsSync(a2)) aapt2Path = a2;
      if (fs.existsSync(d8)) d8Path = d8;
      if (fs.existsSync(za)) zipalignPath = za;
      if (fs.existsSync(as)) apksignerPath = as;
    }
    const platformDir = findLatestSubdir(path.join(sdkRoot, 'platforms'));
    if (platformDir) {
      const jar = path.join(platformDir, 'android.jar');
      if (fs.existsSync(jar)) androidJarPath = jar;
    }
  }

  const available = Boolean(
    javacPath &&
      keytoolPath &&
      aapt2Path &&
      d8Path &&
      zipalignPath &&
      apksignerPath &&
      androidJarPath
  );

  return {
    available,
    hasJava: Boolean(javacPath),
    hasKeytool: Boolean(keytoolPath),
    sdkRoot,
    aapt2Path,
    d8Path,
    zipalignPath,
    apksignerPath,
    androidJarPath,
  };
}

function sanitizeXmlText(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeJavaString(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function collectClassFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectClassFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.class')) {
      out.push(full);
    }
  }
  return out;
}

function copyDistForApk(srcDir: string, destDir: string) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const name = entry.name;
    // Exclude user upload screenshots or unused legacy hero assets or SW files
    if (
      name === 'aistudio' ||
      name.startsWith('welcome_connection_') ||
      name === 'sw.js' ||
      name === 'registerSW.js' ||
      name === 'easycall-sw-ext.js' ||
      name.startsWith('workbox-')
    ) {
      continue;
    }
    const srcPath = path.join(srcDir, name);
    const destPath = path.join(destDir, name);
    if (entry.isDirectory()) {
      copyDistForApk(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

async function ensureSigningKeystore(buildsDir: string): Promise<{ keystorePath: string; pass: string }> {
  const keystorePath = path.join(buildsDir, 'easycall-signing.jks');
  const passFile = path.join(buildsDir, '.ks-secret');

  let pass = '';
  if (fs.existsSync(passFile)) {
    pass = fs.readFileSync(passFile, 'utf8').trim();
  }
  if (!pass) {
    pass = crypto.randomBytes(18).toString('hex');
    fs.writeFileSync(passFile, pass, { mode: 0o600 });
  }

  if (!fs.existsSync(keystorePath)) {
    await execFileAsync('keytool', [
      '-genkeypair',
      '-v',
      '-keystore',
      keystorePath,
      '-alias',
      'easycall',
      '-keyalg',
      'RSA',
      '-keysize',
      '2048',
      '-validity',
      '10000',
      '-storepass',
      pass,
      '-keypass',
      pass,
      '-dname',
      'CN=EASY CALL, OU=Mobile, O=EASY CALL, L=Global, ST=Global, C=US',
    ]);
  }

  return { keystorePath, pass };
}

export async function compileDirectAndroidApk(
  cfg: ApkBuildConfig,
  rootDir: string,
  buildsDir: string,
  outputApkPath: string
): Promise<{ sizeBytes: number }> {
  const tc = await detectApkToolchain();
  if (!tc.available || !tc.aapt2Path || !tc.d8Path || !tc.zipalignPath || !tc.apksignerPath || !tc.androidJarPath) {
    throw new Error('Android SDK build tools or Java JDK are not available in this environment.');
  }

  const distDir = path.join(rootDir, 'dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('Production web bundle (dist/index.html) not found.');
  }

  const targetUrl = (cfg.serverUrl || '').trim().replace(/\/+$/, '');
  let serverHost = '';
  try {
    if (targetUrl) serverHost = new URL(targetUrl).hostname;
  } catch {
    serverHost = '';
  }

  const workDir = path.join(buildsDir, '_apk_work');
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });

  try {
    const resDir = path.join(workDir, 'res');
    const assetsDir = path.join(workDir, 'assets');
    const wwwDir = path.join(assetsDir, 'www');
    const valuesDir = path.join(resDir, 'values');
    const rawResDir = path.join(resDir, 'raw');
    const mipmapDir = path.join(resDir, 'mipmap-xxxhdpi');
    const mipmapXxhdpiDir = path.join(resDir, 'mipmap-xxhdpi');
    const mipmapXhdpiDir = path.join(resDir, 'mipmap-xhdpi');
    const mipmapHdpiDir = path.join(resDir, 'mipmap-hdpi');
    const pkgRelPath = cfg.applicationId.replace(/\./g, '/');
    const srcDir = path.join(workDir, 'src', pkgRelPath);
    const genDir = path.join(workDir, 'gen');
    const classesDir = path.join(workDir, 'classes');
    const dexDir = path.join(workDir, 'dex');

    fs.mkdirSync(valuesDir, { recursive: true });
    fs.mkdirSync(rawResDir, { recursive: true });
    fs.mkdirSync(mipmapDir, { recursive: true });
    fs.mkdirSync(mipmapXxhdpiDir, { recursive: true });
    fs.mkdirSync(mipmapXhdpiDir, { recursive: true });
    fs.mkdirSync(mipmapHdpiDir, { recursive: true });
    fs.mkdirSync(wwwDir, { recursive: true });
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(genDir, { recursive: true });
    fs.mkdirSync(classesDir, { recursive: true });
    fs.mkdirSync(dexDir, { recursive: true });

    // 1. Copy official Easy Call logo into all mipmap densities & custom ringtone into res/raw
    const icon512 = path.join(rootDir, 'public', 'pwa-512x512.png');
    const icon192 = path.join(rootDir, 'public', 'pwa-192x192.png');
    const hiResIcon = fs.existsSync(icon512) ? icon512 : icon192;
    const medResIcon = fs.existsSync(icon192) ? icon192 : icon512;
    if (fs.existsSync(hiResIcon)) {
      fs.copyFileSync(hiResIcon, path.join(mipmapDir, 'ic_launcher.png'));
      fs.copyFileSync(hiResIcon, path.join(mipmapXxhdpiDir, 'ic_launcher.png'));
    }
    if (fs.existsSync(medResIcon)) {
      fs.copyFileSync(medResIcon, path.join(mipmapXhdpiDir, 'ic_launcher.png'));
      fs.copyFileSync(medResIcon, path.join(mipmapHdpiDir, 'ic_launcher.png'));
    }
    const customRingtoneWav = path.join(rootDir, 'public', 'easycall-ringtone.wav');
    if (fs.existsSync(customRingtoneWav)) {
      fs.copyFileSync(customRingtoneWav, path.join(rawResDir, 'easycall_ringtone.wav'));
    }
    const customTungWav = path.join(rootDir, 'public', 'easycall-tung.wav');
    if (fs.existsSync(customTungWav)) {
      fs.copyFileSync(customTungWav, path.join(rawResDir, 'easycall_tung.wav'));
    }
    const ringtoneVariants = [
      'imo_velvet',
      'sunset_kalimba',
      'midnight_love',
      'crystal_dew',
      'golden_heart',
    ];
    for (const variant of ringtoneVariants) {
      const srcWav = path.join(rootDir, 'public', 'ringtones', `${variant}.wav`);
      if (fs.existsSync(srcWav)) {
        fs.copyFileSync(srcWav, path.join(rawResDir, `ringtone_${variant}.wav`));
      }
    }

    // 2. Copy compiled dist/ web app directly into APK assets/www/
    copyDistForApk(distDir, wwwDir);
    const wwwIndexPath = path.join(wwwDir, 'index.html');
    if (fs.existsSync(wwwIndexPath)) {
      const preparedHtml = prepareApkIndexHtml(fs.readFileSync(wwwIndexPath, 'utf8'), distDir);
      fs.writeFileSync(wwwIndexPath, preparedHtml, 'utf8');
    }
    fs.writeFileSync(
      path.join(wwwDir, 'easycall-config.json'),
      JSON.stringify({ serverUrl: targetUrl }),
      'utf8'
    );

    // 3. Write strings.xml
    fs.writeFileSync(
      path.join(valuesDir, 'strings.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${sanitizeXmlText(cfg.appName)}</string>
</resources>
`,
      'utf8'
    );

    // 4. Write AndroidManifest.xml
    const manifestPath = path.join(workDir, 'AndroidManifest.xml');
    fs.writeFileSync(
      manifestPath,
      `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="${sanitizeXmlText(cfg.applicationId)}"
    android:versionCode="${cfg.versionCode}"
    android:versionName="${sanitizeXmlText(cfg.versionName)}">

    <uses-sdk android:minSdkVersion="24" android:targetSdkVersion="33" />

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.VIBRATE" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.DISABLE_KEYGUARD" />
    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_PHONE_CALL" />
    <uses-permission android:name="android.permission.MANAGE_OWN_CALLS" />
    <uses-permission android:name="android.permission.USE_FULL_SCREEN_INTENT" />
    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.READ_CONTACTS" />

    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.microphone" android:required="false" />

    <application
        android:allowBackup="false"
        android:hardwareAccelerated="true"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@android:style/Theme.DeviceDefault.Light.NoActionBar"
        android:usesCleartextTraffic="false">

        <activity
            android:name="${sanitizeXmlText(cfg.applicationId)}.MainActivity"
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode"
            android:exported="true"
            android:launchMode="singleTask"
            android:showWhenLocked="true"
            android:turnScreenOn="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <activity
            android:name="${sanitizeXmlText(cfg.applicationId)}.IncomingCallActivity"
            android:exported="false"
            android:launchMode="singleTop"
            android:excludeFromRecents="true"
            android:showWhenLocked="true"
            android:turnScreenOn="true"
            android:showForAllUsers="true"
            android:screenOrientation="portrait"
            android:theme="@android:style/Theme.DeviceDefault.NoActionBar" />

        <service
            android:name="${sanitizeXmlText(cfg.applicationId)}.EasyCallService"
            android:enabled="true"
            android:exported="false"
            android:stopWithTask="false"
            android:foregroundServiceType="phoneCall|dataSync" />

        <service
            android:name="${sanitizeXmlText(cfg.applicationId)}.EasyCallConnectionService"
            android:permission="android.permission.BIND_TELECOM_CONNECTION_SERVICE"
            android:exported="true">
            <intent-filter>
                <action android:name="android.telecom.ConnectionService" />
            </intent-filter>
        </service>

        <receiver
            android:name="${sanitizeXmlText(cfg.applicationId)}.BootReceiver"
            android:enabled="true"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.QUICKBOOT_POWERON" />
                <action android:name="com.htc.intent.action.QUICKBOOT_POWERON" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>
    </application>
</manifest>
`,
      'utf8'
    );

    // 5. Write EasyCallService.java (background SSE listener + call/message notifications)
    const servicePath = path.join(srcDir, 'EasyCallService.java');
    fs.writeFileSync(
      servicePath,
      `package ${cfg.applicationId};

import android.app.ActivityOptions;
import android.app.AlarmManager;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;
import org.json.JSONObject;

public class EasyCallService extends Service {
    public static final String PREFS_NAME = "easycall_prefs";
    public static final String ACTION_START = "app.easycall.action.START";
    public static final String ACTION_STOP_RING = "app.easycall.action.STOP_RING";
    public static final String ACTION_DECLINE_CALL = "app.easycall.action.DECLINE_CALL";
    public static final String ACTION_WATCHDOG_PING = "app.easycall.action.WATCHDOG_PING";
    public static final String ACTION_PUSH_DATA = "app.easycall.action.PUSH_DATA";
    public static final String EXTRA_CALL_ID = "call_id";
    public static final String EXTRA_PUSH_JSON = "push_json";

    private static final String CHANNEL_BG = "easycall_bg_sync";
    private static final String CHANNEL_MSG = "easycall_messages_v2";
    private static final String CHANNEL_MSG_ALERTS = "easycall_msg_alerts_v3";
    private static final String CHANNEL_GROUP_ALERTS = "easycall_group_alerts_v2";
    private static final String CHANNEL_SECURITY_ALERTS = "easycall_security_alerts_v1";
    private static final String CHANNEL_ACCOUNT_ALERTS = "easycall_account_alerts_v1";
    private static final String CHANNEL_MISSED_CALLS = "easycall_missed_calls_v2";
    private static final String CHANNEL_SILENT_ALERTS = "easycall_silent_alerts_v1";
    private static final String CHANNEL_CALL = "easycall_incoming_calls_v3";
    private static final String TELECOM_ACCOUNT_ID = "easycall_self_managed";
    private static final int FG_NOTIF_ID = 101;
    private static final int CALL_NOTIF_ID = 202;

    public static volatile boolean isAppForeground = false;
    private static final Object RING_LOCK = new Object();
    private static volatile long ringGeneration = 0L;
    private static volatile MediaPlayer activeMediaPlayer = null;
    private static volatile Ringtone activeRingtone = null;
    private static volatile Vibrator activeVibrator = null;
    private static volatile String activeRingingCallId = null;
    private static volatile String presentedCallId = null;
    private static volatile View activeCallOverlayView = null;
    private static volatile String activeOverlayCallId = null;
    private static final Set<String> handledCallIds = Collections.synchronizedSet(new LinkedHashSet<String>());
    private static final Set<String> handledNotifKeys = Collections.synchronizedSet(new LinkedHashSet<String>());

    private volatile boolean running = false;
    private volatile HttpURLConnection activeConn = null;
    private volatile String lastAuthSignature = "";
    private volatile long lastSseActivityAt = 0L;
    private volatile long lastActiveCallPollAt = 0L;
    private Thread workerThread = null;
    private ConnectivityManager.NetworkCallback netCallback = null;
    private BroadcastReceiver wakeReceiver = null;
    private int msgNotifSeq = 300;

    public static void markCallHandled(String callId) {
        if (callId == null || callId.trim().isEmpty()) return;
        synchronized (handledCallIds) {
            handledCallIds.add(callId.trim());
            while (handledCallIds.size() > 120) {
                String oldest = handledCallIds.iterator().next();
                handledCallIds.remove(oldest);
            }
        }
    }

    private static boolean isCallHandled(String callId) {
        if (callId == null || callId.trim().isEmpty()) return false;
        synchronized (handledCallIds) {
            return handledCallIds.contains(callId.trim());
        }
    }

    private static boolean markNotifKeyIfNew(String key) {
        if (key == null || key.trim().isEmpty()) return true;
        String k = key.trim();
        synchronized (handledNotifKeys) {
            if (handledNotifKeys.contains(k)) return false;
            handledNotifKeys.add(k);
            while (handledNotifKeys.size() > 200) {
                String oldest = handledNotifKeys.iterator().next();
                handledNotifKeys.remove(oldest);
            }
            return true;
        }
    }

    private JSONObject readNotificationPrefs() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String raw = prefs.getString("notifPrefsJson", "");
            if (raw != null && !raw.trim().isEmpty()) {
                return new JSONObject(raw);
            }
        } catch (Throwable ignored) {
        }
        return new JSONObject();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannels();
        ensurePhoneAccount(this);
        registerNetworkWatcher();
        registerWakeReceiver();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureChannels();
        startForegroundCompat();

        String action = intent != null ? intent.getAction() : null;
        if (ACTION_STOP_RING.equals(action)) {
            stopRingingStatic(this);
        } else if (ACTION_DECLINE_CALL.equals(action)) {
            final String callId = intent.getStringExtra(EXTRA_CALL_ID);
            markCallHandled(callId);
            stopRingingStatic(this);
            IncomingCallActivity.dismissIfCallMatches(callId);
            EasyCallConnectionService.endTelecomCall(callId);
            if (callId != null && !callId.isEmpty()) {
                declineCallAsync(callId);
            }
        } else if (ACTION_PUSH_DATA.equals(action) && intent != null) {
            String pushJson = intent.getStringExtra(EXTRA_PUSH_JSON);
            if (pushJson != null && !pushJson.trim().isEmpty()) {
                handleSseEvent(pushJson);
            }
        }

        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String serverUrl = prefs.getString("serverUrl", "").replaceAll("/+$", "");
        String token = prefs.getString("authToken", "");
        if (token == null || token.trim().isEmpty()) {
            running = false;
            cancelWatchdogAlarm();
            stopSelf();
            return START_NOT_STICKY;
        }

        String authSig = serverUrl + "|" + token.trim();
        boolean authChanged = running && !lastAuthSignature.isEmpty() && !authSig.equals(lastAuthSignature);
        lastAuthSignature = authSig;

        if (ACTION_WATCHDOG_PING.equals(action)) {
            acquireBriefWakeLock("easycall:watchdog", 6000);
            if (SystemClock.elapsedRealtime() - lastSseActivityAt > 12000) {
                disconnectActiveConnAsync();
            }
            checkActiveIncomingCallOnceAsync();
        } else if (ACTION_START.equals(action)) {
            checkActiveIncomingCallOnceAsync();
        } else if (authChanged) {
            disconnectActiveConnAsync();
        }

        if (!running || workerThread == null || !workerThread.isAlive()) {
            running = true;
            workerThread = new Thread(new Runnable() {
                @Override
                public void run() {
                    runSseLoop();
                }
            }, "EasyCallBgStream");
            workerThread.start();
        }

        scheduleWatchdogAlarm();
        return START_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String token = prefs.getString("authToken", "");
            if (token != null && !token.trim().isEmpty()) {
                Intent restart = new Intent(getApplicationContext(), EasyCallService.class);
                restart.setAction(ACTION_START);
                int piFlags = PendingIntent.FLAG_ONE_SHOT | PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
                PendingIntent pi = Build.VERSION.SDK_INT >= 26
                    ? PendingIntent.getForegroundService(getApplicationContext(), 77, restart, piFlags)
                    : PendingIntent.getService(getApplicationContext(), 77, restart, piFlags);
                AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
                if (am != null) {
                    long triggerAt = SystemClock.elapsedRealtime() + 1200;
                    if (Build.VERSION.SDK_INT >= 23) {
                        am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
                    } else {
                        am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
                    }
                }
            }
        } catch (Throwable ignored) {
        }
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        cancelWatchdogAlarm();
        unregisterWakeReceiver();
        unregisterNetworkWatcher();
        stopRingingStatic(this);
        if (activeConn != null) {
            try {
                activeConn.disconnect();
            } catch (Throwable ignored) {
            }
            activeConn = null;
        }
        if (workerThread != null) {
            workerThread.interrupt();
            workerThread = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void acquireBriefWakeLock(String tag, long durationMs) {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, tag);
                wl.acquire(durationMs);
            }
        } catch (Throwable ignored) {
        }
    }

    private void disconnectActiveConnAsync() {
        final HttpURLConnection c = activeConn;
        if (c != null) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        c.disconnect();
                    } catch (Throwable ignored) {
                    }
                }
            }).start();
        }
    }

    private void scheduleWatchdogAlarm() {
        try {
            Intent ping = new Intent(getApplicationContext(), EasyCallService.class);
            ping.setAction(ACTION_WATCHDOG_PING);
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
            PendingIntent pi = Build.VERSION.SDK_INT >= 26
                ? PendingIntent.getForegroundService(getApplicationContext(), 78, ping, piFlags)
                : PendingIntent.getService(getApplicationContext(), 78, ping, piFlags);
            AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
            if (am != null) {
                long triggerAt = SystemClock.elapsedRealtime() + 20000;
                if (Build.VERSION.SDK_INT >= 23) {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
                } else {
                    am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
                }
            }
        } catch (Throwable ignored) {
        }
    }

    private void cancelWatchdogAlarm() {
        try {
            Intent ping = new Intent(getApplicationContext(), EasyCallService.class);
            ping.setAction(ACTION_WATCHDOG_PING);
            int piFlags = PendingIntent.FLAG_NO_CREATE | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
            PendingIntent pi = Build.VERSION.SDK_INT >= 26
                ? PendingIntent.getForegroundService(getApplicationContext(), 78, ping, piFlags)
                : PendingIntent.getService(getApplicationContext(), 78, ping, piFlags);
            if (pi != null) {
                AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
                if (am != null) am.cancel(pi);
                pi.cancel();
            }
        } catch (Throwable ignored) {
        }
    }

    private void registerWakeReceiver() {
        try {
            wakeReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    if (!running) return;
                    acquireBriefWakeLock("easycall:screen_event", 5000);
                    if (SystemClock.elapsedRealtime() - lastSseActivityAt > 14000) {
                        disconnectActiveConnAsync();
                    }
                    checkActiveIncomingCallOnceAsync();
                }
            };
            IntentFilter filter = new IntentFilter();
            filter.addAction(Intent.ACTION_SCREEN_ON);
            filter.addAction(Intent.ACTION_USER_PRESENT);
            registerReceiver(wakeReceiver, filter);
        } catch (Throwable ignored) {
        }
    }

    private void unregisterWakeReceiver() {
        if (wakeReceiver == null) return;
        try {
            unregisterReceiver(wakeReceiver);
        } catch (Throwable ignored) {
        }
        wakeReceiver = null;
    }

    private void registerNetworkWatcher() {
        if (Build.VERSION.SDK_INT < 24) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            netCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    disconnectActiveConnAsync();
                    checkActiveIncomingCallOnceAsync();
                }

                @Override
                public void onLost(Network network) {
                    disconnectActiveConnAsync();
                }
            };
            cm.registerDefaultNetworkCallback(netCallback);
        } catch (Throwable ignored) {
        }
    }

    private void unregisterNetworkWatcher() {
        if (Build.VERSION.SDK_INT < 24 || netCallback == null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                cm.unregisterNetworkCallback(netCallback);
            }
        } catch (Throwable ignored) {
        }
        netCallback = null;
    }

    private void startForegroundCompat() {
        Notification.Builder nb = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CHANNEL_BG)
            : new Notification.Builder(this);

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pi = PendingIntent.getActivity(this, 10, openIntent, piFlags);

        nb.setSmallIcon(R.mipmap.ic_launcher)
          .setContentTitle("EASY CALL")
          .setContentText("Ready for incoming calls & messages")
          .setOngoing(true)
          .setContentIntent(pi);

        if (Build.VERSION.SDK_INT >= 29) {
            try {
                startForeground(FG_NOTIF_ID, nb.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
                return;
            } catch (Throwable ignored) {
            }
        }
        startForeground(FG_NOTIF_ID, nb.build());
    }

    private Uri getTungSoundUri() {
        try {
            return Uri.parse("android.resource://" + getPackageName() + "/" + R.raw.easycall_tung);
        } catch (Throwable ignored) {
            return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        }
    }

    private void ensureChannels() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        try {
            nm.deleteNotificationChannel("easycall_messages");
            nm.deleteNotificationChannel("easycall_msg_alerts_v2");
            nm.deleteNotificationChannel("easycall_group_alerts_v1");
        } catch (Throwable ignored) {
        }

        Uri tungUri = getTungSoundUri();
        AudioAttributes notifSoundAttrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();

        NotificationChannel bg = new NotificationChannel(CHANNEL_BG, "Background Connection", NotificationManager.IMPORTANCE_LOW);
        bg.setSound(null, null);
        bg.enableVibration(false);
        nm.createNotificationChannel(bg);

        NotificationChannel msg = new NotificationChannel(CHANNEL_MSG, "Messages & Alerts", NotificationManager.IMPORTANCE_HIGH);
        msg.setSound(tungUri, notifSoundAttrs);
        msg.enableVibration(true);
        msg.setVibrationPattern(new long[]{0, 110, 70, 110});
        msg.enableLights(true);
        msg.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(msg);

        NotificationChannel msgAlerts = new NotificationChannel(CHANNEL_MSG_ALERTS, "Direct Messages & Voice Notes", NotificationManager.IMPORTANCE_HIGH);
        msgAlerts.setSound(tungUri, notifSoundAttrs);
        msgAlerts.enableVibration(true);
        msgAlerts.setVibrationPattern(new long[]{0, 110, 70, 110});
        msgAlerts.enableLights(true);
        msgAlerts.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(msgAlerts);

        NotificationChannel groupAlerts = new NotificationChannel(CHANNEL_GROUP_ALERTS, "Group Messages & Mentions", NotificationManager.IMPORTANCE_HIGH);
        groupAlerts.setSound(tungUri, notifSoundAttrs);
        groupAlerts.enableVibration(true);
        groupAlerts.setVibrationPattern(new long[]{0, 110, 70, 110});
        groupAlerts.enableLights(true);
        groupAlerts.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(groupAlerts);

        NotificationChannel securityAlerts = new NotificationChannel(CHANNEL_SECURITY_ALERTS, "Security & Family Guard Alerts", NotificationManager.IMPORTANCE_HIGH);
        securityAlerts.enableVibration(true);
        securityAlerts.enableLights(true);
        securityAlerts.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(securityAlerts);

        NotificationChannel accountAlerts = new NotificationChannel(CHANNEL_ACCOUNT_ALERTS, "Contacts, Stories & Account Updates", NotificationManager.IMPORTANCE_DEFAULT);
        accountAlerts.setSound(tungUri, notifSoundAttrs);
        accountAlerts.enableVibration(true);
        nm.createNotificationChannel(accountAlerts);

        NotificationChannel missedCallAlerts = new NotificationChannel(CHANNEL_MISSED_CALLS, "Missed Calls", NotificationManager.IMPORTANCE_HIGH);
        missedCallAlerts.setSound(tungUri, notifSoundAttrs);
        missedCallAlerts.enableVibration(true);
        missedCallAlerts.enableLights(true);
        missedCallAlerts.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(missedCallAlerts);

        NotificationChannel silentAlerts = new NotificationChannel(CHANNEL_SILENT_ALERTS, "Silent Notifications", NotificationManager.IMPORTANCE_LOW);
        silentAlerts.setSound(null, null);
        silentAlerts.enableVibration(false);
        nm.createNotificationChannel(silentAlerts);

        NotificationChannel call = new NotificationChannel(CHANNEL_CALL, "Incoming Calls (Full Screen)", NotificationManager.IMPORTANCE_HIGH);
        call.setSound(null, null);
        call.enableLights(true);
        call.enableVibration(true);
        call.setVibrationPattern(new long[]{0, 400, 600});
        call.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        call.setBypassDnd(true);
        nm.createNotificationChannel(call);
    }

    private void runSseLoop() {
        int backoffMs = 500;
        while (running) {
            HttpURLConnection conn = null;
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                String serverUrl = prefs.getString("serverUrl", "").replaceAll("/+$", "");
                String token = prefs.getString("authToken", "");
                if (serverUrl.isEmpty() || token.isEmpty()) {
                    running = false;
                    stopSelf();
                    return;
                }

                URL url = new URL(serverUrl + "/api/events/stream");
                conn = (HttpURLConnection) url.openConnection();
                activeConn = conn;
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setRequestProperty("Accept", "text/event-stream");
                conn.setRequestProperty("X-Requested-With", "EasyCallClient");
                conn.setRequestProperty("X-EasyCall-Device-Type", "android_app");
                conn.setUseCaches(false);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(13000);

                int code = conn.getResponseCode();
                if (code == 401) {
                    String accountHeader = conn.getHeaderField("X-EasyCall-Account");
                    if ("deleted".equalsIgnoreCase(accountHeader)) {
                        prefs.edit().remove("authToken").remove("userId").commit();
                        running = false;
                        stopSelf();
                        return;
                    }
                    Thread.sleep(5000);
                    continue;
                }
                if (code != 200) {
                    throw new RuntimeException("HTTP " + code);
                }

                String refreshed = conn.getHeaderField("X-EasyCall-Refreshed-Token");
                if (refreshed != null && !refreshed.trim().isEmpty()) {
                    String nextTok = refreshed.trim();
                    prefs.edit().putString("authToken", nextTok).commit();
                    lastAuthSignature = serverUrl + "|" + nextTok;
                }

                backoffMs = 500;
                lastSseActivityAt = SystemClock.elapsedRealtime();
                BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
                String line;
                while (running && (line = reader.readLine()) != null) {
                    lastSseActivityAt = SystemClock.elapsedRealtime();
                    if (line.startsWith("data:")) {
                        String json = line.substring(5).trim();
                        if (!json.isEmpty()) {
                            handleSseEvent(json);
                        }
                    }
                }
            } catch (Throwable ignored) {
            } finally {
                if (activeConn == conn) {
                    activeConn = null;
                }
                if (conn != null) {
                    try {
                        conn.disconnect();
                    } catch (Throwable ignored) {
                    }
                }
            }

            if (!running) break;
            try {
                Thread.sleep(backoffMs);
            } catch (InterruptedException e) {
                break;
            }
            backoffMs = Math.min(4000, backoffMs * 2);
        }
    }

    private void checkActiveIncomingCallOnceAsync() {
        long now = SystemClock.elapsedRealtime();
        if (now - lastActiveCallPollAt < 3000) return;
        lastActiveCallPollAt = now;
        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                    String serverUrl = prefs.getString("serverUrl", "").replaceAll("/+$", "");
                    String token = prefs.getString("authToken", "");
                    if (serverUrl.isEmpty() || token.isEmpty()) return;

                    URL url = new URL(serverUrl + "/api/calls/active-incoming");
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setRequestProperty("Authorization", "Bearer " + token);
                    conn.setRequestProperty("X-Requested-With", "EasyCallClient");
                    conn.setRequestProperty("X-EasyCall-Device-Type", "android_app");
                    conn.setConnectTimeout(6000);
                    conn.setReadTimeout(6000);
                    if (conn.getResponseCode() != 200) return;

                    String refreshed = conn.getHeaderField("X-EasyCall-Refreshed-Token");
                    if (refreshed != null && !refreshed.trim().isEmpty()) {
                        String nextTok = refreshed.trim();
                        prefs.edit().putString("authToken", nextTok).commit();
                        lastAuthSignature = serverUrl + "|" + nextTok;
                    }

                    BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
                    StringBuilder sb = new StringBuilder();
                    String ln;
                    while ((ln = reader.readLine()) != null) {
                        sb.append(ln);
                    }
                    JSONObject root = new JSONObject(sb.toString());
                    JSONObject inc = root.optJSONObject("incoming");
                    if (inc == null) return;
                    inc.put("type", "call:incoming");
                    handleIncomingCallPayload(inc);
                } catch (Throwable ignored) {
                } finally {
                    if (conn != null) {
                        try {
                            conn.disconnect();
                        } catch (Throwable ignored) {
                        }
                    }
                }
            }
        }, "EasyCallActivePoll").start();
    }

    private boolean isDeviceLockedOrScreenOff() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                boolean interactive = Build.VERSION.SDK_INT >= 20 ? pm.isInteractive() : pm.isScreenOn();
                if (!interactive) return true;
            }
        } catch (Throwable ignored) {
        }
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            if (km != null) {
                if (Build.VERSION.SDK_INT >= 22 && km.isDeviceLocked()) {
                    return true;
                }
                if (km.isKeyguardLocked()) {
                    return true;
                }
            }
        } catch (Throwable ignored) {
        }
        return false;
    }

    private void handleIncomingCallPayload(JSONObject obj) {
        String callId = obj.optString("callId", "");
        long expiresAt = obj.optLong("expiresAt", 0L);
        if (expiresAt <= 0L && obj.has("expiresAt")) {
            try {
                expiresAt = Long.parseLong(obj.optString("expiresAt", "0"));
            } catch (Throwable ignored) {
            }
        }
        if (expiresAt > 0L && System.currentTimeMillis() > expiresAt) {
            markCallHandled(callId);
            return;
        }
        String callType = obj.optString("callType", "audio");
        String callPrivacy = obj.optString("callNotificationPrivacy", "full");
        JSONObject caller = obj.optJSONObject("caller");
        String callerName = caller != null ? caller.optString("displayName", "") : obj.optString("callerName", "");
        String callerPhone = caller != null ? caller.optString("phoneE164", "") : obj.optString("callerPhone", "");
        if ("hide_caller".equals(callPrivacy)) {
            callerName = "Incoming Call";
            callerPhone = "";
        } else if ("minimal".equals(callPrivacy)) {
            if (callerName.isEmpty()) callerName = "Incoming Call";
            callerPhone = "";
        } else if (callerName.isEmpty()) {
            callerName = !callerPhone.isEmpty() ? callerPhone : "Incoming Call";
        }
        if ((!isAppForeground || isDeviceLockedOrScreenOff()) && !callId.isEmpty() && !callId.equals(activeRingingCallId) && !isCallHandled(callId)) {
            acquireBriefWakeLock("easycall:incoming_cpu", 18000);
            showIncomingCallAlert(callId, callerName, callerPhone, "video".equals(callType));
        }
    }

    private void handleSseEvent(String json) {
        try {
            JSONObject obj = new JSONObject(json);
            String type = obj.optString("type", "");
            if ("call:incoming".equals(type)) {
                handleIncomingCallPayload(obj);
            } else if ("call:ended".equals(type) || "call:rejected".equals(type)) {
                String callId = obj.optString("callId", "");
                markCallHandled(callId);
                stopRingingStatic(this);
                IncomingCallActivity.dismissIfCallMatches(callId);
                EasyCallConnectionService.endTelecomCall(callId);
            } else if ("call:accepted".equals(type)) {
                String callId = obj.optString("callId", "");
                markCallHandled(callId);
                stopRingingStatic(this);
                IncomingCallActivity.dismissIfCallMatches(callId);
                EasyCallConnectionService.setTelecomCallActive(callId);
            } else if ("chat:message".equals(type)) {
                if (!isAppForeground || isDeviceLockedOrScreenOff()) {
                    if (obj.optBoolean("isMutedByRecipient", false)) {
                        return;
                    }
                    String dedupKey = obj.optString("dedupKey", "");
                    if (!markNotifKeyIfNew(dedupKey)) {
                        return;
                    }
                    JSONObject nPrefs = readNotificationPrefs();
                    String notifCat = obj.optString("notificationCategory", "messages");
                    boolean isGroup = "groups".equals(notifCat);
                    if (isGroup && !nPrefs.optBoolean("groupsEnabled", true)) {
                        return;
                    }
                    if (!isGroup && !nPrefs.optBoolean("messagesEnabled", true)) {
                        return;
                    }
                    String soundPreset = isGroup
                        ? nPrefs.optString("groupSound", "default")
                        : nPrefs.optString("messageSound", "default");
                    boolean vibrate = isGroup
                        ? nPrefs.optBoolean("groupVibration", true)
                        : nPrefs.optBoolean("messageVibration", true);
                    String channelId = "silent".equals(soundPreset)
                        ? CHANNEL_SILENT_ALERTS
                        : (isGroup ? CHANNEL_GROUP_ALERTS : CHANNEL_MSG_ALERTS);

                    String title = obj.optString("notificationTitle", "");
                    if (title.isEmpty()) {
                        title = obj.optString("senderName", "EASY CALL");
                    }
                    String body = obj.optString("notificationBody", "");
                    if (body.isEmpty()) {
                        JSONObject msg = obj.optJSONObject("message");
                        String msgType = msg != null ? msg.optString("msgType", obj.optString("msgType", "text")) : obj.optString("msgType", "text");
                        String senderLabel = obj.optString("senderName", "");
                        if ("audio".equals(msgType) || "voice".equals(msgType)) body = isGroup && !senderLabel.isEmpty() ? senderLabel + " sent a voice message" : "sent a voice message";
                        else if ("image".equals(msgType) || "photo".equals(msgType)) body = isGroup && !senderLabel.isEmpty() ? senderLabel + " sent a photo" : "sent a photo";
                        else if ("video".equals(msgType)) body = isGroup && !senderLabel.isEmpty() ? senderLabel + " sent a video" : "sent a video";
                        else if ("file".equals(msgType)) body = isGroup && !senderLabel.isEmpty() ? senderLabel + " sent a file" : "sent a file";
                        else body = isGroup && !senderLabel.isEmpty() ? senderLabel + " sent a message" : "sent you a message";
                    }
                    boolean suppressPreview = obj.optBoolean("suppressPreview", false);
                    String targetType = obj.optString("openTargetType", isGroup ? "group" : "chat");
                    String targetId = obj.optString("openTargetId", "");
                    showCategorizedNotification(channelId, title, body, suppressPreview, vibrate, targetType, targetId, "");
                }
            } else if ("notification:new".equals(type)) {
                if (!isAppForeground || isDeviceLockedOrScreenOff()) {
                    String dedupKey = obj.optString("dedupKey", "");
                    if (!markNotifKeyIfNew(dedupKey)) {
                        return;
                    }
                    JSONObject n = obj.optJSONObject("notification");
                    if (n == null) return;
                    String category = n.optString("category", "account");
                    JSONObject meta = n.optJSONObject("meta");
                    JSONObject nPrefs = readNotificationPrefs();
                    if (("messages".equals(category) || "voice_messages".equals(category)) && !nPrefs.optBoolean("messagesEnabled", true)) {
                        return;
                    }
                    if ("groups".equals(category) && !nPrefs.optBoolean("groupsEnabled", true)) {
                        return;
                    }
                    if ("missed_calls".equals(category) && !nPrefs.optBoolean("missedCallNotifications", true)) {
                        return;
                    }
                    if ("family_guard".equals(category) && !nPrefs.optBoolean("familySecurityAlerts", true)) {
                        return;
                    }
                    boolean isSuspicious = meta != null && meta.optBoolean("suspicious", false);
                    if ("security".equals(category) && !isSuspicious && !nPrefs.optBoolean("accountSecurityAlerts", true)) {
                        return;
                    }

                    String title = n.optString("title", "EASY CALL");
                    String body = n.optString("body", "");
                    String notifId = n.optString("id", "");
                    String targetType = obj.optString("openTargetType", n.optString("targetType", "notifications"));
                    String targetId = obj.optString("openTargetId", n.optString("targetId", ""));
                    boolean suppressPreview = meta != null && meta.optBoolean("suppressPreview", false);

                    String channelId = CHANNEL_ACCOUNT_ALERTS;
                    boolean vibrate = true;
                    if ("messages".equals(category) || "voice_messages".equals(category)) {
                        String sound = nPrefs.optString("messageSound", "default");
                        vibrate = nPrefs.optBoolean("messageVibration", true);
                        channelId = "silent".equals(sound) ? CHANNEL_SILENT_ALERTS : CHANNEL_MSG_ALERTS;
                    } else if ("groups".equals(category)) {
                        String sound = nPrefs.optString("groupSound", "default");
                        vibrate = nPrefs.optBoolean("groupVibration", true);
                        channelId = "silent".equals(sound) ? CHANNEL_SILENT_ALERTS : CHANNEL_GROUP_ALERTS;
                    } else if ("security".equals(category) || "family_guard".equals(category)) {
                        channelId = CHANNEL_SECURITY_ALERTS;
                        suppressPreview = true;
                    } else if ("missed_calls".equals(category)) {
                        vibrate = nPrefs.optBoolean("callVibration", true);
                        channelId = CHANNEL_MISSED_CALLS;
                    }
                    showCategorizedNotification(channelId, title, body, suppressPreview, vibrate, targetType, targetId, notifId);
                }
            }
        } catch (Throwable ignored) {
        }
    }

    public static PhoneAccountHandle getPhoneAccountHandle(Context ctx) {
        ComponentName cn = new ComponentName(ctx, EasyCallConnectionService.class);
        return new PhoneAccountHandle(cn, TELECOM_ACCOUNT_ID);
    }

    public static void ensurePhoneAccount(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        try {
            TelecomManager tm = (TelecomManager) ctx.getSystemService(Context.TELECOM_SERVICE);
            if (tm == null) return;
            PhoneAccountHandle handle = getPhoneAccountHandle(ctx);
            PhoneAccount account = new PhoneAccount.Builder(handle, "EASY CALL")
                .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                .addSupportedUriScheme(PhoneAccount.SCHEME_SIP)
                .build();
            tm.registerPhoneAccount(account);
        } catch (Throwable ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    private void showIncomingCallAlert(final String callId, final String callerName, final String callerPhone, final boolean isVideo) {
        synchronized (RING_LOCK) {
            if (isCallHandled(callId)) return;
            activeRingingCallId = callId;
            presentedCallId = null;
        }
        startRinging();

        // Wake CPU and physically turn ON the locked screen display
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                try {
                    PowerManager.WakeLock screenWl = pm.newWakeLock(
                        PowerManager.SCREEN_BRIGHT_WAKE_LOCK
                            | PowerManager.ACQUIRE_CAUSES_WAKEUP
                            | PowerManager.ON_AFTER_RELEASE,
                        "easycall:screen_wake"
                    );
                    screenWl.acquire(15000);
                } catch (Throwable ignored) {
                    PowerManager.WakeLock cpuWl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "easycall:incoming");
                    cpuWl.acquire(15000);
                }
            }
        } catch (Throwable ignored) {
        }

        // Present heads-up notification + full-screen activity immediately (zero delay)
        presentIncomingCallUiStatic(this, callId, callerName, callerPhone, isVideo);

        // Register self-managed Telecom call on API 26+ as well
        if (Build.VERSION.SDK_INT >= 26) {
            try {
                ensurePhoneAccount(this);
                TelecomManager tm = (TelecomManager) getSystemService(Context.TELECOM_SERVICE);
                if (tm != null) {
                    Bundle extras = new Bundle();
                    extras.putString("callId", callId);
                    extras.putString("callerName", callerName);
                    extras.putString("callerPhone", callerPhone);
                    extras.putBoolean("isVideo", isVideo);
                    tm.addNewIncomingCall(getPhoneAccountHandle(this), extras);
                }
            } catch (Throwable ignored) {
            }
        }
    }

    @SuppressWarnings("deprecation")
    public static synchronized void presentIncomingCallUiStatic(
        Context ctx,
        String callId,
        String callerName,
        String callerPhone,
        boolean isVideo
    ) {
        if (callId == null || callId.isEmpty() || !callId.equals(activeRingingCallId) || isCallHandled(callId)) {
            return;
        }
        if (callId.equals(presentedCallId)) {
            return;
        }
        presentedCallId = callId;

        final Context appCtx = ctx.getApplicationContext();
        NotificationManager nm = (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);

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

        Intent declineIntent = new Intent(appCtx, EasyCallService.class);
        declineIntent.setAction(ACTION_DECLINE_CALL);
        declineIntent.putExtra(EXTRA_CALL_ID, callId);
        PendingIntent declinePi = PendingIntent.getService(appCtx, 22, declineIntent, piFlags);

        if (nm != null) {
            boolean notified = false;
            if (Build.VERSION.SDK_INT >= 31) {
                try {
                    Notification.Builder callStyleNb = new Notification.Builder(appCtx, CHANNEL_CALL)
                        .setSmallIcon(R.mipmap.ic_launcher)
                        .setContentTitle(callerName)
                        .setContentText(isVideo ? "Incoming video call" : "Incoming audio call")
                        .setPriority(Notification.PRIORITY_MAX)
                        .setCategory(Notification.CATEGORY_CALL)
                        .setVisibility(Notification.VISIBILITY_PUBLIC)
                        .setColor(0xFF0F766E)
                        .setOngoing(true)
                        .setAutoCancel(false)
                        .setContentIntent(fullScreenPi)
                        .setFullScreenIntent(fullScreenPi, true);
                    Person callerPerson = new Person.Builder()
                        .setName(callerName)
                        .setImportant(true)
                        .build();
                    Notification.CallStyle callStyle = Notification.CallStyle
                        .forIncomingCall(callerPerson, declinePi, answerPi)
                        .setIsVideo(isVideo);
                    callStyleNb.setStyle(callStyle);
                    nm.notify(CALL_NOTIF_ID, callStyleNb.build());
                    notified = true;
                } catch (Throwable ignored) {
                }
            }
            if (!notified) {
                try {
                    Notification.Builder fallbackNb = Build.VERSION.SDK_INT >= 26
                        ? new Notification.Builder(appCtx, CHANNEL_CALL)
                        : new Notification.Builder(appCtx);
                    fallbackNb.setSmallIcon(R.mipmap.ic_launcher)
                        .setContentTitle(callerName)
                        .setContentText(isVideo ? "Incoming video call" : "Incoming audio call")
                        .setPriority(Notification.PRIORITY_MAX)
                        .setCategory(Notification.CATEGORY_CALL)
                        .setVisibility(Notification.VISIBILITY_PUBLIC)
                        .setColor(0xFF0F766E)
                        .setOngoing(true)
                        .setAutoCancel(false)
                        .setContentIntent(fullScreenPi)
                        .setFullScreenIntent(fullScreenPi, true)
                        .addAction(0, "Decline", declinePi)
                        .addAction(0, "Answer", answerPi);
                    nm.notify(CALL_NOTIF_ID, fallbackNb.build());
                } catch (Throwable ignored) {
                }
            }
        }

        // Show full-screen native WindowManager overlay immediately when "Appear on top" is allowed
        // so incoming calls display full-screen over other apps even when Android 14/15/16 throttles background activities
        if (Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(appCtx)) {
            showCallOverlayOnMainThread(appCtx, callId, callerName, callerPhone, isVideo, fullScreenIntent);
        }

        launchActivityBgSafe(appCtx, fullScreenPi, fullScreenIntent);
    }

    private static Bundle createBgLaunchOptionsBundle() {
        if (Build.VERSION.SDK_INT >= 34) {
            try {
                ActivityOptions opts = ActivityOptions.makeBasic();
                ActivityOptions.class
                    .getMethod("setPendingIntentBackgroundActivityStartMode", int.class)
                    .invoke(opts, 1);
                return opts.toBundle();
            } catch (Throwable ignored) {
            }
        }
        return null;
    }

    private static void launchActivityBgSafe(Context ctx, PendingIntent pi, Intent fallbackIntent) {
        boolean canOverlay = Build.VERSION.SDK_INT < 29 || Settings.canDrawOverlays(ctx);
        boolean startedDirect = false;
        if (canOverlay && fallbackIntent != null) {
            try {
                ctx.startActivity(fallbackIntent);
                startedDirect = true;
            } catch (Throwable ignored) {
            }
        }
        if (!startedDirect) {
            try {
                Bundle optsBundle = createBgLaunchOptionsBundle();
                if (pi != null && optsBundle != null && Build.VERSION.SDK_INT >= 23) {
                    pi.send(ctx, 0, null, null, null, null, optsBundle);
                } else if (pi != null) {
                    pi.send();
                }
            } catch (Throwable ignored) {
            }
            if (fallbackIntent != null) {
                try {
                    ctx.startActivity(fallbackIntent);
                } catch (Throwable ignored) {
                }
            }
        }
    }

    private static void showCallOverlayOnMainThread(
        final Context ctx,
        final String callId,
        final String callerName,
        final String callerPhone,
        final boolean isVideo,
        final Intent fullScreenIntent
    ) {
        new Handler(Looper.getMainLooper()).post(new Runnable() {
            @SuppressWarnings("deprecation")
            @Override
            public void run() {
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
                    GradientDrawable bg = new GradientDrawable(
                        GradientDrawable.Orientation.TOP_BOTTOM,
                        new int[]{Color.parseColor("#0A1931"), Color.parseColor("#091324"), Color.parseColor("#060D1A")}
                    );
                    root.setBackground(bg);
                    root.setPadding((int) (24 * dp), (int) (56 * dp), (int) (24 * dp), (int) (52 * dp));

                    View topSpacer = new View(ctx);
                    topSpacer.setLayoutParams(new LinearLayout.LayoutParams(1, 0, 1f));
                    root.addView(topSpacer);

                    TextView badgeTv = new TextView(ctx);
                    badgeTv.setText(isVideo ? "Incoming Video Call" : "Incoming Voice Call");
                    badgeTv.setTextColor(Color.parseColor("#7DD3FC"));
                    badgeTv.setTextSize(13f);
                    badgeTv.setTypeface(Typeface.DEFAULT_BOLD);
                    badgeTv.setGravity(Gravity.CENTER);
                    root.addView(badgeTv);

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
                        String[] parts = trimmedName.split("\\\\s+");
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
                    int btnCircleSize = (int) (72 * dp);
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
                    rejectCol.setOnClickListener(new View.OnClickListener() {
                        @Override
                        public void onClick(View v) {
                            markCallHandled(callId);
                            stopRingingStatic(ctx);
                            IncomingCallActivity.dismissIfCallMatches(callId);
                            EasyCallConnectionService.endTelecomCall(callId);
                            declineCallStatic(ctx, callId);
                        }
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
                    acceptCol.setOnClickListener(new View.OnClickListener() {
                        @Override
                        public void onClick(View v) {
                            markCallHandled(callId);
                            stopRingingStatic(ctx);
                            IncomingCallActivity.dismissIfCallMatches(callId);
                            EasyCallConnectionService.setTelecomCallActive(callId);
                            Intent main = new Intent(ctx, MainActivity.class);
                            main.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                            main.putExtra("incomingCallId", callId);
                            main.putExtra("autoAcceptCallId", callId);
                            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
                            PendingIntent pi = PendingIntent.getActivity(ctx, 24, main, piFlags);
                            launchActivityBgSafe(ctx, pi, main);
                        }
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
                            WindowManager.LayoutParams.class
                                .getField("layoutInDisplayCutoutMode")
                                .setInt(params, 1);
                        } catch (Throwable ignored) {
                        }
                    }

                    wm.addView(root, params);
                    activeCallOverlayView = root;
                    activeOverlayCallId = callId;
                } catch (Throwable ignored) {
                }
            }
        });
    }

    private static void dismissCallOverlayLocked(Context ctx) {
        final View view = activeCallOverlayView;
        activeCallOverlayView = null;
        activeOverlayCallId = null;
        if (view != null && ctx != null) {
            try {
                WindowManager wm = (WindowManager) ctx.getApplicationContext().getSystemService(Context.WINDOW_SERVICE);
                if (wm != null) {
                    wm.removeViewImmediate(view);
                }
            } catch (Throwable ignored) {
            }
        }
    }

    public static void dismissCallOverlayStatic(final Context ctx) {
        if (activeCallOverlayView == null || ctx == null) return;
        new Handler(Looper.getMainLooper()).post(new Runnable() {
            @Override
            public void run() {
                dismissCallOverlayLocked(ctx);
            }
        });
    }

    private void showCategorizedNotification(
        String channelId,
        String title,
        String text,
        boolean maskLockscreen,
        boolean vibrate,
        String targetType,
        String targetId,
        String notificationId
    ) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        msgNotifSeq = msgNotifSeq >= 399 ? 300 : msgNotifSeq + 1;
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (targetType != null && !targetType.isEmpty()) {
            openIntent.putExtra("openTargetType", targetType);
        }
        if (targetId != null && !targetId.isEmpty()) {
            openIntent.putExtra("openTargetId", targetId);
        }
        if (notificationId != null && !notificationId.isEmpty()) {
            openIntent.putExtra("openNotificationId", notificationId);
        }
        PendingIntent openPi = PendingIntent.getActivity(this, msgNotifSeq, openIntent, piFlags);

        String resolvedChannel = (channelId != null && !channelId.isEmpty()) ? channelId : CHANNEL_MSG;
        Notification.Builder nb = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, resolvedChannel)
            : new Notification.Builder(this);

        nb.setSmallIcon(R.mipmap.ic_launcher)
          .setContentTitle(title)
          .setContentText(text)
          .setStyle(new Notification.BigTextStyle().bigText(text))
          .setVisibility(maskLockscreen ? Notification.VISIBILITY_PRIVATE : Notification.VISIBILITY_PUBLIC)
          .setShowWhen(true)
          .setColor(0xFF0F766E)
          .setAutoCancel(true)
          .setContentIntent(openPi);

        if (Build.VERSION.SDK_INT >= 21 && (CHANNEL_MSG_ALERTS.equals(resolvedChannel) || CHANNEL_GROUP_ALERTS.equals(resolvedChannel) || CHANNEL_MSG.equals(resolvedChannel))) {
            nb.setCategory(Notification.CATEGORY_MESSAGE);
        }

        if (CHANNEL_SILENT_ALERTS.equals(resolvedChannel)) {
            nb.setPriority(Notification.PRIORITY_LOW);
        } else {
            nb.setPriority(Notification.PRIORITY_HIGH);
            if (Build.VERSION.SDK_INT < 26) {
                nb.setSound(getTungSoundUri());
                if (vibrate) {
                    nb.setDefaults(Notification.DEFAULT_VIBRATE | Notification.DEFAULT_LIGHTS);
                } else {
                    nb.setDefaults(Notification.DEFAULT_LIGHTS);
                }
            }
        }

        nm.notify(msgNotifSeq, nb.build());
    }

    private void startRinging() {
        final long expectedGen;
        synchronized (RING_LOCK) {
            stopPlayersLocked();
            ringGeneration += 1L;
            expectedGen = ringGeneration;
        }
        try {
            boolean customStarted = false;
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                String selectedRingtone = prefs.getString("ringtoneId", "imo_velvet");
                int rawId = R.raw.easycall_ringtone;
                if ("imo_velvet".equals(selectedRingtone)) {
                    rawId = R.raw.ringtone_imo_velvet;
                } else if ("sunset_kalimba".equals(selectedRingtone)) {
                    rawId = R.raw.ringtone_sunset_kalimba;
                } else if ("midnight_love".equals(selectedRingtone)) {
                    rawId = R.raw.ringtone_midnight_love;
                } else if ("crystal_dew".equals(selectedRingtone)) {
                    rawId = R.raw.ringtone_crystal_dew;
                } else if ("golden_heart".equals(selectedRingtone)) {
                    rawId = R.raw.ringtone_golden_heart;
                }
                MediaPlayer mp = new MediaPlayer();
                if (Build.VERSION.SDK_INT >= 21) {
                    mp.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build());
                }
                Uri customUri = Uri.parse("android.resource://" + getPackageName() + "/" + rawId);
                mp.setDataSource(this, customUri);
                mp.setLooping(true);
                mp.setVolume(1.0f, 1.0f);
                mp.prepare();
                synchronized (RING_LOCK) {
                    if (ringGeneration != expectedGen) {
                        try { mp.release(); } catch (Throwable ignored) {}
                        return;
                    }
                    mp.start();
                    activeMediaPlayer = mp;
                    customStarted = true;
                }
            } catch (Throwable ignored) {
            }

            if (!customStarted) {
                Uri ringUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
                if (ringUri != null) {
                    Ringtone rt = RingtoneManager.getRingtone(this, ringUri);
                    if (rt != null) {
                        if (Build.VERSION.SDK_INT >= 28) {
                            rt.setLooping(true);
                        }
                        if (Build.VERSION.SDK_INT >= 21) {
                            rt.setAudioAttributes(new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build());
                        }
                        synchronized (RING_LOCK) {
                            if (ringGeneration != expectedGen) {
                                try { rt.stop(); } catch (Throwable ignored) {}
                                return;
                            }
                            rt.play();
                            activeRingtone = rt;
                        }
                    }
                }
            }

            boolean shouldVibrate = true;
            try {
                shouldVibrate = readNotificationPrefs().optBoolean("callVibration", true);
            } catch (Throwable ignored) {
            }
            if (shouldVibrate) {
                synchronized (RING_LOCK) {
                    if (ringGeneration != expectedGen) return;
                    Vibrator vib = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                    if (vib != null && vib.hasVibrator()) {
                        long[] pattern = new long[]{0, 600, 800};
                        if (Build.VERSION.SDK_INT >= 26) {
                            vib.vibrate(VibrationEffect.createWaveform(pattern, 0));
                        } else {
                            vib.vibrate(pattern, 0);
                        }
                        activeVibrator = vib;
                    }
                }
            }

            new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
                @Override
                public void run() {
                    synchronized (RING_LOCK) {
                        if (ringGeneration == expectedGen) {
                            stopRingingStatic(EasyCallService.this);
                        }
                    }
                }
            }, 60000);
        } catch (Throwable ignored) {
        }
    }

    private static void stopPlayersLocked() {
        MediaPlayer mp = activeMediaPlayer;
        activeMediaPlayer = null;
        if (mp != null) {
            try {
                if (mp.isPlaying()) {
                    mp.stop();
                }
            } catch (Throwable ignored) {
            }
            try {
                mp.reset();
            } catch (Throwable ignored) {
            }
            try {
                mp.release();
            } catch (Throwable ignored) {
            }
        }
        Ringtone rt = activeRingtone;
        activeRingtone = null;
        if (rt != null) {
            try {
                rt.stop();
            } catch (Throwable ignored) {
            }
        }
        Vibrator vib = activeVibrator;
        activeVibrator = null;
        if (vib != null) {
            try {
                vib.cancel();
            } catch (Throwable ignored) {
            }
        }
    }

    public static void stopRingingStatic(Context ctx) {
        synchronized (RING_LOCK) {
            ringGeneration += 1L;
            activeRingingCallId = null;
            presentedCallId = null;
            stopPlayersLocked();
        }
        dismissCallOverlayStatic(ctx);
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(CALL_NOTIF_ID);
            }
        } catch (Throwable ignored) {
        }
    }

    public static void declineCallStatic(final Context ctx, final String callId) {
        if (callId == null || callId.isEmpty()) return;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                    String serverUrl = prefs.getString("serverUrl", "").replaceAll("/+$", "");
                    String token = prefs.getString("authToken", "");
                    if (serverUrl.isEmpty() || token.isEmpty()) return;
                    String encodedCallId = java.net.URLEncoder.encode(callId, "UTF-8").replace("+", "%20");
                    URL url = new URL(serverUrl + "/api/calls/" + encodedCallId + "/decline");
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setRequestProperty("Authorization", "Bearer " + token);
                    conn.setRequestProperty("X-Requested-With", "EasyCallClient");
                    conn.setRequestProperty("X-EasyCall-Device-Type", "android_app");
                    conn.setDoOutput(true);
                    conn.getOutputStream().write(new byte[0]);
                    conn.getResponseCode();
                    conn.disconnect();
                } catch (Throwable ignored) {
                }
            }
        }).start();
    }

    private void declineCallAsync(final String callId) {
        declineCallStatic(this, callId);
    }
}
`,
      'utf8'
    );

    // 5a. Write EasyCallConnectionService.java (Android Telecom self-managed VoIP service for WhatsApp/imo-style incoming calls)
    const connectionServicePath = path.join(srcDir, 'EasyCallConnectionService.java');
    fs.writeFileSync(
      connectionServicePath,
      `package ${cfg.applicationId};

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.telecom.Connection;
import android.telecom.ConnectionRequest;
import android.telecom.ConnectionService;
import android.telecom.DisconnectCause;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;

public class EasyCallConnectionService extends ConnectionService {
    private static volatile EasyCallConnection activeConnection = null;
    private static volatile String activeCallId = null;

    public static void setTelecomCallActive(String callId) {
        if (Build.VERSION.SDK_INT < 26) return;
        final EasyCallConnection conn = activeConnection;
        if (conn == null) return;
        if (callId == null || callId.isEmpty() || callId.equals(activeCallId)) {
            try {
                conn.setActive();
            } catch (Throwable ignored) {
            }
        }
    }

    public static void endTelecomCall(String callId) {
        if (Build.VERSION.SDK_INT < 26) return;
        final EasyCallConnection conn = activeConnection;
        if (conn == null) return;
        if (callId == null || callId.isEmpty() || callId.equals(activeCallId)) {
            activeConnection = null;
            activeCallId = null;
            try {
                conn.setDisconnected(new DisconnectCause(DisconnectCause.REMOTE));
                conn.destroy();
            } catch (Throwable ignored) {
            }
        }
    }

    private static Bundle extractCallExtras(ConnectionRequest request) {
        Bundle b = request != null ? request.getExtras() : null;
        if (b == null) return new Bundle();
        if (b.containsKey("callId")) return b;
        try {
            Bundle nested = b.getBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS);
            if (nested != null) return nested;
        } catch (Throwable ignored) {
        }
        return b;
    }

    @Override
    public Connection onCreateIncomingConnection(PhoneAccountHandle connectionManagerPhoneAccount, ConnectionRequest request) {
        Bundle extras = extractCallExtras(request);
        String callId = extras.getString("callId", "");
        String callerName = extras.getString("callerName", "Incoming Call");
        String callerPhone = extras.getString("callerPhone", "");
        boolean isVideo = extras.getBoolean("isVideo", false);

        EasyCallConnection conn = new EasyCallConnection(callId, callerName, callerPhone, isVideo);
        if (Build.VERSION.SDK_INT >= 26) {
            conn.setConnectionProperties(Connection.PROPERTY_SELF_MANAGED);
            conn.setAudioModeIsVoip(true);
        }
        String addressVal = !callerPhone.isEmpty() ? callerPhone : (!callId.isEmpty() ? callId : "easycall");
        conn.setAddress(Uri.fromParts("sip", addressVal, null), TelecomManager.PRESENTATION_ALLOWED);
        conn.setCallerDisplayName(callerName, TelecomManager.PRESENTATION_ALLOWED);
        conn.setInitializing();
        conn.setInitialized();
        conn.setRinging();

        activeConnection = conn;
        activeCallId = callId;
        return conn;
    }

    @Override
    public void onCreateIncomingConnectionFailed(PhoneAccountHandle connectionManagerPhoneAccount, ConnectionRequest request) {
        Bundle extras = extractCallExtras(request);
        String callId = extras.getString("callId", "");
        String callerName = extras.getString("callerName", "Incoming Call");
        String callerPhone = extras.getString("callerPhone", "");
        boolean isVideo = extras.getBoolean("isVideo", false);
        EasyCallService.presentIncomingCallUiStatic(getApplicationContext(), callId, callerName, callerPhone, isVideo);
    }

    private class EasyCallConnection extends Connection {
        private final String callId;
        private final String callerName;
        private final String callerPhone;
        private final boolean isVideo;

        EasyCallConnection(String callId, String callerName, String callerPhone, boolean isVideo) {
            this.callId = callId;
            this.callerName = callerName;
            this.callerPhone = callerPhone;
            this.isVideo = isVideo;
        }

        @Override
        public void onShowIncomingCallUi() {
            EasyCallService.presentIncomingCallUiStatic(
                getApplicationContext(),
                callId,
                callerName,
                callerPhone,
                isVideo
            );
        }

        @Override
        public void onAnswer() {
            handleAnswer();
        }

        @Override
        public void onAnswer(int videoState) {
            handleAnswer();
        }

        private void handleAnswer() {
            EasyCallService.markCallHandled(callId);
            EasyCallService.stopRingingStatic(getApplicationContext());
            try {
                setActive();
            } catch (Throwable ignored) {
            }
            try {
                Intent main = new Intent(getApplicationContext(), MainActivity.class);
                main.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                main.putExtra("incomingCallId", callId);
                main.putExtra("autoAcceptCallId", callId);
                getApplicationContext().startActivity(main);
            } catch (Throwable ignored) {
            }
        }

        @Override
        public void onReject() {
            handleReject();
        }

        @Override
        public void onReject(int rejectReason) {
            handleReject();
        }

        @Override
        public void onReject(String replyMessage) {
            handleReject();
        }

        private void handleReject() {
            EasyCallService.markCallHandled(callId);
            EasyCallService.stopRingingStatic(getApplicationContext());
            IncomingCallActivity.dismissIfCallMatches(callId);
            EasyCallService.declineCallStatic(getApplicationContext(), callId);
            if (activeConnection == this) {
                activeConnection = null;
                activeCallId = null;
            }
            try {
                setDisconnected(new DisconnectCause(DisconnectCause.REJECTED));
                destroy();
            } catch (Throwable ignored) {
            }
        }

        @Override
        public void onDisconnect() {
            if (activeConnection == this) {
                activeConnection = null;
                activeCallId = null;
            }
            try {
                setDisconnected(new DisconnectCause(DisconnectCause.LOCAL));
                destroy();
            } catch (Throwable ignored) {
            }
        }
    }
}
`,
      'utf8'
    );

    // 5b. Write IncomingCallActivity.java (instant native lock-screen & pop-up call UI)
    const incomingCallPath = path.join(srcDir, 'IncomingCallActivity.java');
    fs.writeFileSync(
      incomingCallPath,
      `package ${cfg.applicationId};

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
            inst.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (!inst.isFinishing()) {
                        inst.finish();
                    }
                }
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
        } catch (Throwable ignored) {
        }

        float dp = getResources().getDisplayMetrics().density;

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        GradientDrawable bg = new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[]{Color.parseColor("#0A1931"), Color.parseColor("#091324"), Color.parseColor("#060D1A")}
        );
        root.setBackground(bg);
        int padH = (int) (24 * dp);
        int padTop = (int) (56 * dp);
        int padBot = (int) (52 * dp);
        root.setPadding(padH, padTop, padH, padBot);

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

        btnRow.addView(createActionButton("Reject", Color.parseColor("#E11D48"), dp, new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                EasyCallService.markCallHandled(callId);
                EasyCallService.stopRingingStatic(IncomingCallActivity.this);
                Intent declineSvc = new Intent(IncomingCallActivity.this, EasyCallService.class);
                declineSvc.setAction(EasyCallService.ACTION_DECLINE_CALL);
                declineSvc.putExtra(EasyCallService.EXTRA_CALL_ID, callId);
                startService(declineSvc);
                finish();
            }
        }));

        View gap = new View(this);
        gap.setLayoutParams(new LinearLayout.LayoutParams((int) (88 * dp), 1));
        btnRow.addView(gap);

        btnRow.addView(createActionButton("Accept", Color.parseColor("#10B981"), dp, new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                EasyCallService.markCallHandled(callId);
                EasyCallService.stopRingingStatic(IncomingCallActivity.this);
                EasyCallConnectionService.setTelecomCallActive(callId);
                try {
                    if (Build.VERSION.SDK_INT >= 26) {
                        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
                        if (km != null) {
                            km.requestDismissKeyguard(IncomingCallActivity.this, null);
                        }
                    }
                } catch (Throwable ignored) {
                }
                Intent main = new Intent(IncomingCallActivity.this, MainActivity.class);
                main.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                main.putExtra("incomingCallId", callId);
                main.putExtra("autoAcceptCallId", callId);
                startActivity(main);
                finish();
            }
        }));

        root.addView(btnRow);
        setContentView(root);
        applyCallIntent(getIntent());
    }

    @Override
    protected void onResume() {
        super.onResume();
        EasyCallService.dismissCallOverlayStatic(this);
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

        if (badgeTv != null) {
            badgeTv.setText(isVideo ? "Incoming Video Call" : "Incoming Voice Call");
        }
        if (avatarTv != null) {
            String trimmedName = callerName.trim();
            String initial = "?";
            if (!trimmedName.isEmpty()) {
                String[] parts = trimmedName.split("\\\\s+");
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
        if (nameTv != null) {
            nameTv.setText(callerName);
        }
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
        circle.setText("Reject".equals(label) || "Decline".equals(label) ? "✕" : "✓");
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
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Throwable ignored) {
        }
        super.onDestroy();
    }
}
`,
      'utf8'
    );

    // 5c. Write BootReceiver.java (restarts background call listener after reboot or APK update)
    const bootReceiverPath = path.join(srcDir, 'BootReceiver.java');
    fs.writeFileSync(
      bootReceiverPath,
      `package ${cfg.applicationId};

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(EasyCallService.PREFS_NAME, Context.MODE_PRIVATE);
            String token = prefs.getString("authToken", "");
            if (token != null && !token.trim().isEmpty()) {
                Intent svc = new Intent(context, EasyCallService.class);
                svc.setAction(EasyCallService.ACTION_START);
                if (Build.VERSION.SDK_INT >= 26) {
                    context.startForegroundService(svc);
                } else {
                    context.startService(svc);
                }
            }
        } catch (Throwable ignored) {
        }
    }
}
`,
      'utf8'
    );

    // 6. Write MainActivity.java serving bundled assets/www/ on https://easycall.app/
    const mainActivityPath = path.join(srcDir, 'MainActivity.java');
    fs.writeFileSync(
      mainActivityPath,
      `package ${cfg.applicationId};

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.database.Cursor;
import android.graphics.Color;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.ContactsContract;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class MainActivity extends Activity {
    private static final String APP_ORIGIN = "https://easycall.app/";
    private static final String APP_HOST = "easycall.app";
    private static final String SERVER_HOST = "${escapeJavaString(serverHost)}";
    private static final int PERMISSION_REQUEST_CODE = 1001;
    private static final int FILE_CHOOSER_CODE = 1002;
    private static final int CALL_PERM_ONBOARDING_CODE = 1003;

    private static volatile String pendingAutoAcceptCallId = "";
    private static volatile String pendingNotificationTargetJson = "";

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private volatile boolean inCallAudioActive = false;
    private volatile boolean callSpeakerDesired = false;
    private volatile boolean callUserSpeakerOverride = false;
    private volatile boolean openFsiSettingsAfterNotifPrompt = false;
    private AudioDeviceCallback audioDeviceCallback = null;

    @SuppressWarnings("deprecation")
    @SuppressLint("SetJavaScriptEnabled")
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
        );
        handleCallLaunchIntent(getIntent());
        handleNotificationLaunchIntent(getIntent());

        try {
            final FrameLayout root = new FrameLayout(this);
            root.setBackgroundColor(Color.parseColor("#f8fafc"));
            root.setFitsSystemWindows(true);

            webView = new WebView(this);
            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(true);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
            webView.setNetworkAvailable(true);

            try {
                CookieManager cookieManager = CookieManager.getInstance();
                cookieManager.setAcceptCookie(true);
                cookieManager.setAcceptThirdPartyCookies(webView, true);
            } catch (Throwable ignored) {
            }

            webView.addJavascriptInterface(new EasyCallBridge(), "EasyCallNative");

            webView.setWebViewClient(new WebViewClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    try {
                        Uri uri = request != null ? request.getUrl() : null;
                        if (uri != null && APP_HOST.equalsIgnoreCase(uri.getHost())) {
                            return serveLocalAsset(uri.getPath());
                        }
                    } catch (Throwable ignored) {
                    }
                    return super.shouldInterceptRequest(view, request);
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    try {
                        Uri uri = request != null ? request.getUrl() : null;
                        if (uri == null) return false;
                        String host = uri.getHost() != null ? uri.getHost() : "";
                        if (APP_HOST.equalsIgnoreCase(host) || (!SERVER_HOST.isEmpty() && host.equalsIgnoreCase(SERVER_HOST))) {
                            return false;
                        }
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                        return true;
                    } catch (Throwable ignored) {
                        return false;
                    }
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    try {
                        CookieManager.getInstance().flush();
                    } catch (Throwable ignored) {
                    }
                }
            });

            webView.setWebChromeClient(new WebChromeClient() {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    if (request == null) return;
                    Uri origin = request.getOrigin();
                    String originHost = origin != null && origin.getHost() != null ? origin.getHost() : "";
                    final boolean allowed =
                        APP_HOST.equalsIgnoreCase(originHost) ||
                        (!SERVER_HOST.isEmpty() && originHost.equalsIgnoreCase(SERVER_HOST));

                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            try {
                                if (allowed) {
                                    request.grant(request.getResources());
                                } else {
                                    request.deny();
                                }
                            } catch (Throwable ignored) {
                            }
                        }
                    });
                }

                @Override
                public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                    if (filePathCallback != null) {
                        filePathCallback.onReceiveValue(null);
                    }
                    filePathCallback = callback;
                    try {
                        startActivityForResult(params.createIntent(), FILE_CHOOSER_CODE);
                        return true;
                    } catch (Throwable e) {
                        filePathCallback = null;
                        return false;
                    }
                }
            });

            root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            ));

            setContentView(root);

            root.post(new Runnable() {
                @Override
                public void run() {
                    try {
                        getWindow().setStatusBarColor(Color.parseColor("#ffffff"));
                        getWindow().setNavigationBarColor(Color.parseColor("#f8fafc"));
                        if (Build.VERSION.SDK_INT >= 30) {
                            WindowInsetsController ctrl = getWindow().getInsetsController();
                            if (ctrl != null) {
                                ctrl.setSystemBarsAppearance(
                                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                                    WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                                    WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                                );
                            }
                        } else {
                            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
                        }
                    } catch (Throwable ignored) {
                    }
                }
            });

            try {
                root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
                    @Override
                    public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                        try {
                            if (insets == null) return null;
                            if (Build.VERSION.SDK_INT >= 30) {
                                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                                if (bars != null) {
                                    v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                                }
                                return WindowInsets.CONSUMED;
                            } else {
                                v.setPadding(
                                    insets.getSystemWindowInsetLeft(),
                                    insets.getSystemWindowInsetTop(),
                                    insets.getSystemWindowInsetRight(),
                                    insets.getSystemWindowInsetBottom()
                                );
                                return insets.consumeSystemWindowInsets();
                            }
                        } catch (Throwable ignored) {
                            return insets;
                        }
                    }
                });
            } catch (Throwable ignored) {
            }

            try {
                SharedPreferences savedPrefs = getSharedPreferences(EasyCallService.PREFS_NAME, MODE_PRIVATE);
                String savedToken = savedPrefs.getString("authToken", "");
                if (savedToken != null && !savedToken.trim().isEmpty()) {
                    Intent svc = new Intent(MainActivity.this, EasyCallService.class);
                    svc.setAction(EasyCallService.ACTION_START);
                    if (Build.VERSION.SDK_INT >= 26) {
                        startForegroundService(svc);
                    } else {
                        startService(svc);
                    }
                }
            } catch (Throwable ignored) {
            }

            registerAudioDeviceWatcher();
            requestRuntimePermissions();
            webView.loadUrl(APP_ORIGIN);
        } catch (Throwable fatal) {
            TextView tv = new TextView(this);
            tv.setText("EASY CALL could not initialize WebView: " + String.valueOf(fatal.getMessage()));
            tv.setPadding(48, 96, 48, 48);
            tv.setTextColor(Color.BLACK);
            tv.setBackgroundColor(Color.WHITE);
            setContentView(tv);
        }
    }

    @Override
    protected void onDestroy() {
        EasyCallService.isAppForeground = false;
        unregisterAudioDeviceWatcher();
        super.onDestroy();
    }

    @Override
    protected void onResume() {
        super.onResume();
        EasyCallService.isAppForeground = true;
        if (webView != null) {
            webView.setNetworkAvailable(true);
            webView.onResume();
            webView.evaluateJavascript("window.dispatchEvent(new Event('easycall:resume'))", null);
        }
    }

    @Override
    protected void onPause() {
        EasyCallService.isAppForeground = false;
        try {
            CookieManager.getInstance().flush();
        } catch (Throwable ignored) {
        }
        super.onPause();
    }

    @Override
    protected void onStop() {
        EasyCallService.isAppForeground = false;
        try {
            CookieManager.getInstance().flush();
        } catch (Throwable ignored) {
        }
        super.onStop();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleCallLaunchIntent(intent);
        handleNotificationLaunchIntent(intent);
        if (webView != null) {
            webView.evaluateJavascript("window.dispatchEvent(new Event('easycall:resume'))", null);
        }
    }

    private void handleNotificationLaunchIntent(Intent intent) {
        if (intent == null) return;
        try {
            String targetType = intent.getStringExtra("openTargetType");
            String targetId = intent.getStringExtra("openTargetId");
            String notificationId = intent.getStringExtra("openNotificationId");
            if ((targetType != null && !targetType.trim().isEmpty()) || (notificationId != null && !notificationId.trim().isEmpty())) {
                org.json.JSONObject obj = new org.json.JSONObject();
                obj.put("targetType", targetType != null ? targetType.trim() : "notifications");
                obj.put("targetId", targetId != null ? targetId.trim() : "");
                obj.put("notificationId", notificationId != null ? notificationId.trim() : "");
                pendingNotificationTargetJson = obj.toString();
                intent.removeExtra("openTargetType");
                intent.removeExtra("openTargetId");
                intent.removeExtra("openNotificationId");
                if (webView != null) {
                    final String json = pendingNotificationTargetJson;
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('easycall:notification-open', { detail: " + json + " }))",
                        null
                    );
                }
            }
        } catch (Throwable ignored) {
        }
    }

    private void handleCallLaunchIntent(Intent intent) {
        if (intent == null) return;
        String acceptId = intent.getStringExtra("autoAcceptCallId");
        if (acceptId != null && !acceptId.trim().isEmpty()) {
            pendingAutoAcceptCallId = acceptId.trim();
            EasyCallService.markCallHandled(pendingAutoAcceptCallId);
            EasyCallService.stopRingingStatic(this);
            try {
                if (Build.VERSION.SDK_INT >= 26) {
                    KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
                    if (km != null) {
                        km.requestDismissKeyguard(this, null);
                    }
                }
            } catch (Throwable ignored) {
            }
            if (webView != null) {
                try {
                    org.json.JSONObject detail = new org.json.JSONObject();
                    detail.put("action", "accept");
                    detail.put("callId", pendingAutoAcceptCallId);
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('easycall:native-action', { detail: " + detail.toString() + " }))",
                        null
                    );
                } catch (Throwable ignored) {
                }
            }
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
            FileOutputStream fosTmp = new FileOutputStream(tmp);
            try {
                fosTmp.write(content.getBytes(StandardCharsets.UTF_8));
                fosTmp.getFD().sync();
            } finally {
                fosTmp.close();
            }
            if (!tmp.renameTo(target)) {
                FileOutputStream fosTarget = new FileOutputStream(target);
                try {
                    fosTarget.write(content.getBytes(StandardCharsets.UTF_8));
                    fosTarget.getFD().sync();
                } finally {
                    fosTarget.close();
                }
                try {
                    tmp.delete();
                } catch (Throwable ignored) {
                }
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
            FileInputStream fis = new FileInputStream(target);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            try {
                byte[] buf = new byte[8192];
                int n;
                while ((n = fis.read(buf)) != -1) {
                    bos.write(buf, 0, n);
                }
                return new String(bos.toByteArray(), StandardCharsets.UTF_8);
            } finally {
                fis.close();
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
        } catch (Throwable ignored) {
        }
    }

    private class EasyCallBridge {
        @JavascriptInterface
        public void setSessionAuth(final String serverUrl, final String token, final String userId) {
            try {
                SharedPreferences prefs = getSharedPreferences(EasyCallService.PREFS_NAME, MODE_PRIVATE);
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

                try {
                    CookieManager.getInstance().flush();
                } catch (Throwable ignored) {
                }

                String activeToken = prefs.getString("authToken", "");
                if (activeToken != null && !activeToken.trim().isEmpty()) {
                    EasyCallService.ensurePhoneAccount(MainActivity.this);
                    Intent svc = new Intent(MainActivity.this, EasyCallService.class);
                    svc.setAction(EasyCallService.ACTION_START);
                    if (Build.VERSION.SDK_INT >= 26) {
                        startForegroundService(svc);
                    } else {
                        startService(svc);
                    }
                }
            } catch (Throwable ignored) {
            }
        }

        @JavascriptInterface
        public String getSessionAuth() {
            try {
                SharedPreferences prefs = getSharedPreferences(EasyCallService.PREFS_NAME, MODE_PRIVATE);
                String tok = prefs.getString("authToken", "");
                return tok != null ? tok : "";
            } catch (Throwable ignored) {
                return "";
            }
        }

        @JavascriptInterface
        public String consumePendingAcceptCallId() {
            String val = pendingAutoAcceptCallId;
            pendingAutoAcceptCallId = "";
            return val != null ? val : "";
        }

        @JavascriptInterface
        public void setNotificationPrefsJson(final String json) {
            try {
                SharedPreferences prefs = getSharedPreferences(EasyCallService.PREFS_NAME, MODE_PRIVATE);
                prefs.edit().putString("notifPrefsJson", json != null ? json : "").commit();
            } catch (Throwable ignored) {
            }
        }

        @JavascriptInterface
        public String consumePendingNotificationTarget() {
            String val = pendingNotificationTargetJson;
            pendingNotificationTargetJson = "";
            return val != null ? val : "";
        }

        @JavascriptInterface
        public void clearSessionAuth() {
            try {
                SharedPreferences prefs = getSharedPreferences(EasyCallService.PREFS_NAME, MODE_PRIVATE);
                prefs.edit().remove("authToken").remove("userId").commit();
                try {
                    CookieManager.getInstance().flush();
                } catch (Throwable ignored) {
                }
                stopService(new Intent(MainActivity.this, EasyCallService.class));
            } catch (Throwable ignored) {
            }
        }

        @JavascriptInterface
        public void saveSelfProfile(final String json) {
            try {
                if (json == null || json.trim().isEmpty()) return;
                writeDurableStoreFile("easycall_self_profile_v1.json", json);
                SharedPreferences prefs = getSharedPreferences("easycall_history_store", MODE_PRIVATE);
                prefs.edit().putString("self_profile_v1", json).commit();
            } catch (Throwable ignored) {
            }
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
            } catch (Throwable ignored) {
            }
        }

        @JavascriptInterface
        public void saveHistorySnapshot(final String phoneKey, final String json) {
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
            } catch (Throwable ignored) {
            }
        }

        @JavascriptInterface
        public String getHistorySnapshot(final String phoneKey) {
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
        public void clearHistorySnapshot(final String phoneKey) {
            try {
                String safeKey = sanitizeHistoryKey(phoneKey);
                if (safeKey.isEmpty()) return;
                deleteDurableStoreFile("easycall_" + safeKey + ".json");
                SharedPreferences prefs = getSharedPreferences("easycall_history_store", MODE_PRIVATE);
                prefs.edit().remove(safeKey).commit();
            } catch (Throwable ignored) {
            }
        }

        @JavascriptInterface
        public void stopRinging() {
            EasyCallService.stopRingingStatic(MainActivity.this);
        }

        @JavascriptInterface
        public String getCallDisplayStatusJson() {
            try {
                boolean canOverlay = Build.VERSION.SDK_INT < 23 || android.provider.Settings.canDrawOverlays(MainActivity.this);
                boolean canFullScreen = true;
                boolean notifEnabled = true;
                android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    if (Build.VERSION.SDK_INT >= 24) {
                        notifEnabled = nm.areNotificationsEnabled();
                    }
                    if (Build.VERSION.SDK_INT >= 34) {
                        try {
                            Object res = android.app.NotificationManager.class.getMethod("canUseFullScreenIntent").invoke(nm);
                            canFullScreen = Boolean.TRUE.equals(res);
                        } catch (Throwable ignored) {
                        }
                    }
                }
                boolean ignoringBattery = true;
                if (Build.VERSION.SDK_INT >= 23) {
                    android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
                    if (pm != null) {
                        ignoringBattery = pm.isIgnoringBatteryOptimizations(getPackageName());
                    }
                }
                org.json.JSONObject obj = new org.json.JSONObject();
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
        public void openCallDisplayPermissions() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                        if (Build.VERSION.SDK_INT >= 26 && nm != null && !nm.areNotificationsEnabled()) {
                            Intent i = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                            i.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
                            startActivity(i);
                            return;
                        }
                        if (Build.VERSION.SDK_INT >= 34 && nm != null) {
                            boolean canFs = true;
                            try {
                                Object res = android.app.NotificationManager.class.getMethod("canUseFullScreenIntent").invoke(nm);
                                canFs = Boolean.TRUE.equals(res);
                            } catch (Throwable ignored) {
                            }
                            if (!canFs) {
                                Intent i = new Intent("android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT", Uri.parse("package:" + getPackageName()));
                                startActivity(i);
                                return;
                            }
                        }
                        if (Build.VERSION.SDK_INT >= 23 && !android.provider.Settings.canDrawOverlays(MainActivity.this)) {
                            Intent i = new Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()));
                            startActivity(i);
                            return;
                        }
                        if (Build.VERSION.SDK_INT >= 23) {
                            android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
                            if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
                                Intent i = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()));
                                startActivity(i);
                                return;
                            }
                        }
                        Intent i = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
                        startActivity(i);
                    } catch (Throwable ignored) {
                        try {
                            Intent fallback = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
                            startActivity(fallback);
                        } catch (Throwable ignored2) {
                        }
                    }
                }
            });
        }

        @JavascriptInterface
        public void openCallDisplayPermission(final String kind) {
            final String target = kind != null ? kind.trim().toLowerCase() : "";
            if (target.isEmpty()) {
                openCallDisplayPermissions();
                return;
            }
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if ("overlay".equals(target) && Build.VERSION.SDK_INT >= 23) {
                            Intent i = new Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()));
                            startActivity(i);
                            return;
                        }
                        if ("fullscreen".equals(target) && Build.VERSION.SDK_INT >= 34) {
                            Intent i = new Intent("android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT", Uri.parse("package:" + getPackageName()));
                            startActivity(i);
                            return;
                        }
                        if ("notifications".equals(target) && Build.VERSION.SDK_INT >= 26) {
                            Intent i = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                            i.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
                            startActivity(i);
                            return;
                        }
                        if ("battery".equals(target) && Build.VERSION.SDK_INT >= 23) {
                            Intent i = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()));
                            startActivity(i);
                            return;
                        }
                        if ("autostart".equals(target)) {
                            openOemAutostartOrDetails();
                            return;
                        }
                        Intent i = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
                        startActivity(i);
                    } catch (Throwable ignored) {
                        try {
                            Intent fallback = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
                            startActivity(fallback);
                        } catch (Throwable ignored2) {
                        }
                    }
                }
            });
        }

        @JavascriptInterface
        public String getFcmToken() {
            try {
                SharedPreferences prefs = getSharedPreferences(EasyCallService.PREFS_NAME, MODE_PRIVATE);
                String tok = prefs.getString("fcmToken", "");
                return tok != null ? tok.trim() : "";
            } catch (Throwable ignored) {
                return "";
            }
        }

        @JavascriptInterface
        public void requestIncomingCallPermissions() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        List<String> runtimeNeeded = new ArrayList<>();
                        if (Build.VERSION.SDK_INT >= 33) {
                            if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                                runtimeNeeded.add("android.permission.POST_NOTIFICATIONS");
                            }
                        }
                        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                            runtimeNeeded.add(Manifest.permission.RECORD_AUDIO);
                        }
                        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                            runtimeNeeded.add(Manifest.permission.CAMERA);
                        }
                        if (Build.VERSION.SDK_INT >= 31) {
                            if (checkSelfPermission("android.permission.BLUETOOTH_CONNECT") != PackageManager.PERMISSION_GRANTED) {
                                runtimeNeeded.add("android.permission.BLUETOOTH_CONNECT");
                            }
                        }

                        if (!runtimeNeeded.isEmpty()) {
                            openFsiSettingsAfterNotifPrompt = true;
                            requestPermissions(runtimeNeeded.toArray(new String[0]), CALL_PERM_ONBOARDING_CODE);
                            return;
                        }

                        openMissingNotificationOrFsiSettings();
                    } catch (Throwable ignored) {
                        openCallDisplayPermissions();
                    }
                }
            });
        }

        @JavascriptInterface
        public void setRingtone(final String ringtoneId) {
            try {
                SharedPreferences prefs = getSharedPreferences(EasyCallService.PREFS_NAME, MODE_PRIVATE);
                prefs.edit()
                    .putString("ringtoneId", ringtoneId != null ? ringtoneId.trim() : "imo_velvet")
                    .apply();
            } catch (Throwable ignored) {
            }
        }

        @JavascriptInterface
        public void setCallAudioMode(final boolean inCall, final boolean speakerOn) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    inCallAudioActive = inCall;
                    callSpeakerDesired = speakerOn;
                    if (!inCall) {
                        callUserSpeakerOverride = false;
                    }
                    applyCallAudioRouting(false);
                    if (inCall) {
                        EasyCallConnectionService.setTelecomCallActive(null);
                        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    } else {
                        EasyCallConnectionService.endTelecomCall(null);
                        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    }
                }
            });
        }

        @JavascriptInterface
        public void setSpeakerphone(final boolean speakerOn) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    callSpeakerDesired = speakerOn;
                    callUserSpeakerOverride = true;
                    applyCallAudioRouting(true);
                }
            });
        }

        @JavascriptInterface
        public String getDeviceContactsJson() {
            Cursor cursor = null;
            try {
                if (checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
                    return "[]";
                }
                cursor = getContentResolver().query(
                    ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                    new String[] { ContactsContract.CommonDataKinds.Phone.NUMBER },
                    null,
                    null,
                    null
                );
                if (cursor == null) {
                    return "[]";
                }
                java.util.LinkedHashSet<String> seen = new java.util.LinkedHashSet<>();
                org.json.JSONArray arr = new org.json.JSONArray();
                int idx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);
                while (idx >= 0 && cursor.moveToNext() && seen.size() < 1200) {
                    String num = cursor.getString(idx);
                    if (num != null) {
                        String trimmed = num.trim();
                        if (!trimmed.isEmpty() && seen.add(trimmed)) {
                            arr.put(trimmed);
                        }
                    }
                }
                return arr.toString();
            } catch (Throwable ignored) {
                return "[]";
            } finally {
                if (cursor != null) {
                    try {
                        cursor.close();
                    } catch (Throwable ignored) {
                    }
                }
            }
        }

        @JavascriptInterface
        public String getDeviceContactsWithNamesJson() {
            Cursor cursor = null;
            try {
                if (checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
                    return "[]";
                }
                cursor = getContentResolver().query(
                    ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                    new String[] {
                        ContactsContract.CommonDataKinds.Phone.NUMBER,
                        ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME
                    },
                    null,
                    null,
                    null
                );
                if (cursor == null) {
                    return "[]";
                }
                java.util.LinkedHashSet<String> seen = new java.util.LinkedHashSet<>();
                org.json.JSONArray arr = new org.json.JSONArray();
                int numIdx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);
                int nameIdx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME);
                while (numIdx >= 0 && cursor.moveToNext() && seen.size() < 1200) {
                    String num = cursor.getString(numIdx);
                    if (num != null) {
                        String trimmed = num.trim();
                        if (!trimmed.isEmpty() && seen.add(trimmed)) {
                            org.json.JSONObject obj = new org.json.JSONObject();
                            obj.put("number", trimmed);
                            String name = nameIdx >= 0 ? cursor.getString(nameIdx) : "";
                            obj.put("name", name != null ? name.trim() : "");
                            arr.put(obj);
                        }
                    }
                }
                return arr.toString();
            } catch (Throwable ignored) {
                return "[]";
            } finally {
                if (cursor != null) {
                    try {
                        cursor.close();
                    } catch (Throwable ignored) {
                    }
                }
            }
        }
    }

    private WebResourceResponse serveLocalAsset(String rawPath) {
        String rel = (rawPath == null || rawPath.isEmpty() || "/".equals(rawPath))
            ? "index.html"
            : rawPath.replaceAll("^/+", "");

        if (rel.contains("..")) {
            return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", null, new ByteArrayInputStream(new byte[0]));
        }

        AssetManager am = getAssets();
        String assetPath = "www/" + rel;
        InputStream stream = null;
        try {
            stream = am.open(assetPath);
        } catch (Exception e) {
            if (!rel.contains(".")) {
                rel = "index.html";
                assetPath = "www/index.html";
                try {
                    stream = am.open(assetPath);
                } catch (Exception ignored) {
                }
            }
        }

        if (stream == null) {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
        }

        String mime = guessMimeType(rel);
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", "https://easycall.app");
        headers.put("Cache-Control", "no-cache");
        return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, stream);
    }

    private static String guessMimeType(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".webmanifest")) return "application/manifest+json";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        return "application/octet-stream";
    }

    private void requestRuntimePermissions() {
        try {
            List<String> needed = new ArrayList<>();
            String[] perms = new String[] {
                Manifest.permission.CAMERA,
                Manifest.permission.RECORD_AUDIO,
                Manifest.permission.READ_CONTACTS
            };
            for (String p : perms) {
                if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) {
                    needed.add(p);
                }
            }
            if (Build.VERSION.SDK_INT >= 31) {
                if (checkSelfPermission("android.permission.BLUETOOTH_CONNECT") != PackageManager.PERMISSION_GRANTED) {
                    needed.add("android.permission.BLUETOOTH_CONNECT");
                }
            }
            if (Build.VERSION.SDK_INT >= 33) {
                if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                    needed.add("android.permission.POST_NOTIFICATIONS");
                }
            }
            if (!needed.isEmpty()) {
                requestPermissions(needed.toArray(new String[0]), PERMISSION_REQUEST_CODE);
            }
        } catch (Throwable ignored) {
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
            } catch (Throwable ignored) {
            }
        }
        try {
            startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
        } catch (Throwable ignored) {
        }
    }

    private void openMissingNotificationOrFsiSettings() {
        try {
            android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= 24 && nm != null && !nm.areNotificationsEnabled()) {
                Intent i = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                i.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
                startActivity(i);
                return;
            }
            if (Build.VERSION.SDK_INT >= 34 && nm != null) {
                boolean canFs = true;
                try {
                    Object res = android.app.NotificationManager.class.getMethod("canUseFullScreenIntent").invoke(nm);
                    canFs = Boolean.TRUE.equals(res);
                } catch (Throwable ignored) {
                }
                if (!canFs) {
                    Intent i = new Intent("android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT", Uri.parse("package:" + getPackageName()));
                    startActivity(i);
                    return;
                }
            }
            if (Build.VERSION.SDK_INT >= 23 && !android.provider.Settings.canDrawOverlays(MainActivity.this)) {
                Intent i = new Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()));
                startActivity(i);
                return;
            }
            if (Build.VERSION.SDK_INT >= 23) {
                android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
                    Intent i = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()));
                    startActivity(i);
                    return;
                }
            }
            if (webView != null) {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('easycall:permissions-updated'))",
                    null
                );
            }
        } catch (Throwable ignored) {
        }
    }

    private void registerAudioDeviceWatcher() {
        if (Build.VERSION.SDK_INT < 23 || audioDeviceCallback != null) return;
        try {
            final AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            audioDeviceCallback = new AudioDeviceCallback() {
                @Override
                public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
                    if (inCallAudioActive) {
                        new Handler(Looper.getMainLooper()).post(new Runnable() {
                            @Override
                            public void run() {
                                applyCallAudioRouting(false);
                            }
                        });
                    }
                }

                @Override
                public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
                    if (inCallAudioActive) {
                        new Handler(Looper.getMainLooper()).post(new Runnable() {
                            @Override
                            public void run() {
                                applyCallAudioRouting(false);
                            }
                        });
                    }
                }
            };
            am.registerAudioDeviceCallback(audioDeviceCallback, new Handler(Looper.getMainLooper()));
        } catch (Throwable ignored) {
        }
    }

    private void unregisterAudioDeviceWatcher() {
        if (Build.VERSION.SDK_INT < 23 || audioDeviceCallback == null) return;
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                am.unregisterAudioDeviceCallback(audioDeviceCallback);
            }
        } catch (Throwable ignored) {
        }
        audioDeviceCallback = null;
    }

    private void notifyWebAudioRoute(final boolean speakerActive, final String routeName) {
        if (webView == null) return;
        try {
            final String safeRoute = routeName != null ? routeName : "earpiece";
            webView.post(new Runnable() {
                @Override
                public void run() {
                    if (webView == null) return;
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('easycall:audio-route', { detail: { speakerOn: "
                            + (speakerActive ? "true" : "false")
                            + ", route: '" + safeRoute + "' } }))",
                        null
                    );
                }
            });
        } catch (Throwable ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    private void applyCallAudioRouting(boolean explicitUserToggle) {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;

            if (!inCallAudioActive) {
                if (Build.VERSION.SDK_INT >= 31) {
                    try {
                        AudioManager.class.getMethod("clearCommunicationDevice").invoke(am);
                    } catch (Throwable ignored) {
                    }
                }
                try {
                    am.stopBluetoothSco();
                    am.setBluetoothScoOn(false);
                } catch (Throwable ignored) {
                }
                am.setSpeakerphoneOn(false);
                am.setMode(AudioManager.MODE_NORMAL);
                am.abandonAudioFocus(null);
                notifyWebAudioRoute(false, "earpiece");
                return;
            }

            am.requestAudioFocus(null, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
            am.setMode(AudioManager.MODE_IN_COMMUNICATION);

            if (Build.VERSION.SDK_INT >= 31) {
                try {
                    @SuppressWarnings("unchecked")
                    List<AudioDeviceInfo> devices = (List<AudioDeviceInfo>) AudioManager.class
                        .getMethod("getAvailableCommunicationDevices")
                        .invoke(am);
                    if (devices != null && !devices.isEmpty()) {
                        AudioDeviceInfo speakerDev = null;
                        AudioDeviceInfo btDev = null;
                        AudioDeviceInfo wiredDev = null;
                        AudioDeviceInfo earpieceDev = null;
                        for (AudioDeviceInfo dev : devices) {
                            if (dev == null) continue;
                            int dtype = dev.getType();
                            if (dtype == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER && speakerDev == null) {
                                speakerDev = dev;
                            } else if ((dtype == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || dtype == 26 /* TYPE_BLE_HEADSET */) && btDev == null) {
                                btDev = dev;
                            } else if ((dtype == AudioDeviceInfo.TYPE_WIRED_HEADSET || dtype == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || dtype == AudioDeviceInfo.TYPE_USB_HEADSET) && wiredDev == null) {
                                wiredDev = dev;
                            } else if (dtype == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE && earpieceDev == null) {
                                earpieceDev = dev;
                            }
                        }

                        AudioDeviceInfo chosen = null;
                        String chosenRoute = "earpiece";
                        boolean actualSpeaker = false;

                        if (explicitUserToggle) {
                            if (callSpeakerDesired && speakerDev != null) {
                                chosen = speakerDev;
                                chosenRoute = "speaker";
                                actualSpeaker = true;
                            } else if (btDev != null) {
                                chosen = btDev;
                                chosenRoute = "bluetooth";
                            } else if (wiredDev != null) {
                                chosen = wiredDev;
                                chosenRoute = "wired";
                            } else if (earpieceDev != null) {
                                chosen = earpieceDev;
                                chosenRoute = "earpiece";
                            }
                        } else if (!callUserSpeakerOverride && (btDev != null || wiredDev != null)) {
                            if (btDev != null) {
                                chosen = btDev;
                                chosenRoute = "bluetooth";
                            } else {
                                chosen = wiredDev;
                                chosenRoute = "wired";
                            }
                            callSpeakerDesired = false;
                        } else if (callSpeakerDesired && speakerDev != null) {
                            chosen = speakerDev;
                            chosenRoute = "speaker";
                            actualSpeaker = true;
                        } else if (btDev != null) {
                            chosen = btDev;
                            chosenRoute = "bluetooth";
                        } else if (wiredDev != null) {
                            chosen = wiredDev;
                            chosenRoute = "wired";
                        } else if (earpieceDev != null) {
                            chosen = earpieceDev;
                            chosenRoute = "earpiece";
                        }

                        if (chosen != null) {
                            AudioManager.class
                                .getMethod("setCommunicationDevice", AudioDeviceInfo.class)
                                .invoke(am, chosen);
                            am.setSpeakerphoneOn(actualSpeaker);
                            notifyWebAudioRoute(actualSpeaker, chosenRoute);
                            return;
                        }
                    }
                } catch (Throwable ignored) {
                }
            }

            boolean hasWired = false;
            boolean hasBt = false;
            try {
                AudioDeviceInfo[] outs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
                if (outs != null) {
                    for (AudioDeviceInfo dev : outs) {
                        if (dev == null) continue;
                        int dtype = dev.getType();
                        if (dtype == AudioDeviceInfo.TYPE_WIRED_HEADSET || dtype == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || dtype == AudioDeviceInfo.TYPE_USB_HEADSET) {
                            hasWired = true;
                        } else if (dtype == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || dtype == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) {
                            hasBt = true;
                        }
                    }
                }
            } catch (Throwable ignored) {
            }

            if (!explicitUserToggle && !callUserSpeakerOverride && (hasBt || hasWired)) {
                callSpeakerDesired = false;
            }

            boolean useSpeaker = callSpeakerDesired;
            if (useSpeaker) {
                try {
                    am.stopBluetoothSco();
                    am.setBluetoothScoOn(false);
                } catch (Throwable ignored) {
                }
                am.setSpeakerphoneOn(true);
                notifyWebAudioRoute(true, "speaker");
            } else if (hasBt) {
                am.setSpeakerphoneOn(false);
                try {
                    am.startBluetoothSco();
                    am.setBluetoothScoOn(true);
                } catch (Throwable ignored) {
                }
                notifyWebAudioRoute(false, "bluetooth");
            } else {
                try {
                    am.stopBluetoothSco();
                    am.setBluetoothScoOn(false);
                } catch (Throwable ignored) {
                }
                am.setSpeakerphoneOn(false);
                notifyWebAudioRoute(false, hasWired ? "wired" : "earpiece");
            }
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == CALL_PERM_ONBOARDING_CODE) {
            boolean shouldOpenFsi = openFsiSettingsAfterNotifPrompt;
            openFsiSettingsAfterNotifPrompt = false;
            if (shouldOpenFsi) {
                openMissingNotificationOrFsiSettings();
            }
        }
        if ((requestCode == PERMISSION_REQUEST_CODE || requestCode == CALL_PERM_ONBOARDING_CODE) && webView != null) {
            try {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('easycall:permissions-updated'))",
                    null
                );
            } catch (Throwable ignored) {
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_CODE) {
            if (filePathCallback != null) {
                Uri[] results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
`,
      'utf8'
    );

    // 7. Compile resources with aapt2
    const resZip = path.join(workDir, 'res.zip');
    await execFileAsync(tc.aapt2Path, ['compile', '--dir', resDir, '-o', resZip]);

    // 8. Link resources + AndroidManifest + bundled assets/www into unsigned.apk
    const unsignedApk = path.join(workDir, 'unsigned.apk');
    await execFileAsync(tc.aapt2Path, [
      'link',
      '-o',
      unsignedApk,
      '-I',
      tc.androidJarPath,
      '--manifest',
      manifestPath,
      '-R',
      resZip,
      '-A',
      assetsDir,
      '--java',
      genDir,
      '--min-sdk-version',
      '24',
      '--target-sdk-version',
      '33',
      '--auto-add-overlay',
    ]);

    // 9. Compile Java sources (R.java + EasyCallService.java + EasyCallConnectionService.java + IncomingCallActivity.java + BootReceiver.java + MainActivity.java)
    const rJavaPath = path.join(genDir, pkgRelPath, 'R.java');
    const javaSources = [servicePath, connectionServicePath, incomingCallPath, bootReceiverPath, mainActivityPath];
    if (fs.existsSync(rJavaPath)) {
      javaSources.unshift(rJavaPath);
    }
    await execFileAsync('javac', [
      '--release',
      '11',
      '-classpath',
      tc.androidJarPath,
      '-d',
      classesDir,
      ...javaSources,
    ]);

    // 9. Convert .class files to Dalvik classes.dex with d8
    const classFiles = collectClassFiles(classesDir);
    await execFileAsync(tc.d8Path, ['--min-api', '24', '--output', dexDir, ...classFiles]);

    // 10. Insert classes.dex into unsigned.apk preserving existing ZipInfo
    const dexPath = path.join(dexDir, 'classes.dex');
    const mergedApk = path.join(workDir, 'merged.apk');
    await execFileAsync('python3', [
      '-c',
      `import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'r') as zin, zipfile.ZipFile(sys.argv[3], 'w') as zout:
    for info in zin.infolist():
        zout.writestr(info, zin.read(info.filename))
    zout.write(sys.argv[2], 'classes.dex', compress_type=zipfile.ZIP_DEFLATED)`,
      unsignedApk,
      dexPath,
      mergedApk,
    ]);

    // 11. Align APK with zipalign
    const alignedApk = path.join(workDir, 'aligned.apk');
    await execFileAsync(tc.zipalignPath, ['-f', '-p', '4', mergedApk, alignedApk]);

    // 12. Sign APK with apksigner
    const { keystorePath, pass } = await ensureSigningKeystore(buildsDir);
    await execFileAsync(tc.apksignerPath, [
      'sign',
      '--ks',
      keystorePath,
      '--ks-key-alias',
      'easycall',
      '--ks-pass',
      `pass:${pass}`,
      '--key-pass',
      `pass:${pass}`,
      '--out',
      outputApkPath,
      alignedApk,
    ]);

    await execFileAsync(tc.apksignerPath, ['verify', outputApkPath]);

    const stat = fs.statSync(outputApkPath);
    return { sizeBytes: stat.size };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
