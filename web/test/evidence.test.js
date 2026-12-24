import assert from 'node:assert/strict';
import test from 'node:test';
import { preparePhoto, proofEntry } from '../src/evidence-model.js';
import { validateItem } from '../src/model.js';

const people = [{ id: 'sam', name: 'Sam' }];
const task = { title: 'Garden', person: 'sam', date: '2026-12-18', repeat: 'once' };
const occurrence = 'done:task-1:2026-12-18';
const position = { coords: { latitude: 1, longitude: 2, accuracy: 14 } };

test('task evidence requirements preserve ordinary task records and validate GPS-only tasks', () => {
  assert.ok(!Object.hasOwn(validateItem('task', task, people), 'evidence'));
  const gps = validateItem('task', { ...task, evidence: 'gps' }, people);
  assert.equal(gps.evidenceGps, true);
  assert.throws(() => proofEntry('task-1', occurrence, gps), /GPS/);
  const entry = proofEntry('task-1', occurrence, gps, undefined, position);
  assert.equal(entry.latitude, '1');
  assert.equal(entry.accuracy, '14');
  assert.ok(!Object.hasOwn(entry, 'file'));
});

test('required photo and GPS reject missing, wrong type, oversized and missing location evidence', () => {
  const proof = validateItem('task', { ...task, evidence: 'photo', evidenceGps: true }, people);
  assert.throws(() => proofEntry('task-1', occurrence, proof, undefined, position), /photo/);
  assert.throws(() => proofEntry('task-1', occurrence, proof, new File(['dummy'], 'video.mp4', {type:'video/mp4'}), position), /photo/);
  const file = new File(['dummy'], 'sample.jpg', {type:'image/jpeg'});
  assert.throws(() => proofEntry('task-1', occurrence, proof, file), /GPS/);
  assert.equal(proofEntry('task-1', occurrence, proof, file, position).file, file);
  assert.throws(() => proofEntry('task-1', occurrence, proof, {size:5_000_001,type:'image/jpeg'}, position), /photo/);
});

test('proof photos are redrawn into a fresh JPEG so no original metadata travels with them', async () => {
  const original = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 8, 69, 120, 105, 102, 0, 0])], 'IMG_1.jpg', { type: 'image/jpeg' });
  const calls = [];
  let closed = false;
  const image = { width: 4000, height: 3000, close: () => { closed = true; } };
  const photo = await preparePhoto(original, {
    decode: async (file) => { assert.equal(file, original); return image; },
    encode: async (source, width, height, quality) => {
      calls.push([width, height, quality]);
      return new Blob([new Uint8Array(calls.length === 1 ? 6_000_000 : 1000)], { type: 'image/jpeg' });
    },
  });
  assert.equal(photo.type, 'image/jpeg');
  assert.equal(photo.name, 'photo.jpg');
  assert.equal(photo.size, 1000);
  assert.deepEqual(calls, [[2560, 1920, 0.88], [2560, 1920, 0.75]]);
  assert.ok(closed);
  assert.notDeepEqual(new Uint8Array(await photo.arrayBuffer()).slice(0, 4), new Uint8Array([0xff, 0xd8, 0xff, 0xe1]));
});

test('photos that cannot be decoded or redrawn are refused with a clear message', async () => {
  const heic = new File([new Uint8Array([1, 2, 3])], 'IMG_2.heic', { type: 'image/heic' });
  await assert.rejects(preparePhoto(heic, { decode: async () => { throw new Error('unsupported'); } }), /cannot convert HEIC/);
  const jpeg = new File([new Uint8Array([1, 2, 3])], 'IMG_3.jpg', { type: 'image/jpeg' });
  await assert.rejects(preparePhoto(jpeg, { decode: async () => { throw new Error('broken'); } }), /could not be read/);
  await assert.rejects(preparePhoto(new File(['x'], 'a.gif', { type: 'image/gif' })), /supported photo/);
  await assert.rejects(preparePhoto(jpeg, { decode: async () => ({ width: 10, height: 10 }),
    encode: async () => new Blob([new Uint8Array(6_000_000)], { type: 'image/jpeg' }) }), /under 5 MB/);
});
