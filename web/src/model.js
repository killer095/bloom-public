import { dateInZone, dateOffset, occurrenceKey, validDate, validTime, intervalTimes, MAX_DAILY_TIMES } from './schedule.js';
import { validateShopping } from './shopping.js';
import { placeId } from './locations.js';
import { validateRefs } from './reference-model.js';

export const ANYONE = 'everyone';
export const OPTIONAL = 'anyone';
export const DEFAULT_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
export const types = ['reminder', 'task', 'grocery'];
export const reminderTypes = { general: 'General', meal: 'Meal', medication: 'Medication', appointment: 'Appointment' };
export const reminderNoteLimit = 1000;

function appointmentDetails(input, people) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid appointment details.');
  const result = {};
  for (const key of ['with', 'guests', 'venue']) {
    const value = input[key] ?? '';
    if (typeof value !== 'string' || value.length > 120) throw new Error('Keep appointment fields under 120 characters.');
    if (value.trim()) result[key] = value.trim();
  }
  const attendees = input.attendees ?? [];
  if (!Array.isArray(attendees) || attendees.length > 20 ||
      attendees.some((id) => !people.some((profile) => profile.id === id))) {
    throw new Error('Choose up to 20 family attendees.');
  }
  if (attendees.length) result.attendees = [...new Set(attendees)];
  return Object.keys(result).length ? result : undefined;
}
export const recurrence = ['once', 'daily', 'weekdays', 'weekly', 'custom', 'interval'];
export const exercises = { walking: 'Walking', yoga: 'Yoga', cycling: 'Cycling', strength: 'Strength', stretching: 'Stretching', other: 'Other' };
export const personAny = { id: ANYONE, name: 'Everyone' };
export const personOptional = { id: OPTIONAL, name: 'Anyone (optional)' };
export const CALENDAR_LIMIT = 5;
export const CALENDAR_DAYS = 7;

export function calendarSlots(state, excludeId, at = new Date()) {
  const today = dateInZone(at, state.zone);
  return Object.values(state.rows).filter(({ id, deleted, kind, value }) => id !== excludeId
    && !deleted && kind === 'reminder' && value.offline && (!value.end || value.end >= today)
    && (value.repeat !== 'once' || value.date >= today)).length;
}

export function validateItem(kind, input, people, places) {
  if (!types.includes(kind)) throw new Error('Choose a type for this item.');
  if (!input.title?.trim() || input.title.length > 100) throw new Error('Use a title between 1 and 100 characters.');
  const noteLimit = kind === 'reminder' ? reminderNoteLimit : 240;
  if (typeof (input.note ?? '') !== 'string' || input.note?.length > noteLimit) {
    throw new Error('Keep the note within ' + noteLimit + ' characters.');
  }
  const item = { title: input.title.trim(), note: (input.note ?? '').trim(), person: ANYONE,
    date: null, time: null, repeat: 'once', checked: false, offline: false };

  if (input.reminderType !== undefined && (kind !== 'reminder' || typeof input.reminderType !== 'string'
    || !Object.hasOwn(reminderTypes, input.reminderType))) {
    throw new Error('Choose a valid reminder type.');
  }
  if (kind === 'grocery') return validateShopping(item, input);

  if (input.person && !(kind === 'reminder' && input.person === OPTIONAL)
    && ![personAny, ...people].some((person) => person.id === input.person)) {
    throw new Error('Choose someone from this household.');
  }
  item.person = input.person || ANYONE;
  if (input.place) {
    if (!placeId.test(input.place) || (places && !places.some(({ id }) => id === input.place))) throw new Error('Choose a family location.');
    item.place = input.place;
  }
  if (input.date && !validDate(input.date)) throw new Error('Choose a valid date.');
  if (!recurrence.includes(input.repeat ?? 'once')) throw new Error('Choose how this item repeats.');
  item.date = input.date || null;
  item.repeat = input.repeat || 'once';
  if (input.end) {
    if (!validDate(input.end) || !item.date || input.end < item.date) throw new Error('Choose an end date on or after the first date.');
    item.end = input.end;
  }
  if (item.repeat === 'custom') {
    const days = [...new Set(input.days ?? [])];
    if (!days.length || !days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)) {
      throw new Error('Choose the days this item repeats.');
    }
    item.days = days.sort((a, b) => a - b);
  }
  if (item.repeat === 'interval') {
    const every = Number(input.every);
    if (!Number.isInteger(every) || every < 1 || every > 366) throw new Error('Enter a repeat interval from 1 to 366 days.');
    item.every = every;
  }
  if (kind === 'reminder') {
    if (!item.date || !validTime(input.time)) throw new Error('Choose the reminder date and time.');
    item.time = input.time;
    if (input.slotInterval != null || input.slotUntil != null) {
      const interval = Number(input.slotInterval);
      const times = intervalTimes(item.time, input.slotUntil, interval);
      item.slotInterval = interval;
      item.slotUntil = input.slotUntil;
      item.times = times;
    } else if (input.times != null) {
      if (!Array.isArray(input.times) || !input.times.length || input.times.length > MAX_DAILY_TIMES
        || !input.times.every(validTime)) throw new Error('Choose up to 48 valid times in the day.');
      item.times = [...new Set(input.times)].sort();
      item.time = item.times[0];
    }
    if (input.leadMinutes != null && input.leadMinutes !== '') {
      const minutes = Number(input.leadMinutes);
      if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) throw new Error('Choose advance notification minutes from 0 to 1440.');
      if (minutes) item.leadMinutes = minutes;
    }
    item.offline = input.offline === true;
    if (input.phoneAlert !== false && input.alarmSpeech) {
      if (!['title', 'custom'].includes(input.alarmSpeech)) throw new Error('Choose what Bloom should read aloud.');
      item.alarmSpeech = input.alarmSpeech;
      if (item.alarmSpeech === 'custom') {
        const message = typeof input.alarmMessage === 'string' ? input.alarmMessage.trim() : '';
        if (!message || message.length > 180) throw new Error('Enter a spoken message between 1 and 180 characters.');
        item.alarmMessage = message;
      }
    }
    if (input.reminderType && input.reminderType !== 'general') item.reminderType = input.reminderType;
    if (item.reminderType === 'appointment' && input.appointment != null) {
      const details = appointmentDetails(input.appointment, people);
      if (details) item.appointment = details;
    }
  }
  if (kind === 'task' && input.time) {
    if (!item.date || !validTime(input.time)) throw new Error('Choose a task date and time.');
    item.time = input.time;
  }
  if (kind === 'task' && input.evidence) {
    if (!['photo','video','gps'].includes(input.evidence)) throw new Error('Choose a valid task evidence type.');
    item.evidence = input.evidence;
    if (input.evidence === 'gps' || input.evidenceGps === true) item.evidenceGps = true;
  }
  if (item.time && input.phoneAlert === false) item.phoneAlert = false;
  if (kind === 'task' && input.activity === 'exercise') {
    const minutes = Number(input.minutes);
    if (!item.date || !Object.hasOwn(exercises, input.exercise) || !Number.isInteger(minutes) || minutes < 1 || minutes > 600
      || (input.time && !validTime(input.time))) throw new Error('Choose an exercise, date, and duration from 1 to 600 minutes.');
    Object.assign(item, { activity: 'exercise', exercise: input.exercise, minutes, time: input.time || null });
  }
  const refs = kind === 'task' || kind === 'reminder' ? validateRefs(input.refs) : undefined;
  if (refs) item.refs = refs;
  if (!item.date && item.repeat !== 'once') throw new Error('Choose a first date for a repeating item.');
  return item;
}

