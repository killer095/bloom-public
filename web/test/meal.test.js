import assert from 'node:assert/strict';
import test from 'node:test';
import { availableWeekPlans, captureMealWeek, mealDailyTotals, mealGroceryEntries, mealLogEntry, mealLogId, mealPrepOn, mealTargetId, mealsOn, mealWeekIngredients, mealWeekPlans, validateMeal } from '../src/meal-model.js';
import { validateItem } from '../src/model.js';

const id = '00000000-0000-4000-8000-000000000705';
const monday = '2026-11-23';
const people = [{ id: 'alex', name: 'Alex' }, { id: 'sam', name: 'Sam' }];
const recipe = {
  title: 'Chickpea stew',
  mealType: 'dinner',
  mealTime: '18:30',
  prepTime: '17:30',
  servings: 4,
  calories: 320,
  protein: 20,
  carbs: null,
  fat: 0,
  ingredients: [{ title: 'Rice', quantity: '1 cup' }, { title: 'Beans', quantity: '1 tin' }],
  note: '',
};

function fixture() {
  const value = validateMeal('meal_plan', id, { ...recipe, person: 'alex', date: monday, repeat: 'weekly' }, people);
  return { people, rows: { [id]: { id, kind: 'meal_plan', value } } };
}

test('meal plans keep prep time, profile, servings and per-serving nutrition bounded', () => {
  const state = fixture();
  assert.equal(mealsOn(state, '2026-11-30', 'alex').length, 1);
  assert.equal(mealsOn(state, '2026-11-30', 'sam').length, 0);
  assert.equal(mealsOn(state, '2026-11-24').length, 0);
  assert.equal(validateMeal('meal_template', id, recipe, people).fat, 0);
  assert.equal(validateMeal('meal_target', mealTargetId('alex'), { person: 'alex', calories: 1900 }, people).protein, null);
  assert.throws(() => validateMeal('meal_target', mealTargetId('sam'), { person: 'alex' }, people), /family profile/);
  assert.throws(() => validateMeal('meal_template', id, { ...recipe, prepTime: '20:00' }, people), /prep time/);
  assert.throws(() => validateMeal('meal_template', id, {
    ...recipe, ingredients: [...recipe.ingredients, { title: ' Ｒｉｃｅ ' }],
  }, people), /listed more than once/);
});

test('prep and eating have independent status, timestamps and weekly occurrences', () => {
  const state = fixture();
  const prep = mealLogEntry(state, id, monday, 'prep', 'done');
  assert.equal(prep.id, mealLogId(id, monday));
  assert.equal(prep.value.meal, 'pending');
  assert.match(prep.value.prepAt, /Z$/);
  state.rows[prep.id] = prep;
  assert.equal(mealLogEntry(state, id, monday, 'prep', 'done'), null);
  const skipped = mealLogEntry(state, id, monday, 'meal', 'skipped');
  state.rows[skipped.id] = skipped;
  assert.equal(skipped.value.prepAt, prep.value.prepAt);
  assert.equal(mealDailyTotals(state, 'alex', monday).calories, null);
  const done = mealLogEntry(state, id, monday, 'meal', 'done');
  state.rows[done.id] = done;
  assert.deepEqual(mealDailyTotals(state, 'alex', monday), { calories: 320, protein: 20, carbs: null, fat: 0 });
  assert.equal(mealDailyTotals(state, 'alex', '2026-11-30').calories, null);
});

test('custom meal occurrences keep their own time and display prep on the previous date', () => {
  const value = validateMeal('meal_plan', id, { ...recipe, person: 'alex', date: monday, repeat: 'custom', slots: [
    { day: 1, mealTime: '07:30', prepTime: '21:00', prepDaysBefore: 1 },
    { day: 4, mealTime: '09:00' },
  ] }, people);
  const state = { people, rows: { [id]: { id, kind: 'meal_plan', value } } };
  assert.equal(mealPrepOn(state, '2026-11-22')[0].mealDate, monday);
  assert.equal(mealPrepOn(state, monday).length, 0);
  assert.equal(mealsOn(state, '2026-11-26')[0].value.mealTime, '09:00');
  assert.throws(() => mealLogEntry(state, id, '2026-11-26', 'prep', 'done'), /meal status/);
});

