package com.bloom.alarms;

import android.app.Notification;
import android.app.Service;
import android.content.Intent;
import android.media.MediaPlayer;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class AlarmSpeechService extends Service {
    private static AlarmSpeechService active;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private static final String PREFIX = "bloom-alarm-voice-";
    private static final long REPEAT_PAUSE_MS = 3_000;
    private TextToSpeech engine;
    private MediaPlayer player;
    private File voiceFile;
    private String utterance;
    private long at;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public void onCreate() {
        super.onCreate();
        File[] leftovers = getCacheDir().listFiles((folder, name) -> name.startsWith(PREFIX) && name.endsWith(".wav"));
        if (leftovers != null) for (File leftover : leftovers) leftover.delete();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        Notification notice = intent == null ? null : intent.getParcelableExtra("notice");
        if (notice == null) {
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        startForeground(AlarmReceiver.NOTICE, notice);
        clearPlayback();
        active = this;
        at = intent.getLongExtra(AlarmStore.AT, 0);
        String language = intent.getStringExtra("language");
        boolean repeat = intent.getBooleanExtra("repeat", false);
        String phrase = intent.getStringExtra("speech");
        String id = UUID.randomUUID().toString();
        utterance = id;
        try {
            voiceFile = File.createTempFile(PREFIX, ".wav", getCacheDir());
        } catch (IOException e) {
            finish();
            return START_NOT_STICKY;
        }
        File target = voiceFile;
        handler.postDelayed(this::finish, 20_000);
        worker.execute(() -> engine = new TextToSpeech(getApplicationContext(), status -> handler.post(() -> {
            if (id.equals(utterance)) worker.execute(() -> prepare(id, status, language, phrase, target, repeat));
        })));
        return START_NOT_STICKY;
    }

    private void prepare(String id, int status, String language, String phrase, File target, boolean repeat) {
        if (!AlarmVoice.select(engine, status, language)) {
            handler.post(() -> failed(id));
            return;
        }
        engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String key) {}
            @Override public void onDone(String key) { handler.post(() -> play(key, target, repeat)); }
            @Override public void onError(String key) { handler.post(() -> failed(key)); }
        });
        if (engine.synthesizeToFile(phrase, new Bundle(), target, id) == TextToSpeech.ERROR) {
            handler.post(() -> failed(id));
        }
    }

    private void play(String id, File target, boolean repeat) {
        if (!id.equals(utterance) || player != null) return;
        try (FileInputStream input = new FileInputStream(target)) {
            MediaPlayer sound = new MediaPlayer();
            player = sound;
            sound.setAudioAttributes(AlarmVoice.audio());
            sound.setDataSource(input.getFD());
            target.delete();
            sound.setOnPreparedListener(ready -> {
                if (ready != player) return;
                handler.removeCallbacksAndMessages(null);
                ready.start();
            });
            sound.setOnErrorListener((failed, what, extra) -> { finish(); return true; });
            sound.setOnCompletionListener(done -> {
                if (repeat) handler.postDelayed(() -> {
                    if (done == player) { done.seekTo(0); done.start(); }
                }, REPEAT_PAUSE_MS);
                else finish();
            });
            sound.prepareAsync();
        } catch (IOException | RuntimeException e) {
            finish();
        }
    }

    private void failed(String id) {
        if (id.equals(utterance)) finish();
    }

    static void dismiss(long at) {
        AlarmSpeechService service = active;
        if (service != null && service.at == at) service.finish(STOP_FOREGROUND_REMOVE);
    }

    static void stopPrevious() {
        if (active != null) active.finish(STOP_FOREGROUND_REMOVE);
    }

    private void finish() { finish(STOP_FOREGROUND_DETACH); }

    private void finish(int notificationBehavior) {
        clearPlayback();
        stopForeground(notificationBehavior);
        stopSelf();
    }

    private void clearPlayback() {
        if (active == this) active = null;
        utterance = null;
        handler.removeCallbacksAndMessages(null);
        if (player != null) { player.release(); player = null; }
        File file = voiceFile;
        voiceFile = null;
        worker.execute(() -> {
            if (engine != null) { engine.shutdown(); engine = null; }
            if (file != null) file.delete();
        });
    }

    @Override public void onDestroy() {
        clearPlayback();
        worker.shutdown();
        super.onDestroy();
    }
}
