package com.bloom.alarms;

import android.media.AudioAttributes;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import java.util.ArrayList;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class AlarmVoice {
    private AlarmVoice() {}

    static AudioAttributes audio() {
        return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    }

    static boolean select(TextToSpeech engine, int status, String language) {
        Set<Voice> voices = status == TextToSpeech.SUCCESS ? engine.getVoices() : null;
        Voice voice = voices == null ? null : voices.stream().filter(candidate ->
                language.equals(candidate.getLocale().getLanguage()) && !candidate.isNetworkConnectionRequired()
                && (candidate.getFeatures() == null || !candidate.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)))
                .findFirst().orElse(null);
        return voice != null && engine.setVoice(voice) == TextToSpeech.SUCCESS;
    }

    static String message(String language, boolean test, String custom) {
        if (!test && custom != null && !custom.trim().isEmpty()) return custom;
        if ("te".equals(language)) return test ? "ఇది బ్లూమ్ పరీక్ష అలారం."
                : "ఇది బ్లూమ్ రిమైండర్. వివరాల కోసం బ్లూమ్ తెరవండి.";
        return test ? "This is a Bloom test alarm." : "You have a Bloom reminder. Open Bloom for details.";
    }

    static String selectedMessage(String language, String content, boolean test, String custom, String details) {
        if ("announcement".equals(content)) return message(language, false, "");
        if (!"item".equals(content)) return message(language, test, custom);
        if (test) return "te".equals(language)
                ? "బ్లూమ్ పరీక్ష రిమైండర్. మీరు రిమైండర్ వివరాలు వింటున్నారు."
                : "Bloom test reminder. You are hearing the reminder details.";
        if (!details.isEmpty()) return details;
        return "te".equals(language)
                ? "ఈ ఫోన్‌లో రిమైండర్ వివరాలు లేవు. సింక్ చేయడానికి బ్లూమ్ అలారాలను తెరవండి."
                : "Reminder details are missing on this phone. Open Bloom Alarms to sync.";
    }

    static String contentLabel(String content) {
        return switch (content) {
            case "announcement" -> "Announcement only";
            case "item" -> "Read item details";
            case "missing" -> "Item details missing. Sync this phone.";
            default -> "Saved reminder speech";
        };
    }

    static String itemMessage(JSONArray group) throws JSONException {
        ArrayList<String> messages = new ArrayList<>();
        ArrayList<String> titles = new ArrayList<>();
        for (int index = 0; index < group.length(); index++) {
            JSONObject entry = group.getJSONObject(index);
            String title = entry.getString("title");
            String note = entry.getString("note");
            String override = entry.optString("speech", "");
            titles.add(title);
            messages.add(override.isEmpty() ? (note.isEmpty() ? title : title + ". " + note) : override);
        }
        String full = String.join(". ", messages);
        if (full.length() <= TextToSpeech.getMaxSpeechInputLength()) return full;
        // If many items coincide, keep as many complete title messages as fit.
        StringBuilder summary = new StringBuilder();
        for (String title : titles) {
            if (summary.length() + title.length() + 2 > TextToSpeech.getMaxSpeechInputLength()) break;
            if (summary.length() > 0) summary.append(". ");
            summary.append(title);
        }
        return summary.toString();
    }
}
