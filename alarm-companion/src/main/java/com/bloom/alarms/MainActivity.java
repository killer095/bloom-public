package com.bloom.alarms;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputType;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.TextView;
import java.text.DateFormat;
import java.util.Date;

public final class MainActivity extends Activity {
    private static final long REFRESH_ON_OPEN_MS = 15 * 60_000;
    private EditText pairing;
    private TextView status;
    private TextView result;
    private Button sync;
    private Button exact;
    private Button notifications;
    private Button screenPermission;
    private Button overlayPermission;
    private Button test;
    private Button disconnect;
    private CheckBox fullScreen;
    private CheckBox unlockedScreen;
    private RadioGroup speech;
    private CheckBox repeatSpeech;
    private CheckBox alarmTone;
    private LinearLayout legacyControls;
    private TextView managedDescription;
    private AlertDialog pairDialog;
    private boolean busy;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        AlarmReceiver.channel(this);

        ScrollView scroll = new ScrollView(this);
        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setFocusableInTouchMode(true);
        int margin = Math.round(24 * getResources().getDisplayMetrics().density);
        body.setPadding(margin, margin, margin, margin);
        scroll.addView(body);
        scroll.setFitsSystemWindows(true);
        setContentView(scroll);

        TextView title = new TextView(this);
        title.setText("Bloom Alarms");
        title.setTextSize(28);
        body.addView(title);
        text(body, "Version " + BuildConfig.VERSION_NAME.replace("-pilot", ""));
        text(body, "In Bloom, open Family settings → Phone alerts and calendars. Choose Connect Bloom Alarms or paste the private link here.");
        pairing = new EditText(this);
        pairing.setHint("Paste private alarm link");
        pairing.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        pairing.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        pairing.setSingleLine(true);
        pairing.setSaveEnabled(false);
        body.addView(pairing);

        sync = button(body, "Sync now", this::sync);
        status = text(body, "");
        result = text(body, "");

