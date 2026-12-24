import assert from 'node:assert/strict';
import test from 'node:test';
import { applyCareSync, emptyCareSync, queueCareNote, resolveCareSync } from '../src/care-sync-model.js';

const feed = { person: 'baby', kind: 'feeding', count: '1', note: 'Bottle' };
const access = () => ({ ...emptyCareSync(), profiles: ['baby'] });
const syncPage = (overrides) => ({
  profiles: ['baby'], canManage: false, cursor: 5, results: [], changes: [], ...overrides,
});

test('care sync preserves edits made while the first write is in flight', () => {
  const state = queueCareNote(access(), feed);
  const [first] = Object.values(state.outbox);
  const { id } = first;
  queueCareNote(state, { ...feed, note: 'After nap' }, id);
  const accepted = { ...state.rows[id], value: first.value, revision: 5 };
  applyCareSync(state, [first], syncPage({
    changes: [accepted], results: [{ id, status: 'accepted', row: accepted }],
  }));
  assert.equal(state.rows[id].value.note, 'After nap');
  assert.equal(state.outbox[id].base, 5);
  const [second] = Object.values(state.outbox);
  const updated = { ...state.rows[id], revision: 6 };
  applyCareSync(state, [second], syncPage({
    cursor: 6, changes: [updated], results: [{ id, status: 'accepted', row: updated }],
  }));
  assert.equal(state.rows[id].revision, 6);
  assert.deepEqual(state.outbox, {});
});

test('revoking a profile purges its existing notes and offline edits', () => {
  const state = queueCareNote(access(), feed);
  const [queued] = Object.values(state.outbox);
  applyCareSync(state, [queued], syncPage({ profiles: [], reset: true, cursor: 0 }));
  assert.deepEqual(state.rows, {});
  assert.deepEqual(state.outbox, {});
  assert.equal(state.dropped, 1);
  assert.throws(() => queueCareNote(state, feed), /sharing access/);
});

test('caregivers can read but cannot change another caregiver’s note', () => {
  const author = queueCareNote(access(), feed);
  const row = { ...Object.values(author.rows)[0], own: false, revision: 5 };
  const reader = applyCareSync(access(), [], syncPage({ changes: [row] }));
  assert.equal(reader.rows[row.id].value.count, 1);
  assert.throws(() => queueCareNote(reader, { ...feed, count: '2' }, row.id), /person who logged/);
});

test('a conflicting edit is held locally until the author chooses a version', () => {
  const state = queueCareNote(access(), feed);
  const [queued] = Object.values(state.outbox);
  const { id } = queued;
  const remote = { ...state.rows[id], value: { ...queued.value, note: 'Already fed' }, revision: 5 };
  applyCareSync(state, [queued], syncPage({ results: [{ id, status: 'conflict', row: remote }] }));
  assert.equal(state.rows[id].value.note, 'Bottle');
  assert.deepEqual(state.outbox, {});
  resolveCareSync(state, id, true);
  assert.equal(state.outbox[id].base, 5);
  assert.equal(state.outbox[id].value.note, 'Bottle');
});
