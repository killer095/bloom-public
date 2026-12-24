package com.bloom.alarms;

import org.json.JSONException;
import org.json.JSONObject;

final class AlarmOptions {
    final boolean locked;
    final boolean unlocked;
    final String language;
    final boolean repeat;
    final boolean tone;
    final boolean lockDetails;
    final String speechContent;

    AlarmOptions(boolean locked, boolean unlocked, String language, boolean repeat, boolean tone, boolean lockDetails,
                 String speechContent) {
        this.locked = locked;
        this.unlocked = unlocked;
        this.language = language;
        this.repeat = repeat;
        this.tone = tone;
        this.lockDetails = lockDetails;
        this.speechContent = speechContent;
    }

    static AlarmOptions parse(JSONObject settings) throws JSONException {
        String delivery = settings.getString("delivery");
        String speech = settings.getString("speech");
        String language = settings.getString("language");
        String screen = settings.getString("screen");
        String content = settings.optString("speechContent", "");
        if (!("notification".equals(delivery) || "full-screen".equals(delivery))
                || !("off".equals(speech) || "once".equals(speech) || "repeat".equals(speech))
                || !("en".equals(language) || "te".equals(language))
                || !("locked".equals(screen) || "unlocked".equals(screen) || "always".equals(screen))
                || !(content.isEmpty() || "announcement".equals(content) || "item".equals(content))) {
            throw new JSONException("Invalid alarm settings");
        }
        boolean full = "full-screen".equals(delivery);
        return new AlarmOptions(full && !"unlocked".equals(screen), full && !"locked".equals(screen),
                "off".equals(speech) ? "" : language, "repeat".equals(speech), settings.getBoolean("tone"),
                settings.optBoolean("lockDetails", false), content);
    }
}
