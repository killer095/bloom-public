package com.bloom.alarms;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.lang.ref.WeakReference;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class RingingActivity extends Activity {
    private static final long REPEAT_PAUSE_MS = 3_000;
    private static WeakReference<RingingActivity> active = new WeakReference<>(null);
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable readAgain = this::speak;
    private TextToSpeech speech;
    private ExecutorService speechWorker;
    private Button readAloud;
    private TextView speechStatus;
    private TextView previewTitle;
    private TextView previewNote;
    private Button unlockDetails;
    private boolean requirePreviewAction;
    private String phrase;
    private String utteranceId;
    private boolean loop;
    private boolean startedReading;
    private boolean visible;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        setVolumeControlStream(android.media.AudioManager.STREAM_ALARM);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        ScrollView screen = new ScrollView(this);
        screen.setFitsSystemWindows(true);
        screen.setFillViewport(true);
        screen.setBackground(new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                new int[]{0xff211439, 0xff39246f}));
        LinearLayout panel = new LinearLayout(this);
        panel.setGravity(Gravity.CENTER);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(24), dp(32), dp(24), dp(32));
        screen.addView(panel);

        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.bloom_mark);
        mark.setImportantForAccessibility(ImageView.IMPORTANT_FOR_ACCESSIBILITY_NO);
        panel.addView(mark, new LinearLayout.LayoutParams(dp(84), dp(84)));

        TextView brand = text("Bloom", 18, 0xffded3fb);
        brand.setTypeface(null, Typeface.BOLD);
        add(panel, brand, 14);
        boolean test = getIntent().getBooleanExtra("test", false);
        previewTitle = text("", 32, Color.WHITE);
        previewTitle.setTypeface(null, Typeface.BOLD);
        if (Build.VERSION.SDK_INT >= 28) previewTitle.setAccessibilityHeading(true);
        add(panel, previewTitle, 16);
        previewNote = text("", 17, 0xffded3fb);
        add(panel, previewNote, 8);
        unlockDetails = new Button(this);
        unlockDetails.setAllCaps(false);
        requirePreviewAction = getIntent().getBooleanExtra("lockedLaunch", false);
        unlockDetails.setOnClickListener(view -> {
            KeyguardManager keyguard = getSystemService(KeyguardManager.class);
            if (!keyguard.isKeyguardLocked()) revealPreview();
            else keyguard.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override public void onDismissSucceeded() { revealPreview(); }
            });
        });
        add(panel, unlockDetails, 16);
        refreshPreview();

        Button dismiss = new Button(this);
        dismiss.setText("Dismiss");
        dismiss.setAllCaps(false);
        dismiss.setTextSize(19);
        dismiss.setTextColor(0xff261542);
        GradientDrawable action = new GradientDrawable();
        action.setColor(0xffebe1ff);
        action.setCornerRadius(dp(18));
        dismiss.setBackground(action);
        dismiss.setMinHeight(dp(56));
        dismiss.setOnClickListener(view -> {
            AlarmSpeechService.dismiss(getIntent().getLongExtra(AlarmStore.AT, 0));
            getSystemService(NotificationManager.class).cancel(AlarmReceiver.NOTICE);
            finish();
        });
        add(panel, dismiss, 32);

        String language = AlarmStore.speechLanguage(this);
        if (!getIntent().getBooleanExtra("managedSpeech", false) && ("en".equals(language) || "te".equals(language))) {
            loop = AlarmStore.repeatSpeech(this);
            readAloud = new Button(this, null, android.R.attr.borderlessButtonStyle);
            readAloud.setAllCaps(false);
            readAloud.setTextColor(0xffebe1ff);
            readAloud.setText("Read aloud");
            readAloud.setEnabled(false);
            readAloud.setOnClickListener(view -> speak());
            add(panel, readAloud, 12);
            speechStatus = text("", 14, 0xffded3fb);
            add(panel, speechStatus, 2);
            phrase = AlarmVoice.message(language, test, getIntent().getStringExtra("speech"));
            speechWorker = Executors.newSingleThreadExecutor();
            speechWorker.execute(() -> speech = new TextToSpeech(getApplicationContext(), status -> runOnUiThread(() -> {
                // The queued lookup runs after engine construction, including a synchronous failure callback.
                if (!isDestroyed()) speechWorker.execute(() -> onVoiceReady(status, language));
            })));
        }
        setContentView(screen);
    }

    private void revealPreview() {
        requirePreviewAction = false;
        refreshPreview();
    }

    private void refreshPreview() {
        if (previewTitle == null) return;
        boolean test = getIntent().getBooleanExtra("test", false);
        boolean detailed = getIntent().getBooleanExtra("detailed", false);
        boolean showWhenLocked = getIntent().getBooleanExtra("lockDetails", false);
        boolean locked = getSystemService(KeyguardManager.class).isKeyguardLocked();
        boolean show = detailed && (showWhenLocked || (!locked && !requirePreviewAction));
        if (show && !showWhenLocked) {
            // Once revealed, let Android cover the screen if the phone locks again.
            if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(false);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        }
        previewTitle.setText(show ? getIntent().getStringExtra("title") : test ? "Test alarm" : "Time for a reminder");
        String note = show ? getIntent().getStringExtra("note")
                : test ? "This is a test from Bloom Alarms." : detailed ? "" : "Open Bloom to see your reminder.";
        previewNote.setText(note);
        previewNote.setVisibility(note == null || note.isEmpty() ? View.GONE : View.VISIBLE);
        unlockDetails.setText(locked ? "Unlock to see details" : "Show details");
        unlockDetails.setVisibility(detailed && !show ? View.VISIBLE : View.GONE);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) refreshPreview();
    }

    static void dismissActive(long at) {
        RingingActivity screen = active.get();
        if (screen != null && screen.getIntent().getLongExtra(AlarmStore.AT, 0) == at) screen.finish();
    }

    private void onVoiceReady(int status, String language) {
        if (!AlarmVoice.select(speech, status, language)) {
            showSpeechStatus("Install an offline phone voice to read this alarm aloud.");
            return;
        }
        speech.setAudioAttributes(AlarmVoice.audio());
        speech.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) {}
            @Override public void onDone(String id) { runOnUiThread(() -> readingFinished(id, false)); }
            @Override public void onError(String id) { runOnUiThread(() -> readingFinished(id, true)); }
        });
        runOnUiThread(() -> {
            if (isDestroyed()) return;
            readAloud.setEnabled(true);
            if (visible && !isFinishing()) speak();
        });
    }

    private void speak() {
        if (!visible || isFinishing()) return;
        handler.removeCallbacks(readAgain);
        startedReading = true;
        String id = UUID.randomUUID().toString();
        utteranceId = id;
        speechStatus.setText("");
        if (loop) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        speechWorker.execute(() -> {
            if (speech.speak(phrase, TextToSpeech.QUEUE_FLUSH, null, id) == TextToSpeech.ERROR) {
                runOnUiThread(() -> readingFinished(id, true));
            }
        });
    }

    private void readingFinished(String id, boolean failed) {
        if (!visible || isFinishing() || !id.equals(utteranceId)) return;
        utteranceId = null;
        if (failed) {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            speechStatus.setText("The phone couldn’t read this alarm aloud.");
        } else if (loop) {
            handler.postDelayed(readAgain, REPEAT_PAUSE_MS);
        }
    }

    private void showSpeechStatus(String value) {
        runOnUiThread(() -> {
            if (!isDestroyed()) speechStatus.setText(value);
        });
    }

    @Override protected void onStart() {
        super.onStart();
        active = new WeakReference<>(this);
        visible = true;
        if (readAloud != null && readAloud.isEnabled() && (!startedReading || loop)) speak();
    }

    @Override protected void onStop() {
        visible = false;
        handler.removeCallbacks(readAgain);
        utteranceId = null;
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (speechWorker != null) speechWorker.execute(() -> speech.stop());
        super.onStop();
    }

    @Override protected void onDestroy() {
        if (active.get() == this) active.clear();
        if (speechWorker != null) {
            speechWorker.execute(() -> speech.shutdown());
            speechWorker.shutdown();
        }
        super.onDestroy();
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private TextView text(String value, int size, int color) {
        TextView label = new TextView(this);
        label.setText(value);
        label.setTextSize(size);
        label.setTextColor(color);
        label.setGravity(Gravity.CENTER);
        return label;
    }

    private void add(LinearLayout panel, android.view.View view, int topMargin) {
        LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
        layout.topMargin = dp(topMargin);
        panel.addView(view, layout);
    }
}
