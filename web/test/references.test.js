import test from 'node:test';
import assert from 'node:assert/strict';
import { mediaKind, normalizeLink, validateRefs } from '../src/reference-model.js';
import { validateItem } from '../src/model.js';
import { validateMeal } from '../src/meal-model.js';

const photoId = '0b5c3f4e-6d1a-4c2b-9e8f-1a2b3c4d5e6f';

test('links are normalized to https and unsafe schemes are refused', () => {
  assert.equal(normalizeLink('youtube.com/watch?v=abc'), 'https://youtube.com/watch?v=abc');
  assert.equal(normalizeLink('http://example.com/recipe'), 'https://example.com/recipe');
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://example.com', 'https://localhost', 'https://user:pw@example.com', '']) {
    assert.throws(() => normalizeLink(bad), undefined, bad);
  }
});

test('references keep only known fields and enforce the limit', () => {
  assert.deepEqual(validateRefs([{ type: 'link', url: 'example.com', label: '  Recipe ', extra: 1 },
    { type: 'photo', id: photoId, name: 'tap.jpg' }]),
  [{ type: 'link', url: 'https://example.com/', label: 'Recipe' }, { type: 'photo', id: photoId, name: 'tap.jpg' }]);
  assert.equal(validateRefs('[]'), undefined);
  assert.throws(() => validateRefs(Array.from({ length: 7 }, () => ({ type: 'link', url: 'https://example.com' }))));
  assert.throws(() => validateRefs([{ type: 'photo', id: 'not-a-uuid' }]));
  assert.throws(() => validateRefs([{ type: 'photo', id: photoId }, { type: 'video', id: photoId }]));
});

test('media kind accepts photos and short videos only', () => {
  assert.equal(mediaKind({ type: 'image/jpeg', size: 10 }), 'photo');
  assert.equal(mediaKind({ type: 'video/mp4', size: 10 }), 'video');
  assert.throws(() => mediaKind({ type: 'video/mp4', size: 13_000_000 }));
  assert.throws(() => mediaKind({ type: 'application/pdf', size: 10 }));
});

test('tasks, reminders and meals carry references; groceries do not', () => {
  const refs = JSON.stringify([{ type: 'link', url: 'https://example.com/how-to' }]);
  assert.deepEqual(validateItem('task', { title: 'Fix the tap', refs }, []).refs, [{ type: 'link', url: 'https://example.com/how-to' }]);
  assert.equal(validateItem('task', { title: 'No refs', refs: '[]' }, []).refs, undefined);
  assert.equal(validateItem('grocery', { title: 'Milk', refs }, []).refs, undefined);
  const meal = validateMeal('meal_template', photoId, { title: 'Dal', mealType: 'dinner', mealTime: '19:30', servings: '2', ingredients: [],
    refs: [{ type: 'link', url: 'https://example.com/dal' }] }, []);
  assert.deepEqual(meal.refs, [{ type: 'link', url: 'https://example.com/dal' }]);
});
