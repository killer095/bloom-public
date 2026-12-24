import assert from 'node:assert/strict';
import test from 'node:test';
import { fitnessProgress } from '../src/fitness-progress.js';
import { mealLogId } from '../src/meal-model.js';
import { emptyHousehold } from '../src/model.js';
import { occurrenceKey } from '../src/schedule.js';

test('weekly progress compares profile measurements and logged meals and excludes upcoming workouts', () => {
  const state = emptyHousehold();
  state.rows = {
    lunch: { id: 'lunch', kind: 'meal_plan', value: { date: '2026-11-23', repeat: 'once', person: 'alex',
      mealTime: '12:30', calories: 500, protein: 33 } },
    skipped: { id: 'skipped', kind: 'meal_plan', value: { date: '2026-11-24', repeat: 'once', person: 'alex',
      mealTime: '12:30', calories: 500, protein: 30 } },
    walk: { id: 'walk', kind: 'task', value: { activity: 'exercise', person: 'alex', date: '2026-11-23', repeat: 'daily' } },
    family: { id: 'family', kind: 'task', value: { activity: 'exercise', person: 'everyone', date: '2026-11-23', repeat: 'daily' } },
    [mealLogId('lunch', '2026-11-23')]: { value: { meal: 'done' } },
    [occurrenceKey('walk', '2026-11-23')]: { value: { done: true } },
  };
  const logs = [
    { date: '2026-11-24', value: { weight: 87, waist: 97 } },
    { date: '2026-11-23', value: { weight: 88, waist: 98 } },
    { date: '2026-11-22', value: { weight: 89 } },
  ];
  const { current, prior } = fitnessProgress(state, logs, 'alex', '2026-11-24');
  assert.deepEqual(current, { start: '2026-11-23', end: '2026-11-24', weight: 87.5, weighIns: 2,
    waist: 97, planned: 2, completed: 1, calories: 500, protein: 33 });
  assert.equal(prior.weight, 89);
  assert.equal(prior.calories, null);
});
