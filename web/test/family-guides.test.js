import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGuideSteps, startChecklist, markStep, currentRun, checklistDone, mergeLibrary, blankLibrary } from '../src/guides.js';

test('revoking a child grant removes the library, cached checklist, favorite and unsynced handoff', () => {
  const library = { ...blankLibrary(), profiles: ['child'], guides: [doc], favorites: [doc.id] };
  const key = 'run:' + crypto.randomUUID();
  startChecklist(library, doc.id, key);
  markStep(library, doc.id, key, 0, 'done');
  mergeLibrary(library, { profiles:[], editors:[], guides:[], links:[], cursor:0, reset:true, runs:[], results:[] });
  assert.deepEqual(Object.values(library.runs), []);
  assert.equal(library.pending.length, 0);
  assert.equal(library.dropped, 2);
  assert.deepEqual(library.favorites, []);
});

const doc = { id: crypto.randomUUID(), title: 'Baby bag', profile: 'child', steps: ['Diapers','Wipes'], version: 1 };
test('pasted instructions form a checklist that can be continued offline and keeps its own steps after edits', () => {
  const library = { ...blankLibrary(), profiles: ['child'], guides: [doc] };
  const key = 'run:' + crypto.randomUUID();
  assert.deepEqual(parseGuideSteps('1. Diapers\n\n- Wipes'), doc.steps);
  startChecklist(library, doc.id, key);
  markStep(library, doc.id, key, 0, 'done');
  assert.throws(() => markStep(library, doc.id, key, 1, 'skip', '  '));
  markStep(library, doc.id, key, 1, 'skip', 'Already in the car');
  assert.equal(checklistDone(currentRun(library, doc.id, key)), true);
  const sent = library.pending;
  const current = currentRun(library, doc.id, key);
  const remote = { ...current, revision: 2 };
  const page = { guides: [{ ...doc, steps: ['Updated'], version: 2 }], profiles: ['child'], links: [], editors: [],
    cursor: 2, runs: [remote], reset: false, results: sent.map(({ mutation }) => ({ mutation, status: 'ok' })) };
  mergeLibrary(library, page);
  assert.equal(library.pending.length, 0);
  assert.deepEqual(currentRun(library, doc.id, key).steps, ['Diapers','Wipes']);
  assert.equal(currentRun(library, doc.id, key).marks[1].reason, 'Already in the car');
  const next = 'run:' + crypto.randomUUID();
  startChecklist(library, doc.id, next);
  assert.deepEqual(currentRun(library, doc.id, next).steps, ['Updated']);
  assert.equal(checklistDone(currentRun(library, doc.id, next)), false);
});
