import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decryptBackup, encryptPrivateFile, readPrivateFile } from '../src/backup.js';
import { careNote, elapsed, emptyJournal, journalAction, journalDay, validateJournal } from '../src/journal-model.js';

test('daily log preserves intentional zeros and rejects invalid or empty records', () => {
  const date = '2026-11-22';
  assert.deepEqual(journalDay({ date, sleep: '0', water: '250', steps: '0', note: 'Rest' }),
    { date, sleep: 0, water: 250, steps: 0, note: 'Rest' });
  assert.throws(() => journalDay({ date: '2026-02-30', sleep: 8 }), /valid date/);
  assert.throws(() => journalDay({ date, water: '0.5' }), /Water/);
  assert.throws(() => journalDay({ date, note: ' ' }), /measurement or write about your day/);
  const reflection = journalDay({ date, accomplished: 'Took a walk', unfinished: 'Call home', tomorrow: 'Buy dal' });
  assert.equal(validateJournal({ ...emptyJournal(), days: { [date]: reflection } }).days[date].tomorrow, 'Buy dal');
});

test('journal session times survive reload and duplicate start/finish', () => {
  const start = 1000;
  let state = journalAction(emptyJournal(), 'start-kicks', start);
  state = journalAction(state, 'start-kicks', 2000);
  state = journalAction(state, 'count-kick', 3000);
  state = journalAction(state, 'count-kick', 4000);
  state = journalAction(state, 'undo-kick', 5000);
  state = validateJournal(JSON.parse(JSON.stringify(state)));
  state = journalAction(state, 'finish-kicks', 12000);
  state = journalAction(state, 'finish-kicks', 13000);
  assert.deepEqual(state.kickSessions, [{ start, end: 12000, count: 1 }]);
  state = journalAction(state, 'start-contraction', 15000);
  state = journalAction(validateJournal(state), 'finish-contraction', 42500);
  assert.equal(elapsed(state.contractions[0].start, state.contractions[0].end), 27);
  assert.throws(() => validateJournal({ ...state, contractions: [{ start: 3, end: 1 }] }), /duration/);
});

test('journal and archive backups are encrypted, tamper-resistant, and cannot be restored as planner rows', async () => {
  const state = emptyJournal();
  state.days['2026-11-22'] = journalDay({ date: '2026-11-22', note: 'sensitive marker' });
  state.careNotes.push(careNote({ id: crypto.randomUUID(), person: 'alex', personName: 'Alex', kind: 'toilet',
    count: '3', note: 'synthetic private care note', createdAt: 1000 }));
  const password = 'long synthetic password';
  const encrypted = await encryptPrivateFile('journal', state, password);
  assert.ok(!encrypted.includes('sensitive marker'));
  assert.ok(!encrypted.includes('synthetic private care note'));
  assert.deepEqual(validateJournal(await readPrivateFile('journal', encrypted, password)), state);
  await assert.rejects(readPrivateFile('journal', encrypted, 'bad password'), /Could not open/);
  await assert.rejects(decryptBackup(encrypted, password), /Could not open/);
  const archive = await encryptPrivateFile('archive', { sections: [{ title: 'Daily logs', rows: [{ note: 'sensitive marker' }] }] }, password);
  const relabelled = JSON.stringify({ ...JSON.parse(archive), kind: 'journal' });
  await assert.rejects(readPrivateFile('journal', relabelled, password), /Could not open/);
});

test('care notes can be untimed references or dated counts, and older journal backups still open', () => {
  const legacy = emptyJournal();
  delete legacy.careNotes;
  assert.deepEqual(validateJournal(legacy).careNotes, []);
  const reference = { id: crypto.randomUUID(), person: 'child', kind: 'supplies', title: 'Pack spare clothes', createdAt: 1000 };
  assert.equal(careNote(reference).date, '');
  assert.equal(careNote(reference).time, '');
  assert.equal(careNote({ ...reference, kind: 'diaper', date: '2026-12-20', count: '0' }).count, 0);
  assert.throws(() => careNote({ ...reference, time: '09:00' }), /valid date/);
  assert.throws(() => validateJournal({ ...legacy, careNotes: [reference, reference] }), /Duplicate/);
});
