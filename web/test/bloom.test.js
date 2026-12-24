import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarFile } from '../src/calendar.js';
import { decryptBackup, encryptBackup } from '../src/backup.js';
import { CALENDAR_DAYS, CALENDAR_LIMIT, calendarSlots, emptyHousehold, seedHousehold, validateItem, itemCompleted } from '../src/model.js';
import { instantFor, matchesDate, occurrenceKey, dailyTimes, completionSlot, MAX_DAILY_TIMES } from '../src/schedule.js';
import { applySync, editRecord, resolveConflict } from '../src/sync.js';
import { onRequest } from '../functions/calendar/[feed].js';

test('weekly reminders keep their weekday and apply the home time zone', () => {
  const item = { date: '2026-11-21', repeat: 'weekly' };
  assert.equal(matchesDate(item, '2026-11-14'), false);
  assert.equal(matchesDate(item, '2026-11-28'), true);
  assert.equal(matchesDate(item, '2026-11-29'), false);
  assert.equal(instantFor('2026-11-28', '19:00', 'Asia/Kolkata').toISOString(), '2026-11-28T13:30:00.000Z');
  assert.equal(instantFor('2026-11-01', '01:30', 'America/New_York').toISOString(), '2026-11-01T05:30:00.000Z');
  assert.equal(instantFor('2026-03-08', '02:30', 'America/New_York').toISOString(), '2026-03-08T07:00:00.000Z');
});

test('custom days, date bounds and interval repeats are preserved', () => {
  const initial = { title: 'Recheck', date: '2026-11-20', end: '2026-11-30' };
  const dayRule = validateItem('task', { ...initial, repeat: 'custom', days: [2, 5, 2] }, []);
  const interval = validateItem('task', { ...initial, repeat: 'interval', every: '4' }, []);
  assert.deepEqual(dayRule.days, [2, 5]);
  assert.equal(matchesDate(dayRule, '2026-11-24'), true);
  assert.equal(matchesDate(dayRule, '2026-11-25'), false);
  assert.equal(matchesDate(dayRule, '2026-12-04'), false);
  assert.equal(matchesDate(interval, '2026-11-24'), true);
  assert.equal(matchesDate(interval, '2026-11-27'), false);
  assert.throws(() => validateItem('task', { ...initial, repeat: 'interval', every: 0 }, []), /repeat interval/);
});

test('daily reminder slots repeat inside a time window and complete independently for each profile', async () => {
  const state = seedHousehold();
  const date = '2026-12-18';
  const input = { title: 'Water', person: 'everyone', date, repeat: 'daily', time: '08:00', leadMinutes: 15 };
  const value = validateItem('reminder', { ...input, slotInterval: 120, slotUntil: '12:00' }, state.people);
  assert.deepEqual(dailyTimes(value), ['08:00', '10:00', '12:00']);
  assert.deepEqual(validateItem('reminder', { ...input, times: ['12:00', '08:00', '12:00'] }, state.people).times, ['08:00', '12:00']);
  assert.throws(() => validateItem('reminder', { ...input, slotInterval: 5, slotUntil: '23:59' }, state.people), /48/);
  const row = { id: 'water', kind: 'reminder', rev: 0, deleted: false, value };
  state.rows[row.id] = row;
  const legacyKey = occurrenceKey(row.id, date, 'sam');
  state.rows[legacyKey] = { id: legacyKey, kind: 'completion', rev: 0, deleted: false,
    value: { item: row.id, date, done: true, person: 'sam' } };
  const slot = completionSlot(value, '08:00');
  const key = occurrenceKey(row.id, date, 'alex', slot);
  state.rows[key] = { id: key, kind: 'completion', rev: 0, deleted: false,
    value: { item: row.id, date, done: true, person: 'alex', slot } };
  assert.equal(itemCompleted(state, row, date, 'alex', slot), true);
  assert.equal(itemCompleted(state, row, date, 'alex', '10:00'), false);
  assert.equal(itemCompleted(state, row, date, 'sam', slot), true);
  assert.equal(itemCompleted(state, row, date, 'sam', '10:00'), false);
  assert.equal(itemCompleted(state, row, date, 'alex'), false);
  const restored = await decryptBackup(await encryptBackup(state, 'another test password'), 'another test password');
  assert.deepEqual(restored.rows[key], state.rows[key]);
  assert.equal(restored.rows.water.value.leadMinutes, 15);
  assert.equal(occurrenceKey('bins', date, 'alex'), 'done:bins:2026-12-18:alex');
});

test('an acknowledgement preserves a newer edit made while offline sync is in flight', () => {
  const state = emptyHousehold();
  editRecord(state, 'task-1', 'task', { title: 'Before' }, false, true, 'first');
  editRecord(state, 'task-1', 'task', { title: 'After' }, false, true, 'next');
  const row = { id: 'task-1', rev: 13, kind: 'task', value: { title: 'Before' } };
  applySync(state, { 'task-1': 'first' }, {
    changes: [row], results: [{ id: row.id, status: 'accepted', row }],
    cursor: 13, reset: false, household: { name: state.name, zone: state.zone, people: [] },
  });
  assert.equal(state.rows[row.id].value.title, 'After');
  assert.equal(state.outbox[row.id].mutation, 'next');
  assert.equal(state.outbox[row.id].base, 13);
});