export function reminderProgressProfiles(state, row) {
  return !row.private && row.kind === 'reminder' && row.value.person === ANYONE ? state.people : [];
}

export function itemCompleted(state, row, date, person, slot) {
  if (row.value.times && !slot) return row.value.times.every((time) => itemCompleted(state, row, date, person, time));
  const legacyFirst = Boolean(slot && slot === row.value.time);
  const doneAt = (id) => state.rows[occurrenceKey(row.id, date, id, slot)]?.value?.done
    ?? (legacyFirst ? state.rows[occurrenceKey(row.id, date, id)]?.value?.done : undefined);
  const shared = doneAt(undefined) === true;
  const profiles = reminderProgressProfiles(state, row);
  if (!profiles.length) return shared;
  const done = (id) => doneAt(id) ?? shared;
  return person ? done(person) : profiles.every(({ id }) => done(id));
}

export function seedHousehold() {
  const today = dateInZone(new Date(), DEFAULT_ZONE);
  const people = [{ id: 'alex', name: 'Alex' }, { id: 'sam', name: 'Sam' }];
  const draft = [
    ['bins', 'reminder', 'Put the bins out', today, '19:00', 'everyone', 'weekly', 'Blue and green bins', true],
    ['plants', 'task', 'Water the balcony plants', today, null, 'sam', 'weekly', ''],
    ['groceries', 'task', 'Pick up groceries', today, null, 'alex', 'once', ''],
    ['lunch', 'task', "Pack tomorrow’s lunch", today, null, 'everyone', 'once', ''],
    ['visit', 'reminder', 'Family catch-up', dateOffset(today, 2), '18:30', 'everyone', 'once', '', false],
    ['milk', 'grocery', 'Milk', null, null, 'everyone', 'once', '1 litre'],
    ['bananas', 'grocery', 'Bananas', null, null, 'everyone', 'once', '6'],
    ['rice', 'grocery', 'Rice', null, null, 'everyone', 'once', '1 bag'],
  ];
  const rows = Object.fromEntries(draft.map(([id, kind, title, date, time, person, repeat, note, offline]) => [
    id, { id, kind, value: validateItem(kind, { title, date, time, person, repeat, note, offline }, people), rev: 0, deleted: false },
  ]));
  const finishedId = 'done:plants:' + today;
  rows[finishedId] = { id: finishedId, kind: 'completion', rev: 0, deleted: false,
    value: { item: 'plants', date: today, done: true } };
  return { name: 'Household', zone: DEFAULT_ZONE, people, rows, outbox: {}, conflicts: {}, cursor: 0 };
}

export function emptyHousehold() {
  return { name: 'Household', zone: DEFAULT_ZONE, people: [], rows: {}, outbox: {}, conflicts: {}, cursor: 0 };
}
