import assert from 'node:assert/strict';
import test from 'node:test';
import { validateItem } from '../src/model.js';
import { deviceAlarmSnapshot } from '../src/calendar.js';

const people = [{ id: 'sam', name: 'Sam' }];
const reminder = { title: 'Family event', date: '2026-12-20', time: '09:30' };

test('meal reminders save a category and appointment details preserve valid attendees', () => {
  assert.equal(validateItem('reminder', { ...reminder, reminderType: 'meal' }, people).reminderType, 'meal');
  const details = { with: ' Clinic reception ', attendees: ['sam', 'sam'], venue: 'Lobby', guests: 'Grandparent' };
  const value = validateItem('reminder', { ...reminder, reminderType: 'appointment', appointment: details }, people);
  assert.deepEqual(value.appointment, { with: 'Clinic reception', attendees: ['sam'], venue: 'Lobby', guests: 'Grandparent' });
  assert.equal(validateItem('reminder', { ...value, reminderType: 'general' }, people).appointment, undefined);
  assert.throws(() => validateItem('reminder', { ...value, appointment: { attendees: ['unknown'] } }, people), /attendees/);
});

test('long reminder notes stay on the item while Android keeps its supported preview length', () => {
  const note = 'Line of appointment notes.\n'.repeat(25).trim();
  assert.equal(validateItem('reminder', { ...reminder, note }, people).note, note);
  assert.throws(() => validateItem('task', { ...reminder, note }, people), /240/);
  const occurrence = ['event', '2026-12-20', 1, '20261219T000000Z', '20261220T040000Z', '', { title: 'Appointment', note }];
  assert.equal(deviceAlarmSnapshot([occurrence], true, true).alarms[0].note, note.slice(0, 240));
  assert.equal(deviceAlarmSnapshot([occurrence], true, false).alarms[0].note, undefined);
});
