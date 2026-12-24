import assert from 'node:assert/strict';
import test from 'node:test';
import { splitAdminWorkspace, mergeAdminWorkspace, emptyAdminCache } from '../src/admin-cache.js';

test('protected admin access keeps other private records and pending data out of persistent state', () => {
  const normal = { id: 'normal', value: { title: 'Shared' } };
  const own = { id: 'own', private: true, ownPrivate: true, value: { title: 'Own' } };
  const other = { id: 'other', private: true, ownPrivate: false, value: { title: 'Private admin view' } };
  const workspace = { rows: { normal, own, other }, outbox: { other: { private: true } },
    conflicts: { other }, privateAdmin: true };
  const { stored, elevated } = splitAdminWorkspace(workspace);
  assert.deepEqual(Object.keys(stored.rows), ['normal','own']);
  assert.deepEqual(stored.outbox, {});
  assert.deepEqual(stored.conflicts, {});
  assert.equal(stored.privateAdmin, false);
  assert.equal(JSON.stringify(stored).includes('Private admin view'), false);
  assert.deepEqual(mergeAdminWorkspace(stored, elevated).rows.other, other);
  assert.equal(mergeAdminWorkspace(stored, emptyAdminCache()).rows.other, undefined);
});