test('grocery preview skips existing open items and reuses each generated record ID on retries', async () => {
  const state = fixture();
  state.rows.rice = { id: 'rice', kind: 'grocery', value: validateItem('grocery', { title: 'RICE' }, people) };
  const entries = await mealGroceryEntries(state, id, monday);
  assert.deepEqual(entries.map(({ value }) => [value.title, value.category, value.quantity]), [['Beans', 'Meal prep', '1 tin']]);
  const [beans] = entries;
  assert.equal((await mealGroceryEntries(state, id, monday))[0].id, beans.id);
  state.rows[beans.id] = { ...beans, deleted: true };
  assert.deepEqual(await mealGroceryEntries(state, id, monday), []);
  assert.notEqual((await mealGroceryEntries(state, id, '2026-11-30'))[0].id, beans.id);
});

test('shared meals count the logged portions of participating profiles and respect individual alternatives', () => {
  const home = '00000000-0000-4000-8000-000000000710';
  const work = '00000000-0000-4000-8000-000000000711';
  const locations = [{ id: home, name: 'Home' }, { id: work, name: 'Work' }];
  const profiles = [{ id: 'alex', name: 'Alex', place: home }, { id: 'sam', name: 'Sam', place: work }];
  const state = { people: profiles, places: locations, rows: {} };
  const shared = validateMeal('meal_plan', id, { ...recipe, person: 'everyone', place: home, date: monday, repeat: 'once' }, profiles, locations);
  state.rows[id] = { id, kind: 'meal_plan', value: shared };
  assert.equal(mealsOn(state, monday, 'sam').length, 0);
  const eaten = mealLogEntry(state, id, monday, 'meal', 'done', 'alex', 2);
  state.rows[eaten.id] = eaten;
  assert.equal(mealDailyTotals(state, 'alex', monday).calories, 640);
  assert.equal(mealDailyTotals(state, 'sam', monday).calories, null);
  assert.throws(() => mealLogEntry(state, id, monday, 'meal', 'done', 'sam'), /profile/);
  const alternativeId = '00000000-0000-4000-8000-000000000712';
  state.rows[alternativeId] = { id: alternativeId, kind: 'meal_plan',
    value: validateMeal('meal_plan', alternativeId, { ...recipe, title: 'Personal dish', person: 'alex', place: home, date: monday, repeat: 'once', replacesHousehold: true }, profiles, locations) };
  assert.deepEqual(mealsOn(state, monday, 'alex').map(({ id }) => id), [alternativeId]);
  assert.equal(mealDailyTotals(state, 'alex', monday).calories, 640);
});

test('weekly menus snapshot a reusable week and prevent duplicate plans on retry', async () => {
  const state = fixture();
  const snapshots = captureMealWeek(state, monday, 'Personal week', 'alex', '');
  for (const row of snapshots) state.rows[row.id] = row;
  const menu = snapshots.at(-1);
  const next = await mealWeekPlans(state, menu.id, '2026-11-30', 'sam', '');
  assert.equal(next.length, 1);
  assert.equal(next[0].value.person, 'sam');
  assert.equal(next[0].value.title, recipe.title);
  assert.equal(next[0].value.date, '2026-11-30');
  assert.equal(next[0].value.repeat, 'once');
  assert.equal(availableWeekPlans(state, next).length, 1);
  state.rows[next[0].id] = next[0];
  assert.equal(availableWeekPlans(state, await mealWeekPlans(state, menu.id, '2026-11-30', 'sam', ''), 'add').length, 0);
});

test('weekly grocery preview combines only matching units and marks existing items', async () => {
  const state = fixture();
  const second = '00000000-0000-4000-8000-000000000715';
  state.rows[second] = { id: second, kind: 'meal_plan', value: validateMeal('meal_plan', second,
    { ...recipe, person: 'alex', date: '2026-11-24', repeat: 'once', ingredients: [
      { title: 'Rice', quantity: '2 cup' }, { title: 'Beans', quantity: '100 g' },
    ] }, people) };
  const lines = await mealWeekIngredients(state, monday, 'alex', '');
  assert.deepEqual(lines.map(({ title, quantity }) => [title, quantity]), [['Rice', '3 cup'], ['Beans', '1 tin'], ['Beans', '100 g']]);
  state.rows[lines[0].id] = { id: lines[0].id, kind: 'grocery', value: { title: 'Rice' } };
  const retry = await mealWeekIngredients(state, monday, 'alex', '');
  assert.equal(retry[0].id, lines[0].id);
  assert.equal(retry[0].alreadyOpen, true);
});