        notifications = button(body, "Allow notifications", () -> {
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                    != android.content.pm.PackageManager.PERMISSION_GRANTED
                    && !getPreferences(MODE_PRIVATE).getBoolean("notificationAsked", false)) {
                getPreferences(MODE_PRIVATE).edit().putBoolean("notificationAsked", true).apply();
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
            } else {
                startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
            }
        });
        exact = button(body, "Allow exact alarms", () -> {
            if (Build.VERSION.SDK_INT >= 31) {
                startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, packageUri()));
            }
        });
        screenPermission = button(body, "Allow full-screen alerts", () -> {
            if (Build.VERSION.SDK_INT >= 34) {
                startActivity(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, packageUri()));
            }
        });
        overlayPermission = button(body, "Allow Bloom to open over other apps", () ->
                startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, packageUri())));
        managedDescription = text(body, "Manage this phone’s notification, full-screen and read-aloud choices in Bloom.");
        legacyControls = new LinearLayout(this);
        legacyControls.setOrientation(LinearLayout.VERTICAL);
        body.addView(legacyControls);
        fullScreen = new CheckBox(this);
        fullScreen.setText("Use a full-screen alert when locked");
        fullScreen.setChecked(AlarmStore.fullScreen(this));
        legacyControls.addView(fullScreen);
        fullScreen.setOnCheckedChangeListener((view, checked) -> {
            AlarmStore.fullScreen(this, checked);
            refresh();
        });
        unlockedScreen = new CheckBox(this);
        unlockedScreen.setText("Open the alarm screen when unlocked");
        unlockedScreen.setChecked(AlarmStore.unlockedScreen(this));
        legacyControls.addView(unlockedScreen);
        unlockedScreen.setOnCheckedChangeListener((view, checked) -> {
            AlarmStore.unlockedScreen(this, checked);
            refresh();
        });
        speech = new RadioGroup(this);
        text(speech, "Read the alarm aloud on the Bloom alarm screen");
        addSpeechOption("Off", "");
        addSpeechOption("English", "en");
        addSpeechOption("తెలుగు", "te");
        text(speech, "Bloom uses an installed offline phone voice to read the reminder’s selected text.");
        legacyControls.addView(speech);
        repeatSpeech = new CheckBox(this);
        repeatSpeech.setText("Repeat until dismissed");
        repeatSpeech.setChecked(AlarmStore.repeatSpeech(this));
        repeatSpeech.setOnCheckedChangeListener((view, checked) -> AlarmStore.repeatSpeech(this, checked));
        legacyControls.addView(repeatSpeech);
        text(legacyControls, "With repeat off, Bloom reads once. You can tap Read aloud to hear it again.");
        alarmTone = new CheckBox(this);
        alarmTone.setText("Also play an alarm tone on full-screen alerts");
        alarmTone.setChecked(AlarmStore.alarmTone(this));
        alarmTone.setOnCheckedChangeListener((view, checked) -> AlarmStore.alarmTone(this, checked));
        legacyControls.addView(alarmTone);
        test = button(body, "Test in 45 seconds", () -> {
            AlarmStore.addTest(this);
            result.setText("Test alarm armed with this phone’s current settings. You can lock the phone or turn on airplane mode now.");
            refresh();
        });
        disconnect = button(body, "Remove this phone's schedule", () -> {
            AlarmStore.disconnect(this);
            pairing.setText("");
            result.setText("Saved alarms were removed from this phone.");
            busy = false;
            refresh();
        });
        body.requestFocus();
        handlePairing(getIntent());
        refresh();
    }

    private void addSpeechOption(String title, String language) {
        RadioButton option = new RadioButton(this);
        option.setId(View.generateViewId());
        option.setText(title);
        speech.addView(option);
        option.setTag(language);
        option.setOnClickListener(view -> {
            AlarmStore.speechLanguage(this, language);
            refreshAlarmAudio();
        });
    }

    private void refreshAlarmAudio() {
        String language = AlarmStore.speechLanguage(this);
        speech.check(speech.findViewWithTag(language).getId());
        repeatSpeech.setEnabled(!language.isEmpty());
        alarmTone.setEnabled(fullScreen.isChecked() || unlockedScreen.isChecked());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handlePairing(intent);
    }

    private void handlePairing(Intent intent) {
        if (!Intent.ACTION_VIEW.equals(intent.getAction())) return;
        if ("bloom-alarms://sync/".equals(intent.getDataString())) {
            setIntent(new Intent(this, MainActivity.class));
            String link = AlarmStore.link(this);
            String device = AlarmStore.deviceId(this);
            String expected = intent.getStringExtra("deviceId");
            String origin = intent.getStringExtra("bloomOrigin");
            if (link.isEmpty() || expected == null || !expected.matches("[a-f0-9-]{36}")
                    || !("https://" + Uri.parse(link).getHost()).equals(origin)
                    || (!device.isEmpty() && !device.equals(expected))) {
                result.setText("This phone is paired to a different device entry. Check the name or pair it from Bloom.");
                return;
            }
            sync(link);
            return;
        }
        if (!"bloom-alarms://pair/".equals(intent.getDataString())) return;
        setIntent(new Intent(this, MainActivity.class));
        final String url;
        try {
            String input = intent.getStringExtra("alarmLink");
            intent.removeExtra("alarmLink");
            if (input == null) return;
            url = AlarmFeed.link(input);
        } catch (IllegalArgumentException e) {
            result.setText("This Bloom pairing link is invalid.");
            return;
        }
        if (pairDialog != null) pairDialog.dismiss();
        pairDialog = new AlertDialog.Builder(this).setTitle("Connect this phone?")
                .setMessage("Bloom Alarms will use the private reminder schedule you chose in Bloom.")
                .setPositiveButton("Connect", (dialog, choice) -> sync(url))
                .setNegativeButton("Cancel", null).show();
    }

    private Uri packageUri() { return Uri.parse("package:" + getPackageName()); }

    @Override public void onResume() {
        super.onResume();
        AlarmStore.arm(this);
        refresh();
        String link = AlarmStore.link(this);
        var connection = getSystemService(android.net.ConnectivityManager.class);
        var network = connection.getNetworkCapabilities(connection.getActiveNetwork());
        if (!busy && (pairDialog == null || !pairDialog.isShowing()) && !link.isEmpty()
                && network != null && network.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                && (!AlarmStore.freshFormat(this) || System.currentTimeMillis() - AlarmStore.lastSync(this) >= REFRESH_ON_OPEN_MS)) {
            sync(link, false);
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        AlarmStore.arm(this);
        refresh();
    }

    private void sync() {
        String entered = pairing.getText().toString();
        String url;
        try {
            url = entered.trim().isEmpty() ? AlarmStore.link(this) : AlarmFeed.link(entered);
        } catch (IllegalArgumentException e) {
            result.setText("Paste a private alarm link copied from Bloom.");
            return;
        }
        if (url.isEmpty()) {
            result.setText("Paste your Bloom alarm link to pair this phone.");
            return;
        }
        sync(url);
    }

    private void sync(String url) {
        sync(url, true);
    }

    private void sync(String url, boolean force) {
        if (busy) {
            result.setText("A sync is already running. Try again after it finishes.");
            return;
        }
        busy = true;
        sync.setEnabled(false);
        pairing.setText("");
        result.setText("Syncing alarm times…");
        AlarmFeed.sync(this, url, force, message -> {
            if (isDestroyed()) return;
            busy = false;
            result.setText(message);
            refresh();
        });
    }

    private void refresh() {
        refreshAlarmAudio();
        boolean canNotify = AlarmStore.notificationsAllowed(this);
        boolean canArm = AlarmStore.exactAllowed(this);
        boolean canShow = Build.VERSION.SDK_INT < 34 || getSystemService(NotificationManager.class).canUseFullScreenIntent();
        long last = AlarmStore.lastSync(this);
        long next = AlarmStore.armedAt(this);
        DateFormat dates = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT);
        String paired = last > 0 ? "Last sync " + dates.format(new Date(last)) : "Pair this phone to sync reminders";
        String nextLine = next > System.currentTimeMillis() ? "Next armed alarm " + dates.format(new Date(next))
                : canNotify && canArm ? "No upcoming alarm is armed" : "Grant the permissions below to arm an alarm";
        long latest = AlarmStore.latestScheduled(this);
        String coverage = latest > 0 ? "\nLast scheduled alarm " + dates.format(new Date(latest)) : "";
        if (AlarmStore.truncated(this)) coverage += "\nPartial schedule. Sync before the last saved alarm.";
        status.setText(paired + "\n" + nextLine + coverage);
        sync.setEnabled(!busy);
        notifications.setVisibility(canNotify ? Button.GONE : Button.VISIBLE);
        exact.setVisibility(canArm ? Button.GONE : Button.VISIBLE);
        AlarmOptions managed = AlarmStore.managedOptions(this);
        legacyControls.setVisibility(managed == null ? View.VISIBLE : View.GONE);
        String link = AlarmStore.link(this);
        boolean calendarLink = !link.isEmpty() && !link.contains("/alarms/device/");
        managedDescription.setVisibility(managed == null && !calendarLink ? View.GONE : View.VISIBLE);
        if (calendarLink) {
            managedDescription.setText("This phone uses a calendar link. In Bloom, choose Connect Bloom Alarms to sync reminder details.");
        } else if (managed != null) {
            String voice = managed.language.isEmpty() ? "Read aloud is off."
                    : (managed.repeat ? "Read repeatedly" : "Read once") + " · " + AlarmVoice.contentLabel(managed.speechContent);
            String lastVoice = AlarmStore.lastVoiceMode(this);
            managedDescription.setText("Synced voice setting · " + voice
                    + (lastVoice.isEmpty() ? "" : "\nLast alarm voice mode · " + AlarmVoice.contentLabel(lastVoice)));
        }
        screenPermission.setVisibility((managed == null ? fullScreen.isChecked() : managed.locked) && !canShow ? Button.VISIBLE : Button.GONE);
        overlayPermission.setVisibility((managed == null ? unlockedScreen.isChecked() : managed.unlocked)
                && !Settings.canDrawOverlays(this) ? View.VISIBLE : View.GONE);
        test.setEnabled(canNotify && canArm);
        disconnect.setEnabled(!AlarmStore.link(this).isEmpty() || next != 0 || busy);
    }

    private TextView text(LinearLayout layout, String value) {
        TextView text = new TextView(this);
        text.setTextSize(16);
        text.setText(value);
        int padding = Math.round(8 * getResources().getDisplayMetrics().density);
        text.setPadding(0, padding, 0, padding);
        layout.addView(text);
        return text;
    }

    private Button button(LinearLayout layout, String label, Runnable handler) {
        Button button = new Button(this);
        button.setAllCaps(false);
        button.setText(label);
        button.setOnClickListener(view -> handler.run());
        layout.addView(button, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));
        return button;
    }
}
