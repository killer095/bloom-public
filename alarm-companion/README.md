# Bloom Alarms for Android

Bloom Alarms uses the private Bloom alarm link for the profiles selected during setup. A synced phone can ring locally even when it cannot reach Bloom. The saved schedule can include item details if enabled in Bloom.

1. Open Bloom’s **Install Bloom** page and add the planner to the Home Screen. Install **Bloom Alarms** on Android and approve the installation on the phone.
2. In Bloom, sign in and open **Family settings → Phone alerts and calendars**. Create an Android alarm link for the profiles this phone follows and select **Connect Bloom Alarms**. Confirm **Connect** in the companion. Use **Copy Android alarm link** and paste it in the companion if the browser does not open the app. Existing links still deliver the generic alarm. Set up a new Android link for spoken item text.
3. Grant **Notifications** and **Exact alarms**. Wait for **Next armed alarm** to show a future time. Android pairing creates no calendar entries. Apple Calendar is a separate, optional subscription.
4. Use **Test in 45 seconds** to check the device. Turn on airplane mode, switch off Wi-Fi, leave the app, and lock the screen. **Use a full-screen alert when locked** needs Android’s full-screen alert permission. **Open the alarm screen when unlocked** needs the separate **Display over other apps** permission. When Android declines a screen launch, Bloom posts its usual notification.
5. In Bloom, open **Family settings → Phone alerts and calendars → Alarm settings** for the paired Android phone. Choose notification or full-screen delivery, and speech off, once, or repeat. English and Telugu need a matching offline Android voice. Turn the tone on separately if wanted. Sync after saving. Existing links use the companion’s local controls until you save a choice in Bloom. Dismiss stops the alert on that phone.

The app asks Android to refresh the feed about once an hour while connected. Android chooses when the background refresh runs. For a recent edit or cancellation, use **Sync now** before going offline. The seven-day list is replaced after a successful refresh and kept on a network error. To clear it from the phone, tap **Remove this phone's schedule**. A revoked feed is cleared when the phone can check it again.

Use a freshly synced reminder or a task with a date and time for an end-to-end check. Phone alerts are on by default for timed items. Bloom Alarms 0.10 requests up to 350 eligible times across the coming seven days and shows a partial schedule warning if more times exist. The phone displays when it last synced, its next armed alarm, and the last saved alarm. Older versions retain the 35-time limit. Multiple daily times and advance alerts use distinct delivery identities. Bloom Alarms 0.7 can display titles and notes in native notifications and full-screen alerts. To display them while locked, enable **Show alert details on the lock screen** in the paired phone's Bloom alarm settings and sync. Private items alert only on devices connected by the person who created them. Calendar sharing is a separate reminder option. The local 45-second test exercises Android without reaching the feed.

Bloom Alarms 0.8 adds **What to read aloud** to the paired phone's Bloom alarm settings. **Announcement only** plays a short prompt to open Bloom. **Read item details** reads the title and note, or the item's chosen spoken message. Both options work with one-time or repeated speech and apply to the next synced alarms.

Bloom Alarms shows its synced voice setting and the voice mode used for the last scheduled alarm. **Sync now** downloads a fresh copy of the settings and reminders. **Test in 45 seconds** uses the same voice setting, with sample details in the **Read item details** mode.

Build from the repository root using JDK 17 or newer and Android SDK 35. Replace `bloom.example` with your deployment hostname. On PowerShell, use `.\gradlew.bat` and quote the entire `'-PbloomAlarmHost=bloom.example'` argument.

```sh
./gradlew -p alarm-companion -PbloomAlarmHost=bloom.example assembleDebug
```

For a family release, build with `assembleRelease`, sign with your distribution key and verify the signature with `apksigner`. To host the APK, put it at `web/public/downloads/Bloom-Alarms.apk` when building Pages and add `bloom-alarms.json` beside it containing `{"available":true,"version":"0.10"}`. The install page can then offer it for download. Keep the signing key backed up privately and reuse it for updates. Android requires reinstalling if you switch to a different signing key.
