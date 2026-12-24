import assert from 'node:assert/strict';
import test from 'node:test';
import { availableRoutineTasks, buildRoutine, captureRoutine } from '../src/routines.js';
import { validateItem } from '../src/model.js';
import { encryptBackup, decryptBackup } from '../src/backup.js';

function fixture() {
  const people = [{ id: 'sam', name: 'Sam' }];
  const rows = Object.fromEntries([
    ['walk', { title: 'Morning walk', person: 'sam', date: '2026-12-18', time: '08:00', activity: 'exercise', exercise: 'walking', minutes: 30, repeat: 'daily' }],
    ['photo', { title: 'Water garden', date: '2026-12-18', evidence: 'photo', evidenceGps: true }],
    ['private', { title: 'Personal task', date: '2026-12-18' }],
  ].map(([id, value]) => [id, { id, kind: 'task', value: validateItem('task', value, people), ...(id === 'private' ? { private: true } : {}) }]));
  return { name: 'Fixture', zone: 'Asia/Kolkata', people, places: [], rows };
}

test('shared routines preserve exercise and evidence requirements, applying each offset once', async () => {
  const state = fixture();
  assert.throws(() => captureRoutine(state, 'Private', [{ id: 'private', offset: 0 }]), /shared tasks/);
  const template = captureRoutine(state, 'Morning', [{ id: 'walk', offset: 0 }, { id: 'photo', offset: 2 }]);
  state.rows[template.id] = template;
  const plans = await buildRoutine(state, template.id, '2026-12-21');
  assert.deepEqual(plans.map(({ value }) => [value.title, value.date, value.repeat]), [
    ['Morning walk', '2026-12-21', 'once'], ['Water garden', '2026-12-23', 'once'],
  ]);
  assert.equal(plans[0].value.minutes, 30);
  assert.equal(plans[0].value.person, 'sam');
  assert.equal(plans[1].value.evidence, 'photo');
  assert.equal(plans[1].value.evidenceGps, true);
  state.rows[plans[0].id] = { ...plans[0], deleted: true };
  assert.deepEqual(availableRoutineTasks(state, await buildRoutine(state, template.id, '2026-12-21')).map(({ id }) => id), [plans[1].id]);
  const backup = await encryptBackup(state, 'synthetic backup password');
  assert.deepEqual((await decryptBackup(backup, 'synthetic backup password')).rows[template.id].value, template.value);
});
