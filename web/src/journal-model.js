import { feedingDetails } from './feeding.js';
import { validDate, validTime } from './schedule.js';

export const careKinds = {
  note: 'General note', feeding: 'Feeding', diaper: 'Diapers', toilet: 'Toilet visits',
  sleep: 'Sleep', medicine: 'Medication', supplies: 'Supplies', growth: 'Growth and milestones',
};

export function emptyJournal() {
  return { days: {}, careNotes: [], kickSessions: [], contractions: [], activeKicks: null, activeContraction: null };
}

function metric(raw, label, min, max, integer = true) {
  if (raw === null || raw === undefined || raw === '') return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(label + ' must be between ' + min + ' and ' + max + '.');
  }
  return value;
}

export function journalDay(input) {
  if (!validDate(input.date)) throw new Error('Choose a valid date.');
  const writing = Object.fromEntries(['note', 'accomplished', 'unfinished', 'tomorrow'].map((key) => {
    const value = String(input[key] ?? '').trim();
    if (value.length > 1500) throw new Error('Keep each journal entry under 1500 characters.');
    return [key, value];
  }));
  const day = {
    date: input.date,
    sleep: metric(input.sleep, 'Sleep hours', 0, 24, false),
    water: metric(input.water, 'Water in millilitres', 0, 100000),
    steps: metric(input.steps, 'Steps', 0, 1000000),
    note: writing.note,
  };
  for (const key of ['accomplished', 'unfinished', 'tomorrow']) if (writing[key]) day[key] = writing[key];
  if (!Object.values(writing).some(Boolean) && day.sleep === null && day.water === null && day.steps === null) {
    throw new Error('Add a measurement or write about your day.');
  }
  return day;
}

export function elapsed(start, end) {
  return Math.max(0, Math.floor((end - start) / 1000));
}

export function sessionName(seconds) {
  if (seconds < 60) return seconds + ' sec';
  return Math.floor(seconds / 60) + ' min ' + seconds % 60 + ' sec';
}

export function journalAction(state, action, now = Date.now()) {
  const next = structuredClone(state);
  const kicks = next.activeKicks;
  const active = next.activeContraction;
  switch (action) {
    case 'start-kicks':
      next.activeKicks ??= { start: now, count: 0 };
      break;
    case 'count-kick':
      if (kicks) kicks.count++;
      break;
    case 'undo-kick':
      if (kicks?.count > 0) kicks.count--;
      break;
    case 'finish-kicks':
      if (kicks) next.kickSessions.unshift({ start: kicks.start, end: Math.max(now, kicks.start), count: kicks.count });
      next.activeKicks = null;
      break;
    case 'cancel-kicks':
      next.activeKicks = null;
      break;
    case 'start-contraction':
      next.activeContraction ??= { start: now };
      break;
    case 'finish-contraction':
      if (active) next.contractions.unshift({ start: active.start, end: Math.max(now, active.start) });
      next.activeContraction = null;
      break;
    case 'cancel-contraction':
      next.activeContraction = null;
      break;
    default:
      throw new Error('Unknown journal action.');
  }
  return next;
}

function timestamp(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 8640000000000000) throw new Error('Invalid journal timestamp.');
  return value;
}

export function careNote(input) {
  if (!/^[a-f0-9-]{36}$/.test(input.id ?? '') || !Object.hasOwn(careKinds, input.kind)) {
    throw new Error('Choose a care note category.');
  }
  const person = input.person || '';
  if (person && !/^[a-zA-Z0-9-]{1,44}$/.test(person)) throw new Error('Choose a family profile.');
  const personName = String(input.personName ?? '').trim();
  const title = String(input.title ?? '').trim();
  const note = String(input.note ?? '').trim();
  const date = input.date || '';
  const time = input.time || '';
  if (personName.length > 80 || title.length > 100 || note.length > 2000) throw new Error('Shorten the care note.');
  if ((date && !validDate(date)) || (time && (!date || !validTime(time)))) throw new Error('Choose a valid date for the time.');
  const count = metric(input.count, 'Count', 0, 999);
  if (input.feeding && (input.kind !== 'feeding' || !date || !time)) throw new Error('Choose a feeding date and time.');
  const details = input.feeding ? { feeding: feedingDetails(input.feeding) } : {};
  if (!input.feeding && !title && !note && count === null) throw new Error('Add a title, note or count.');
  return { id: input.id, kind: input.kind, person, personName, title, note, date, time, count, ...details, createdAt: timestamp(input.createdAt) };
}

function session(input, withCount, closed) {
  const start = timestamp(input.start);
  const data = { start };
  if (withCount) data.count = metric(input.count, 'Kick count', 0, 1000000) ?? 0;
  if (closed) {
    data.end = timestamp(input.end);
    if (data.end < start) throw new Error('Invalid journal duration.');
  }
  return data;
}

export function validateJournal(input) {
  if (!input?.days || Array.isArray(input.days) || typeof input.days !== 'object'
    || !Array.isArray(input.kickSessions) || !Array.isArray(input.contractions)) throw new Error('Invalid journal data.');
  const careNotes = input.careNotes ?? [];
  if (!Array.isArray(careNotes) || careNotes.length > 2000) throw new Error('Invalid care notes.');
  const notes = careNotes.map(careNote);
  if (new Set(notes.map(({ id }) => id)).size !== notes.length) throw new Error('Duplicate care note.');
  return {
    days: Object.fromEntries(Object.entries(input.days).map(([date, value]) => [date, journalDay({ ...value, date })])),
    careNotes: notes,
    kickSessions: input.kickSessions.map((value) => session(value, true, true)),
    contractions: input.contractions.map((value) => session(value, false, true)),
    activeKicks: input.activeKicks ? session(input.activeKicks, true, false) : null,
    activeContraction: input.activeContraction ? session(input.activeContraction, false, false) : null,
  };
}
