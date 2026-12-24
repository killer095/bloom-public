import { calendarFile } from '../../src/calendar.js';
import { reminderFeed } from '../../src/reminder-feed.js';

export function onRequest(context) {
  return reminderFeed(context, {
    extension: 'ics', contentType: 'text/calendar; charset=utf-8', format: calendarFile,
  });
}
