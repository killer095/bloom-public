package com.bloom.alarms;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

final class AlarmFeed {
    private static final int MAX_BYTES = 2 * 1024 * 1024;
    private static final int MAX_ALARMS = 350;
    private static final long WINDOW_MS = 8L * 24 * 60 * 60 * 1000;
    private static final ExecutorService network = Executors.newSingleThreadExecutor();
    private static final Handler main = new Handler(Looper.getMainLooper());

    interface ResultHandler {
        void complete(String message);
    }

    private AlarmFeed() {}

    private static final class Schedule {
        final JSONArray times = new JSONArray();
        final JSONObject messages = new JSONObject();
        final JSONObject details = new JSONObject();
        boolean truncated;
        String deviceId = "";
        JSONObject settings;
    }

    static String link(String input) {
        URI uri = URI.create(input.trim());
        String host = uri.getHost();
        if (!"https".equals(uri.getScheme())
                || !BuildConfig.BLOOM_ALARM_HOST.equals(host)
                || uri.getUserInfo() != null || uri.getPort() != -1 || uri.getQuery() != null
                || uri.getFragment() != null || !uri.getRawPath().matches("/alarms/(device/)?[0-9a-f]{64}\\.json")) {
            throw new IllegalArgumentException("Paste a private alarm link copied from Bloom.");
        }
        return uri.toASCIIString();
    }

    private static String read(InputStream stream) throws IOException {
        try (InputStream input = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (out.size() + count > MAX_BYTES) throw new IOException("Alarm schedule too large");
                out.write(buffer, 0, count);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    private static Schedule parse(String body, long now, boolean androidDevice) throws JSONException {
        JSONObject data = new JSONObject(body);
        if (data.getInt("version") != 1) throw new JSONException("Unknown version");
        JSONArray entries = data.getJSONArray("alarms");
        if (entries.length() > MAX_ALARMS) throw new JSONException("Too many alarms");
        Set<String> ids = new HashSet<>();
        Set<Long> times = new TreeSet<>();
        TreeMap<Long, Set<String>> speech = new TreeMap<>();
        Schedule result = new Schedule();
        result.truncated = data.optBoolean("truncated", entries.length() >= 35);
        for (int index = 0; index < entries.length(); index++) {
            JSONObject entry = entries.getJSONObject(index);
            String id = entry.getString("id");
            long at = entry.getLong("at");
            if (!id.matches("[a-zA-Z0-9-]{1,150}-[0-9]{4}-[0-9]{2}-[0-9]{2}")
                    || !ids.add(id) || entry.getLong("revision") < 1 || at > now + WINDOW_MS) {
                throw new JSONException("Invalid alarm entry");
            }
            if (at <= now) continue;
            times.add(at);
            String message = androidDevice ? entry.optString("speech", "").trim() : "";
            if (message.length() > 360) throw new JSONException("Invalid spoken message");
            if (!message.isEmpty()) speech.computeIfAbsent(at, ignored -> new LinkedHashSet<>()).add(message);
            if (androidDevice) {
                String title = entry.getString("title").trim();
                String note = entry.optString("note", "").trim();
                if (title.isEmpty() || title.codePointCount(0, title.length()) > 100
                        || note.codePointCount(0, note.length()) > 240) throw new JSONException("Invalid alert details");
                String key = Long.toString(at);
                JSONArray group = result.details.optJSONArray(key);
                if (group == null) {
                    group = new JSONArray();
                    result.details.put(key, group);
                }
                group.put(new JSONObject().put("title", title).put("note", note).put("speech", message));
            }
        }
        if (androidDevice) {
            result.deviceId = data.optString("deviceId", "");
            if (!result.deviceId.isEmpty() && !result.deviceId.matches("[a-f0-9-]{36}")) throw new JSONException("Invalid device");
            if (!data.isNull("settings")) {
                result.settings = data.getJSONObject("settings");
                AlarmOptions.parse(result.settings);
            }
        }
        for (long time : times) result.times.put(time);
        for (var entry : speech.entrySet()) {
            result.messages.put(Long.toString(entry.getKey()), String.join(". ", entry.getValue()));
        }
        return result;
    }

    static void sync(Context context, String link, boolean force, ResultHandler callback) {
        Context app = context.getApplicationContext();
        long generation = AlarmStore.generation(app);
        boolean alreadyPaired = link.equals(AlarmStore.link(app));
        String priorEtag = alreadyPaired && !force && AlarmStore.freshFormat(app) ? AlarmStore.etag(app) : "";
        network.execute(() -> {
            HttpsURLConnection connection = null;
            try {
                URI address = URI.create(link(link));
                String path = address.getPath();
                boolean androidDevice = path.startsWith("/alarms/device/");
                URL endpoint = androidDevice ? address.resolve("/alarms/device.json").toURL() : address.toURL();
                connection = (HttpsURLConnection) endpoint.openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(7000);
                connection.setReadTimeout(7000);
                connection.setRequestProperty("Accept", "application/json");
                if (androidDevice) {
                    String secret = path.substring("/alarms/device/".length(), path.length() - ".json".length());
                    connection.setRequestProperty("Authorization", "Bearer " + secret);
                    connection.setRequestProperty("X-Bloom-Alarm-Details", "1");
                    connection.setRequestProperty("X-Bloom-Alarm-Schedule", "2");
                }
                if (!priorEtag.isEmpty()) connection.setRequestProperty("If-None-Match", priorEtag);
                int code = connection.getResponseCode();
                Schedule schedule = code == 200 ? parse(read(connection.getInputStream()), System.currentTimeMillis(), androidDevice) : null;
                String etag = connection.getHeaderField("ETag");
                main.post(() -> {
                    if (generation != AlarmStore.generation(app)) {
                        callback.complete("The phone's pairing changed while sync was running");
                        return;
                    }
                    if (code == 200) {
                        AlarmStore.replace(app, link, schedule.times, schedule.messages, schedule.details, etag,
                                schedule.deviceId, schedule.settings, schedule.truncated);
                        callback.complete("Alarm schedule synced");
                    } else if (code == 304 && !priorEtag.isEmpty()) {
                        AlarmStore.checked(app);
                        callback.complete("Alarm schedule is up to date");
                    } else if (code == 404 && alreadyPaired) {
                        AlarmStore.disconnect(app);
                        callback.complete("This device link was revoked");
                    } else {
                        callback.complete("Could not sync. Saved alarms are still on this phone.");
                    }
                });
            } catch (IOException | JSONException | IllegalArgumentException e) {
                main.post(() -> {
                    callback.complete(generation == AlarmStore.generation(app)
                            ? "Could not sync. Saved alarms are still on this phone."
                            : "The phone's pairing changed while sync was running");
                });
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
    }
}