test('a conflicting edit remains local until the user accepts the shared version', () => {
  const state = emptyHousehold();
  editRecord(state, 'task-1', 'task', { title: 'Local' }, false, true, 'first');
  const row = { id: 'task-1', rev: 11, kind: 'task', value: { title: 'Shared' } };
  applySync(state, { 'task-1': 'first' }, {
    changes: [], results: [{ id: row.id, status: 'conflict', row }],
    cursor: 11, reset: false, household: { name: state.name, zone: state.zone, people: [] },
  });
  assert.equal(state.rows[row.id].value.title, 'Local');
  resolveConflict(state, row.id, false);
  assert.equal(state.rows[row.id].value.title, 'Shared');
  assert.deepEqual(state.outbox, {});
});

test('encrypted export round-trips, refuses the wrong password and carries no plaintext household', async () => {
  const sample = seedHousehold();
  const encoded = await encryptBackup(sample, 'a long test password');
  assert.equal(encoded.includes('Household'), false);
  const decoded = await decryptBackup(encoded, 'a long test password');
  assert.deepEqual(decoded.rows, sample.rows);
  await assert.rejects(decryptBackup(encoded, 'different password'), /Check the file and password/);
});

test('calendar event IDs survive a time edit, with a private at-time alert', () => {
  const first = calendarFile([['reminder-a', '2026-11-21', 1, '20261120T090000Z', '20261121T133000Z']]);
  const second = calendarFile([['reminder-a', '2026-11-21', 2, '20261120T090000Z', '20261121T143000Z']]);
  assert.match(first, /UID:reminder-a-2026-11-21@bloom.local/);
  assert.match(second, /UID:reminder-a-2026-11-21@bloom.local/);
  assert.match(second, /DTSTART:20261121T143000Z/);
  assert.match(second, /BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Bloom reminder\r\nTRIGGER:PT0M/);
  assert.match(calendarFile([['reminder-a', '2026-11-21', 2, '20261120T090000Z', '20261121T143000Z', 30]]), /TRIGGER:-PT30M/);
  assert.throws(() => calendarFile([['injected\r\n', '2026-11-21', 1, '20261120T090000Z', '20261121T133000Z']]),
    /Invalid reminder occurrence/);
});

test('calendar delivery requires an explicit reminder opt-in and counts only active rules', () => {
  const state = { ...emptyHousehold(), zone: 'Asia/Kolkata' };
  const today = new Date('2026-11-21T12:00:00Z');
  const value = { date: '2026-11-21', time: '19:00', repeat: 'once', title: 'Reminder' };
  assert.equal(validateItem('reminder', value, []).offline, false);
  assert.equal(validateItem('task', { ...value, offline: true }, []).offline, false);
  assert.equal(validateItem('grocery', { ...value, offline: true }, []).offline, false);
  Object.assign(state.rows, {
    past: { id: 'past', kind: 'reminder', value: { ...value, date: '2026-11-20', offline: true } },
    recurrent: { id: 'recurrent', kind: 'reminder', value: { ...value, date: '2026-11-20', repeat: 'daily', offline: true } },
    active: { id: 'active', kind: 'reminder', value: { ...value, offline: true } },
    removed: { id: 'removed', deleted: true, kind: 'reminder', value: { ...value, offline: true } },
  });
  assert.equal(calendarSlots(state, undefined, today), 2);
  assert.equal(calendarSlots(state, 'active', today), 1);
});

test('the calendar endpoint rejects invalid and revoked links and offers private revalidation', async (t) => {
  const fakeId = 'f'.repeat(64) + '.ics';
  const ctx = (feed, headers) => ({ request: new Request('https://bloom.example/calendar/' + feed, { headers }),
    params: { feed }, env: { SUPABASE_URL: 'https://db.example', SUPABASE_PUBLISHABLE_KEY: 'test-key' } });
  let revoked = false;
  let oversize = false;
  let redirected = false;
  const fetch = t.mock.method(globalThis, 'fetch', async () => redirected ? Response.redirect('https://other.example/')
    : Response.json(revoked ? null : oversize ? Array(CALENDAR_DAYS * CALENDAR_LIMIT * MAX_DAILY_TIMES + 1).fill([]) : []));
  assert.equal((await onRequest(ctx('wrong'))).status, 404);
  assert.equal(fetch.mock.callCount(), 0);
  const result = await onRequest(ctx(fakeId));
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('Cache-Control'), 'private, no-cache');
  assert.equal(result.headers.get('Cloudflare-CDN-Cache-Control'), 'no-store');
  assert.equal(fetch.mock.calls[0].arguments[1].redirect, 'manual');
  assert.ok(fetch.mock.calls[0].arguments[1].signal instanceof AbortSignal);
  assert.equal((await onRequest(ctx(fakeId, { 'If-None-Match': result.headers.get('ETag') }))).status, 304);
  oversize = true;
  assert.equal((await onRequest(ctx(fakeId))).status, 503);
  revoked = true;
  assert.equal((await onRequest(ctx(fakeId))).status, 404);
  assert.equal((await onRequest(ctx(fakeId, { 'If-None-Match': result.headers.get('ETag') }))).status, 404);
  redirected = true;
  assert.equal((await onRequest(ctx(fakeId))).status, 503);
});
