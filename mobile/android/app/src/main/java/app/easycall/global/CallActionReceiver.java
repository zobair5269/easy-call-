package app.easycall.global;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class CallActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (CallNotificationHelper.ACTION_DECLINE_CALL.equals(intent.getAction())) {
            String callId = intent.getStringExtra(CallNotificationHelper.EXTRA_CALL_ID);
            CallNotificationHelper.markCallHandled(callId);
            CallNotificationHelper.stopRinging(context);
            IncomingCallActivity.dismissIfCallMatches(callId);
            CallNotificationHelper.declineCallOnServer(context, callId);
        }
    }
}
