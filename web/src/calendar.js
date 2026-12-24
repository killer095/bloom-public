const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const instantPattern = /^\d{8}T\d{6}Z$/;
const reminderTitle = 'Bloom reminder';

function validOccurrence([id, date, revision, stamp, start]) {
  return /^[a-z0-9-]{1,150}$/i.test(id) && datePattern.test(date)
    && Number.isSafeInteger(revision) && revision >= 1
    && instantPattern.test(stamp) && instantPattern.test(start);
}

function fold(text) {
  // Fields in the feed are ASCII. Fold to the RFC 5545 75-octet line limit.
  if (text.length <= 75) return text;
  return text.slice(0, 75) + '\r\n ' + (text.slice(75).match(/.{1,74}/g) ?? []).join('\r\n ');
}

export function calendarFile(occurrences) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bloom//Family Reminders//EN',
    'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Bloom reminders',
  ];
  for (const occurrence of occurrences) {
    if (!validOccurrence(occurrence)) throw new Error('Invalid reminder occurrence');
    const [id, date, revision, stamp, start, lead] = occurrence;
    lines.push(
      'BEGIN:VEVENT', 'UID:' + id + '-' + date + '@bloom.local', 'SEQUENCE:' + revision, 'DTSTAMP:' + stamp,
      'DTSTART:' + start, 'DURATION:PT1M', 'CLASS:PRIVATE', 'TRANSP:TRANSPARENT', 'SUMMARY:' + reminderTitle,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + reminderTitle, 'TRIGGER:PT0M', 'END:VALARM',
    );
    if (Number.isInteger(lead) && lead > 0 && lead <= 1440) {
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + reminderTitle, 'TRIGGER:-PT' + lead + 'M', 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  return lines.concat('END:VCALENDAR', '').map(fold).join('\r\n');
}

export function deviceAlarmSnapshot(occurrences, device = false, details = false) {
  const alarms = occurrences.map((occurrence) => {
    if (!validOccurrence(occurrence)) throw new Error('Invalid reminder occurrence');
    const [id, day, revision, , start, spoken, content] = occurrence;
    const iso = start.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z');
    const at = Date.parse(iso);
    if (!Number.isFinite(at) || new Date(at).toISOString() !== iso.replace(/Z$/, '.000Z')) {
      throw new Error('Invalid alarm time');
    }
    const speech = device && typeof spoken === 'string' ? spoken.trim() : '';
    if (speech.length > 360) throw new Error('Invalid spoken alarm text');
    if (details && (typeof content?.title !== 'string' || !content.title.trim() || [...content.title].length > 100
      || typeof content.note !== 'string' || [...content.note].length > 1000)) throw new Error('Invalid alert details');
    const preview = details ? [...content.note].slice(0, 240).join('') : '';
    return { id: id + '-' + day, at, revision, ...(speech ? { speech } : {}),
      ...(details ? { title: content.title, ...(preview ? { note: preview } : {}) } : {}) };
  });
  return { version: 1, alarms };
}
