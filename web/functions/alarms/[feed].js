import { reminderFeed } from '../../src/reminder-feed.js';
import { deviceAlarmSnapshot } from '../../src/calendar.js';

export function onRequest(context) {
  const device = context.params.feed === 'device.json';
  return reminderFeed(context, {
    extension: 'json', contentType: 'application/json; charset=utf-8', device,
    format: (occurrences, snapshot, details) => JSON.stringify({
      ...deviceAlarmSnapshot(occurrences, device, details),
      ...(snapshot?.truncated !== undefined ? { truncated: snapshot.truncated === true } : {}),
      ...(snapshot ? { deviceId: snapshot.deviceId, ...(snapshot.settings ? { settings: snapshot.settings } : {}) } : {}),
    }),
  });
}
