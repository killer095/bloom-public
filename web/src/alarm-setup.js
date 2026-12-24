export function alarmFeedUrl(link, origin) {
  const url = new URL(link);
  const calendar = /^\/calendar\/([a-f0-9]{64})\.ics$/.exec(url.pathname);
  const device = /^\/alarms\/device\/[a-f0-9]{64}\.json$/.test(url.pathname);
  if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password ||
      url.search || url.hash || (!calendar && !device)) throw new Error('Invalid Bloom device link.');
  return device ? url.href : url.origin + '/alarms/' + calendar[1] + '.json';
}

export function androidPairingLink(calendarLink, origin) {
  const feed = encodeURIComponent(alarmFeedUrl(calendarLink, origin));
  const fallback = encodeURIComponent(origin + '/install?device=android#android');
  return 'intent://pair/#Intent;scheme=bloom-alarms;package=com.bloom.alarms;' +
    'S.alarmLink=' + feed + ';S.browser_fallback_url=' + fallback + ';end';
}

export function androidSettingsLink(id, origin) {
  const fallback = encodeURIComponent(origin + '/install?device=android#android');
  return 'intent://sync/#Intent;scheme=bloom-alarms;package=com.bloom.alarms;' +
    'S.deviceId=' + encodeURIComponent(id) + ';S.bloomOrigin=' + encodeURIComponent(origin) +
    ';S.browser_fallback_url=' + fallback + ';end';
}

// Bloom Alarms 0.9 and older request the original 35-alarm feed and silently keep only those times.
export const ALARM_FEED_LIMITS = { legacy: 35, current: 350 };
export const alarmVersionNote = 'Bloom Alarms 0.10 or later keeps up to 350 upcoming alarms. Version 0.9 or older keeps only the next 35 and skips later ones, so update it from Get Bloom Alarms.';
