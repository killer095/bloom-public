import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decryptBackup, encryptBackup } from '../src/backup.js';
import { familyBranches, familyGenerations } from '../src/family-tree-model.js';
import { applyFamilyRelationships } from '../src/sync.js';

test('family tree shows linked profiles by parentage and includes two parents without duplicating the child', () => {
  const people = ['d', 'a', 'b', 'c', 'e', 'unlinked'].map((id) => ({ id }));
  const links = [
    { from: 'a', to: 'b', type: 'parent' },
    { from: 'b', to: 'c', type: 'mother' },
    { from: 'd', to: 'c', type: 'father' },
    { from: 'a', to: 'e', type: 'sibling' },
    { from: 'b', to: 'd', type: 'partner' },
    { from: 'other-household', to: 'unlinked', type: 'father' },
  ];
  for (const type of ['partner', 'wife', 'husband']) {
    const familyLinks = links.map((link) => link.type === 'partner' ? { ...link, type } : link);
    assert.deepEqual(familyGenerations(people, familyLinks).map((group) => group.map(({ id }) => id)), [
      ['a', 'e'], ['d', 'b'], ['c'],
    ]);
  }
});

test('an older sync response cannot roll back the cached family tree', () => {
  const relationships = [{ from: 'a', to: 'b', type: 'sibling' }];
  const state = applyFamilyRelationships({}, { relationships, relationshipsVersion: 2 });
  applyFamilyRelationships(state, { relationships: [], relationshipsVersion: 1 });
  assert.deepEqual(state.relationships, relationships);
  applyFamilyRelationships(state, { relationships: [], relationshipsVersion: 3 });
  assert.deepEqual(state.relationships, []);
});

test('disconnected family branches are separated and partners stay adjacent', () => {
  const people = ['a','c','b','d','e','f','unlinked'].map((id) => ({ id }));
  const links = [{ from:'a',to:'b',type:'partner' }, { from:'a',to:'e',type:'mother' }, { from:'b',to:'e',type:'father' },
    { from:'c',to:'d',type:'partner' }, { from:'d',to:'f',type:'parent' }];
  assert.deepEqual(familyBranches(people, links).map(({ generations }) => generations.map((group) => group.map(({ id }) => id))), [
    [['a','b'],['e']], [['c','d'],['f']],
  ]);
});

test('encrypted planner backups preserve family links', async () => {
  const people = [{ id: 'a', name: 'Amma' }, { id: 'b', name: 'Anu' }, { id: 'c', name: 'Nanna' }];
  const relationships = [{ from: 'a', to: 'b', type: 'mother' }, { from: 'a', to: 'c', type: 'wife' }];
  const state = { people, relationships, name: 'Family', zone: 'Asia/Kolkata', rows: {} };
  const encrypted = await encryptBackup(state, 'synthetic backup password');
  const restored = await decryptBackup(encrypted, 'synthetic backup password');
  assert.deepEqual(restored.relationships, relationships);
});
