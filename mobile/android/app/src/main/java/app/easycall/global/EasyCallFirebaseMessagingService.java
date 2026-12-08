package app.easycall.global;

import android.content.SharedPreferences;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public class EasyCallFirebaseMessagingService extends FirebaseMessagingService {

    @Override
    public void onNewToken(String token) {
        super.onNewToken(token);
        if (token == null || token.trim().isEmpty()) return;
        String clean = token.trim();
        SharedPreferences prefs = getSharedPreferences(CallNotificationHelper.PREFS_NAME, MODE_PRIVATE);
        prefs.edit().putString("fcmToken", clean).apply();
        CallNotificationHelper.uploadFcmTokenIfAuthenticated(this, clean);
        MainActivity.notifyFcmTokenUpdated(clean);
    }

    @Override
    public void onMessageReceived(RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        Map<String, String> data = remoteMessage.getData();
        if (data == null || data.isEmpty()) return;

        String type = data.get("type");
        if (type == null) return;

        if ("call:incoming".equals(type)) {
            CallNotificationHelper.showIncomingCall(this, data);
        } else if ("call:ended".equals(type) || "call:rejected".equals(type) || "call:accepted".equals(type)) {
            String callId = data.get("callId");
            CallNotificationHelper.handleCallEndedSignal(this, callId != null ? callId : "");
        } else if ("chat:message".equals(type)) {
            CallNotificationHelper.showMessageNotification(this, data);
        }
    }
}
