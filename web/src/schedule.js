const formats = new Map();

function formatter(zone) {
  if (!formats.has(zone)) {
    formats.set(zone, new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }));
  }
  return formats.get(zone);
}

function dateParts(instant, zone) {
  return Object.fromEntries(
    formatter(zone).formatToParts(instant)
      .filter(({ type }) => type !== 'literal').map(({ type, value }) => [type, value]),
  );
}

export function dateInZone(instant, zone) {
  const { year, month, day } = dateParts(instant, zone);
  return [year, month, day].join('-');
}

function utcValue({ year, month, day, hour, minute, second }) {
  return Date.UTC(+year, month - 1, +day, +hour, +minute, +second);
}

export function validZone(zone) {
  try {
    formatter(zone);
    return typeof zone === 'string' && zone.length <= 80;
  } catch {
    return false;
  }
}

export function validDate(value) {
  if (!/^[2-9]\d{3}-\d{2}-\d{2}$/.test(value ?? '')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().startsWith(value);
}

export const validTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value ?? '');

export const MAX_DAILY_TIMES = 48;

export function intervalTimes(start, end, interval) {
  if (!validTime(start) || !validTime(end) || !Number.isInteger(interval) || interval < 5 || interval > 1440) {
    throw new Error('Choose valid start and end times and an interval of at least 5 minutes.');
  }
  const minute = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const first = minute(start);
  const last = minute(end);
  if (last < first || Math.floor((last - first) / interval) + 1 > MAX_DAILY_TIMES) {
    throw new Error('Choose an end time on the same day and up to 48 daily reminders.');
  }
  return Array.from({ length: Math.floor((last - first) / interval) + 1 }, (_, index) => {
    const at = first + interval * index;
    return String(Math.floor(at / 60)).padStart(2, '0') + ':' + String(at % 60).padStart(2, '0');
  });
}

export const dailyTimes = (item) => item.times ?? [item.time];
export const completionSlot = (item, time) => item.times ? time : undefined;

export function dateOffset(date, days) {
  const instant = new Date(date + 'T00:00:00Z');
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

export function instantFor(date, time, zone) {
  const nominal = Date.parse(date + 'T' + time + ':00Z');
  const offsets = new Set([-36, 0, 36].map((hours) => {
    const probe = nominal + hours * 3600_000;
    return utcValue(dateParts(probe, zone)) - probe;
  }));

  // Advance over a skipped wall time. In a repeated hour choose the first instant.
  for (let minutes = 0; minutes <= 360; minutes++) {
    const wallTime = nominal + minutes * 60_000;
    const candidates = [...offsets].map((offset) => wallTime - offset)
      .filter((candidate) => utcValue(dateParts(candidate, zone)) === wallTime);
    if (candidates.length) return new Date(Math.min(...candidates));
  }
  throw new RangeError('Cannot resolve this reminder in the selected time zone');
}

export function matchesDate(item, date) {
  if (!item.date) return false;
  if (date < item.date || (item.end && date > item.end)) return false;
  if (item.repeat === 'daily') return true;
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
  if (item.repeat === 'weekdays') return weekday >= 1 && weekday <= 5;
  if (item.repeat === 'weekly') return weekday === new Date(item.date + 'T00:00:00Z').getUTCDay();
  if (item.repeat === 'custom') return item.days?.includes(weekday) ?? false;
  if (item.repeat === 'interval') return dayDistance(item.date, date) % item.every === 0;
  return item.date === date;
}

export const dayDistance = (first, last) => (Date.parse(last) - Date.parse(first)) / 86_400_000;

export const occurrenceKey = (id, date, person, slot) => 'done:' + id + ':' + (date || 'undated')
  + (person ? ':' + person : '') + (slot ? ':t' + slot.replace(':', '') : '');
