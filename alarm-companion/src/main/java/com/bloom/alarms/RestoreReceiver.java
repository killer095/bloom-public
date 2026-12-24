package com.bloom.alarms;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class RestoreReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        AlarmStore.arm(context);
        if (!AlarmStore.link(context).isEmpty()) SyncJob.schedule(context);
    }
}
