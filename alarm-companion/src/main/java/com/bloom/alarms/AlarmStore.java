package com.bloom.alarms;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import java.util.ArrayList;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class AlarmStore {
    private static final int PENDING_FLAGS = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
    private static final long MISSED_ALARM_MS = 120_000;
    private static final int CACHE_FORMAT = 3;
    static final String AT = "alarm-at";

    private AlarmStore() {}

    private static SharedPreferences state(Context context) {
        return context.getSharedPreferences("alarm-schedule", Context.MODE_PRIVATE);
    }

    static String link(Context context) { return state(context).getString("link", ""); }
    static String etag(Context context) { return state(context).getString("etag", ""); }
    static boolean freshFormat(Context context) { return state(context).getInt("cacheFormat", 0) == CACHE_FORMAT; }
    static long generation(Context context) { return state(context).getLong("generation", 0); }
    static long lastSync(Context context) { return state(context).getLong("syncedAt", 0); }
    static long armedAt(Context context) { return state(context).getLong("armedAt", 0); }
    static boolean truncated(Context context) { return state(context).getBoolean("truncated", false); }
    static long latestScheduled(Context context) {
        long latest = 0;
        try {
            JSONArray times = new JSONArray(state(context).getString("times", "[]"));
            for (int index = 0; index < times.length(); index++) latest = Math.max(latest, times.getLong(index));
        } catch (JSONException ignored) {}
        return latest;
    }
    static String deviceId(Context context) { return state(context).getString("deviceId", ""); }
    static String lastVoiceMode(Context context) { return state(context).getString("lastVoiceMode", ""); }

    static void lastVoiceMode(Context context, String mode) {
        state(context).edit().putString("lastVoiceMode", mode).apply();
    }
    static boolean fullScreen(Context context) { return state(context).getBoolean("fullScreen", false); }

    static void fullScreen(Context context, boolean enabled) {
        state(context).edit().putBoolean("fullScreen", enabled).apply();
    }
    static boolean unlockedScreen(Context context) { return state(context).getBoolean("unlockedScreen", false); }

    static void unlockedScreen(Context context, boolean enabled) {
        state(context).edit().putBoolean("unlockedScreen", enabled).apply();
    }

    static String speechLanguage(Context context) {
        String fallback = fullScreen(context) || unlockedScreen(context)
                ? ("te".equals(Locale.getDefault().getLanguage()) ? "te" : "en") : "";
        return state(context).getString("speechLanguage", fallback);
    }

    static void speechLanguage(Context context, String language) {
        state(context).edit().putString("speechLanguage", language).apply();
    }

    static boolean repeatSpeech(Context context) { return state(context).getBoolean("repeatSpeech", false); }

    static void repeatSpeech(Context context, boolean enabled) {
        state(context).edit().putBoolean("repeatSpeech", enabled).apply();
    }

    static boolean alarmTone(Context context) { return state(context).getBoolean("alarmTone", false); }

    static void alarmTone(Context context, boolean enabled) {
        state(context).edit().putBoolean("alarmTone", enabled).apply();
    }

    static AlarmOptions managedOptions(Context context) {
        String saved = state(context).getString("alarmSettings", "");
        if (saved.isEmpty()) return null;
        try {
            return AlarmOptions.parse(new JSONObject(saved));
        } catch (JSONException ignored) {
            return null;
        }
    }

    static void replace(Context context, String link, JSONArray times, JSONObject messages, JSONObject details, String etag,
                        String deviceId, JSONObject settings, boolean truncated) {
        SharedPreferences.Editor change = state(context).edit().putString("link", link)
                .putString("times", times.toString()).putString("messages", messages.toString())
                .putString("details", details.toString())
                .putString("etag", etag == null ? "" : etag).putString("deviceId", deviceId).putInt("cacheFormat", CACHE_FORMAT)
                .putBoolean("truncated", truncated);
        if (settings == null) change.remove("alarmSettings");
        else change.putString("alarmSettings", settings.toString());
        if (!link.equals(link(context))) {
            change.putLong("generation", generation(context) + 1).remove("lastFired").remove("lastVoiceMode");
        }
        change.apply();
        checked(context);
        SyncJob.schedule(context);
    }

    static void checked(Context context) {
        state(context).edit().putLong("syncedAt", System.currentTimeMillis()).apply();
        arm(context);
    }

    static void disconnect(Context context) {
        AlarmSpeechService.stopPrevious();
        context.getSystemService(NotificationManager.class).cancel(AlarmReceiver.NOTICE);
        state(context).edit().remove("link").remove("times").remove("messages").remove("details").remove("etag").remove("syncedAt")
                .remove("deviceId").remove("alarmSettings").remove("cacheFormat").remove("lastVoiceMode").remove("truncated")
                .remove("lastFired").remove("testAt").putLong("generation", generation(context) + 1).apply();
        SyncJob.cancel(context);
        arm(context);
    }

    static void addTest(Context context) {
        state(context).edit().putLong("testAt", System.currentTimeMillis() + 45_000).apply();
        arm(context);
    }

    static boolean exactAllowed(Context context) {
        return Build.VERSION.SDK_INT < 31 || context.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    static boolean notificationsAllowed(Context context) {
        return context.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }

    private static long next(Context context) {
        SharedPreferences saved = state(context);
        long now = System.currentTimeMillis();
        long lastFired = saved.getLong("lastFired", 0);
        long test = saved.getLong("testAt", 0);
        long first = test > now ? test : 0;
        try {
            JSONArray times = new JSONArray(saved.getString("times", "[]"));
            for (int index = 0; index < times.length(); index++) {
                long time = times.getLong(index);
                if (time > now && time > lastFired && (first == 0 || time < first)) first = time;
            }
        } catch (JSONException ignored) {
            // A corrupt cache never arms a reminder. Sync will replace it.
        }
        return first;
    }

    static void arm(Context context) {
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        long at = exactAllowed(context) && notificationsAllowed(context) ? next(context) : 0;
        Intent intent = new Intent(context, AlarmReceiver.class).putExtra(AT, at);
        PendingIntent alarm = PendingIntent.getBroadcast(context, 0, intent, PENDING_FLAGS);
        try {
            if (at == 0) manager.cancel(alarm);
            else {
                Intent open = new Intent(context, MainActivity.class);
                PendingIntent show = PendingIntent.getActivity(context, 0, open, PENDING_FLAGS);
                manager.setAlarmClock(new AlarmManager.AlarmClockInfo(at, show), alarm);
            }
        } catch (SecurityException e) {
            at = 0;
            manager.cancel(alarm);
        }
        state(context).edit().putLong("armedAt", at).apply();
    }

    static final class Alert {
        final String title;
        final String note;
        final String speech;
        final String itemSpeech;
        final boolean test;
        final boolean detailed;

        Alert(String title, String note, String speech, String itemSpeech, boolean test, boolean detailed) {
            this.title = title;
            this.note = note;
            this.speech = speech;
            this.itemSpeech = itemSpeech;
            this.test = test;
            this.detailed = detailed;
        }
    }

    private static Alert readAlert(SharedPreferences saved, long at, boolean test) {
        if (test) return new Alert("Bloom test alarm", "", "", "", true, false);
        String key = Long.toString(at);
        String message = "";
        try {
            message = new JSONObject(saved.getString("messages", "{}")).optString(key, "");
        } catch (JSONException ignored) {
            // Missing speech must not stop delivery.
        }
        try {
            JSONArray group = new JSONObject(saved.getString("details", "{}")).optJSONArray(key);
            if (group != null && group.length() == 1) {
                JSONObject entry = group.getJSONObject(0);
                return new Alert(entry.getString("title"), entry.getString("note"), message, AlarmVoice.itemMessage(group), false, true);
            }
            if (group != null && group.length() > 1) {
                ArrayList<String> items = new ArrayList<>();
                for (int index = 0; index < group.length(); index++) {
                    JSONObject entry = group.getJSONObject(index);
                    String title = entry.getString("title");
                    String note = entry.getString("note");
                    items.add(note.isEmpty() ? title : title + "\n" + note);
                }
                return new Alert("Bloom reminders", String.join("\n\n", items), message, AlarmVoice.itemMessage(group), false, true);
            }
        } catch (JSONException ignored) {
            // A corrupt preview must not stop delivery.
        }
        return new Alert("Bloom reminder", "", message, message, false, false);
    }

    static Alert consume(Context context, long at) {
        if (at == 0 || at != armedAt(context)) return null;
        long now = System.currentTimeMillis();
        if (at > now + 1000 || now - at > MISSED_ALARM_MS) {
            arm(context);
            return null;
        }
        SharedPreferences saved = state(context);
        boolean isTest = at == saved.getLong("testAt", 0);
        Alert alert = readAlert(saved, at, isTest);
        SharedPreferences.Editor update = saved.edit().putLong("armedAt", 0);
        if (isTest) update.remove("testAt");
        else update.putLong("lastFired", at);
        update.apply();
        arm(context);
        return alert;
    }
}
