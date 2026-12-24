package com.bloom.alarms;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.KeyguardManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

public final class AlarmReceiver extends BroadcastReceiver {
    static final int NOTICE = 413;
    private static final String DISMISS = "com.bloom.alarms.DISMISS";
    private static final String TONE = "bloom-alarms";
    private static final String QUIET = "bloom-full-screen";

    static void channel(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(TONE, "Bloom alarms", NotificationManager.IMPORTANCE_HIGH);
        AudioAttributes sound = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build();
        channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM), sound);
        channel.enableVibration(true);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
        NotificationChannel quiet = new NotificationChannel(QUIET, "Bloom quiet alerts", NotificationManager.IMPORTANCE_HIGH);
        quiet.setSound(null, null);
        quiet.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(quiet);
    }

    @Override public void onReceive(Context context, Intent intent) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        long at = intent.getLongExtra(AlarmStore.AT, 0);
        if (DISMISS.equals(intent.getAction())) {
            AlarmSpeechService.dismiss(at);
            manager.cancel(NOTICE);
            RingingActivity.dismissActive(at);
            return;
        }
        AlarmStore.Alert alert = AlarmStore.consume(context, at);
        if (alert == null || !AlarmStore.notificationsAllowed(context)) return;
        channel(context);
        AlarmSpeechService.stopPrevious();
        AlarmOptions managed = AlarmStore.managedOptions(context);
        boolean locked = context.getSystemService(KeyguardManager.class).isKeyguardLocked()
                || !context.getSystemService(PowerManager.class).isInteractive();
        boolean openLocked = locked && (managed == null ? AlarmStore.fullScreen(context) : managed.locked)
                && (Build.VERSION.SDK_INT < 34 || manager.canUseFullScreenIntent());
        boolean openUnlocked = !locked && (managed == null ? AlarmStore.unlockedScreen(context) : managed.unlocked)
                && Settings.canDrawOverlays(context);
        boolean tone = managed == null ? !(openLocked || openUnlocked) || AlarmStore.alarmTone(context) : managed.tone;
        boolean allowLockDetails = managed != null && managed.lockDetails;
        boolean showDetails = alert.detailed && (!locked || allowLockDetails);
        String channelId = tone ? TONE : QUIET;
        if (manager.getNotificationChannel(channelId).getImportance() == NotificationManager.IMPORTANCE_NONE) return;

        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        Intent display = new Intent(context, RingingActivity.class).putExtra("title", alert.title)
                .putExtra("note", alert.note)
                .putExtra("test", alert.test)
                .putExtra("detailed", alert.detailed)
                .putExtra("lockDetails", allowLockDetails)
                .putExtra("speech", alert.speech)
                .putExtra("managedSpeech", managed != null)
                .putExtra(AlarmStore.AT, at)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent open = PendingIntent.getActivity(context, NOTICE, display, flags);
        PendingIntent stop = PendingIntent.getBroadcast(context, NOTICE,
                new Intent(context, AlarmReceiver.class).setAction(DISMISS).putExtra(AlarmStore.AT, at), flags);
        String body = showDetails && !alert.note.isEmpty() ? alert.note : "Scheduled on this phone";
        Notification.Builder notification = new Notification.Builder(context, channelId)
                .setSmallIcon(R.drawable.ic_alarm)
                .setContentTitle(alert.detailed && !showDetails ? "Bloom reminder" : alert.title)
                .setContentText(body)
                .setCategory(Notification.CATEGORY_ALARM)
                .setVisibility(showDetails && !allowLockDetails ? Notification.VISIBILITY_SECRET : Notification.VISIBILITY_PUBLIC)
                .setContentIntent(open)
                .setOnlyAlertOnce(true)
                .addAction(new Notification.Action.Builder(null, "Dismiss", stop).build());
        if (showDetails && !alert.note.isEmpty()) notification.setStyle(new Notification.BigTextStyle().bigText(body));
        if (managed == null && !AlarmStore.speechLanguage(context).isEmpty()) {
            notification.addAction(new Notification.Action.Builder(null, "Read aloud", open).build());
        }
        if (managed != null ? managed.repeat : AlarmStore.repeatSpeech(context)) notification.setDeleteIntent(stop);
        else notification.setTimeoutAfter(120_000);
        if (openLocked) {
            Intent lockedDisplay = new Intent(display).putExtra("lockedLaunch", true);
            notification.setFullScreenIntent(PendingIntent.getActivity(context, NOTICE + 1, lockedDisplay, flags), true);
        }
        Notification notice = notification.build();
        manager.cancel(NOTICE);
        manager.notify(NOTICE, notice);
        if (managed != null && !managed.language.isEmpty()) {
            String phrase = AlarmVoice.selectedMessage(managed.language, managed.speechContent, alert.test, alert.speech, alert.itemSpeech);
            if (!alert.test) AlarmStore.lastVoiceMode(context,
                    "item".equals(managed.speechContent) && alert.itemSpeech.isEmpty() ? "missing"
                            : managed.speechContent.isEmpty() ? "saved" : managed.speechContent);
            try {
                context.startForegroundService(new Intent(context, AlarmSpeechService.class).putExtra("notice", notice)
                        .putExtra(AlarmStore.AT, at).putExtra("language", managed.language)
                        .putExtra("repeat", managed.repeat).putExtra("speech", phrase));
            } catch (IllegalStateException | SecurityException ignored) {
                // Keep the notification available if Android prevents background speech.
            }
        }
        if (openUnlocked) {
            try {
                context.startActivity(display);
            } catch (SecurityException ignored) {
                // Android can restrict activity launches. The notification remains available.
            }
        }
    }
}
