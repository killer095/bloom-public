import { ANYONE, validateItem } from './model.js';
import { dateOffset, matchesDate, validDate, validTime } from './schedule.js';
import { isShoppingItem } from './shopping.js';
import { atLocation, locationFor, placeId } from './locations.js';
import { validateRefs } from './reference-model.js';

export const mealKinds = ['meal_plan', 'meal_template', 'meal_target', 'meal_log'];
export const mealTypes = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };
export const mealMetrics = [
  ['calories', 'Calories (kcal)', 10000],
  ['protein', 'Protein (g)', 3000],
  ['carbs', 'Carbohydrates (g)', 3000],
  ['fat', 'Fat (g)', 3000],
];
export const mealStatuses = { pending: 'Pending', done: 'Done', skipped: 'Skipped' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const text = (value, size, label, required = true) => {
  if (typeof (value ?? '') !== 'string') throw new Error(label + ' must be text.');
  const clean = (value ?? '').trim();
  if (Array.from(clean).length > size || (required && !clean)) throw new Error(label + ' must be 1–' + size + ' characters.');
  return clean;
};

function metric(value, label, min, max) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value));
  const amount = numeric ? Number(value) : NaN;
  if (!Number.isInteger(amount) || amount < min || amount > max) throw new Error(label + ' must be between ' + min + ' and ' + max + '.');
  return amount;
}

function macros(value) {
  return Object.fromEntries(mealMetrics.map(([key, label, max]) => [key, metric(value[key], label, 0, max)]));
}

const ingredientKey = (ingredient) => ingredient.title.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');

function timing(value) {
  const { mealTime } = value;
  const prepTime = value.prepTime || null;
  const prepDaysBefore = metric(value.prepDaysBefore, 'Prep days before', 0, 7) ?? 0;
  if (typeof mealTime !== 'string' || !validTime(mealTime)) throw new Error('Choose a meal time.');
  if (prepTime === null ? prepDaysBefore !== 0 :
    typeof prepTime !== 'string' || !validTime(prepTime) || (!prepDaysBefore && prepTime > mealTime)) {
    throw new Error('Choose a prep time on or before the meal time that day.');
  }
  return { mealTime, prepTime, ...(prepDaysBefore ? { prepDaysBefore } : {}) };
}

function recipe(value) {
  const { mealType } = value;
  if (!Object.hasOwn(mealTypes, mealType)) throw new Error('Choose a meal.');
  if (!Array.isArray(value.ingredients) || value.ingredients.length > 12) throw new Error('Add up to 12 ingredients.');
  const ingredients = value.ingredients.map((ingredient) => ({
    title: text(ingredient?.title, 70, 'Ingredient'),
    quantity: text(ingredient?.quantity, 28, 'Quantity', false),
  }));
  if (new Set(ingredients.map(ingredientKey)).size !== ingredients.length) {
    throw new Error('Combine amounts for ingredients listed more than once.');
  }
  const prepared = {
    title: text(value.title, 100, 'Meal name'), mealType, ...timing(value),
    servings: metric(value.servings, 'Servings', 1, 50) ?? 1,
    ...macros(value), ingredients, note: text(value.note, 240, 'Notes', false),
  };
  if (new TextEncoder().encode(JSON.stringify(prepared)).length > 3600) {
    throw new Error('Shorten the ingredients or notes to save this meal.');
  }
  return prepared;
}

const weekday = (date) => new Date(date + 'T00:00:00Z').getUTCDay();

function weeklySlots(value) {
  if (!Array.isArray(value) || !value.length || value.length > 7) throw new Error('Choose at least one day of the week.');
  const slots = value.map((slot) => ({ day: metric(slot.day, 'Weekday', 0, 6), ...timing(slot) }));
  if (slots.some(({ day }) => day === null) || new Set(slots.map(({ day }) => day)).size !== slots.length) {
    throw new Error('Choose one schedule per weekday.');
  }
  return slots.sort((a, b) => a.day - b.day);
}

export const mealLogId = (id, date, person) => 'meal-log-' + id + '-' + date + (person ? '-' + person : '');
export const mealTargetId = (person) => 'meal-target-' + person;

function markedAt(status, time) {
  if (status === 'pending' && time === null) return time;
  if (status !== 'pending' && typeof time === 'string' && /^[2-9]\d{3}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(time)) {
    const date = new Date(time);
    if (Number.isFinite(+date) && date.toISOString() === time) return time;
  }
  throw new Error('Invalid meal check-off time.');
}

export function validateMeal(kind, id, value, people, places) {
  if (!value || typeof value !== 'object') throw new Error('Invalid meal record.');
  const { plan, person, date, repeat, prep, meal } = value;
  if (kind === 'meal_log') {
    if (!uuid.test(plan) || !validDate(date) || id !== mealLogId(plan, date, person)
      || (person !== undefined && (!people.some((profile) => profile.id === person) || prep !== 'pending'))
      || !Object.hasOwn(mealStatuses, prep) || !Object.hasOwn(mealStatuses, meal)) throw new Error('Invalid meal check-off.');
    const portions = metric(value.portions, 'Portions', 1, 50);
    if (portions !== null && meal !== 'done') throw new Error('Choose portions only for an eaten meal.');
    return { plan, date, prep, meal, prepAt: markedAt(prep, value.prepAt), mealAt: markedAt(meal, value.mealAt),
      ...(person ? { person } : {}), ...(portions !== null ? { portions } : {}) };
  }
  if (kind === 'meal_target') {
    if (id !== mealTargetId(person) || !people.some((profile) => profile.id === person)) throw new Error('Choose a family profile.');
    return { person, ...macros(value) };
  }
  if (!uuid.test(id)) throw new Error('Invalid meal ID.');
  if (kind === 'meal_template') {
    if (value.weekEntries !== undefined) {
      const { weekEntries } = value;
      if (!Array.isArray(weekEntries) || !weekEntries.length || weekEntries.length > 36) throw new Error('Choose between 1 and 36 meals.');
      const clean = weekEntries.map(({ day, recipe: recipeId }) => {
        if (!Number.isInteger(day) || day < 0 || day > 6 || !uuid.test(recipeId)) throw new Error('Invalid weekly menu entry.');
        return { day, recipe: recipeId };
      });
      if (new Set(clean.map(({ recipe }) => recipe)).size !== clean.length) throw new Error('Duplicate weekly menu entry.');
      return { title: text(value.title, 100, 'Menu name'), weekEntries: clean };
    }
    const refs = validateRefs(value.refs);
    return { ...recipe(value), ...(value.weekRecipe === true ? { weekRecipe: true } : {}), ...(refs ? { refs } : {}) };
  }
  if (kind !== 'meal_plan' || (person !== ANYONE && !people.some((profile) => profile.id === person))
    || !validDate(date) || !['once', 'weekly', 'custom'].includes(repeat)) throw new Error('Choose a profile, date and repeat interval.');
  const slots = repeat === 'custom' ? weeklySlots(value.slots) : null;
  const planned = slots ? { ...value, mealTime: slots[0].mealTime, prepTime: slots[0].prepTime, prepDaysBefore: slots[0].prepDaysBefore } : value;
  if (value.place && (!placeId.test(value.place) || (places && !places.some(({ id }) => id === value.place)))) {
    throw new Error('Choose a family location.');
  }
  if (value.replacesHousehold && person === ANYONE) throw new Error('Choose an individual profile for a household meal replacement.');
  const refs = validateRefs(value.refs);
  return { ...recipe(planned), person, date, repeat, ...(refs ? { refs } : {}), ...(slots ? { slots } : {}), ...(value.place ? { place: value.place } : {}),
    ...(value.replacesHousehold === true ? { replacesHousehold: true } : {}) };
}

export function mealRows(state, kind) {
  return Object.values(state.rows).filter((row) => row.kind === kind && !row.deleted);
}

export function mealWeekStart(date) {
  return dateOffset(date, -((weekday(date) + 6) % 7));
}

export function mealsOn(state, date, person, place) {
  const plans = mealRows(state, 'meal_plan')
    .filter(({ value }) => !person || value.person === ANYONE || (Array.isArray(person) ? person.includes(value.person) : value.person === person))
    .filter(({ value }) => !person || value.person !== ANYONE || !value.place ||
      mealParticipants(state, value).some(({ id }) => Array.isArray(person) ? person.includes(id) : person === id))
    .filter(({ value }) => atLocation(state, value, place))
    .flatMap((row) => {
      const occurrence = mealOn(row.value, date);
      return occurrence ? [{ ...row, value: occurrence }] : [];
    })
    .sort((a, b) => a.value.mealTime.localeCompare(b.value.mealTime) || a.value.title.localeCompare(b.value.title));
  if (!person || Array.isArray(person)) return plans;
  const replaced = new Set(plans.filter(({ value }) => value.person === person && value.replacesHousehold).map(({ value }) => value.mealType));
  return plans.filter(({ value }) => value.person !== ANYONE || !replaced.has(value.mealType));
}

export function mealParticipants(state, value) {
  return state.people.filter((profile) => value.person === profile.id ||
    (value.person === ANYONE && (!value.place || !profile.place || value.place === profile.place)));
}

export function mealOn(value, date) {
  if (value.repeat !== 'custom') return matchesDate(value, date) ? value : null;
  const slot = date >= value.date && value.slots?.find(({ day }) => day === weekday(date));
  return slot ? { ...value, ...slot, prepDaysBefore: slot.prepDaysBefore ?? 0 } : null;
}

export function mealPrepOn(state, date, person, place) {
  return Array.from({ length: 8 }, (_, days) => {
    const mealDate = dateOffset(date, days);
    return mealsOn(state, mealDate, person, place)
      .filter(({ value }) => value.prepTime && (value.prepDaysBefore ?? 0) === days)
      .map((row) => ({ row, mealDate }));
  }).flat().sort((a, b) => a.row.value.prepTime.localeCompare(b.row.value.prepTime));
}

export function mealLogFor(state, plan, date, person) {
  const saved = state.rows[mealLogId(plan, date, person)];
  return saved && !saved.deleted ? saved.value : { plan, date, prep: 'pending', meal: 'pending', prepAt: null, mealAt: null,
    ...(person ? { person } : {}) };
}

function requireOccurrence(state, id, date) {
  const row = state.rows[id];
  const occurrence = row?.kind === 'meal_plan' && !row.deleted && validDate(date) && mealOn(row.value, date);
  if (!occurrence) {
    throw new Error('This meal no longer appears on the selected date.');
  }
  return occurrence;
}

export function mealLogEntry(state, plan, date, part, status, person, portions) {
  const value = requireOccurrence(state, plan, date);
  if (!['prep', 'meal'].includes(part) || !Object.hasOwn(mealStatuses, status) || (part === 'prep' && !value.prepTime)) {
    throw new Error('Choose a date and meal status.');
  }
  if (person && (part !== 'meal' || value.person !== ANYONE || !mealParticipants(state, value).some(({ id }) => id === person))) {
    throw new Error('Choose a participating profile.');
  }
  const id = mealLogId(plan, date, person);
  const previous = mealLogFor(state, plan, date, person);
  const amount = part === 'meal' && status === 'done' ? metric(portions, 'Portions', 1, 50) ?? 1 : null;
  if (previous[part] === status && (amount === null || (previous.portions ?? 1) === amount)) return null;
  const entry = { ...previous, [part]: status, [part + 'At']: status === 'pending' ? null : new Date().toISOString() };
  if (part === 'meal') {
    delete entry.portions;
    if (amount !== null && amount !== 1) entry.portions = amount;
  }
  return { id, kind: 'meal_log', value: validateMeal('meal_log', id, entry, state.people) };
}

export function mealDailyTotals(state, person, date, place) {
  const logs = mealsOn(state, date, '', place).flatMap(({ id, value }) => {
    if (value.person !== person && value.person !== ANYONE) return [];
    const log = mealLogFor(state, id, date, value.person === ANYONE ? person : undefined);
    return log.meal === 'done' ? [{ value, portions: log.portions ?? 1 }] : [];
  });
  return Object.fromEntries(mealMetrics.map(([key]) => {
    const known = logs.filter(({ value }) => Number.isInteger(value[key])).map(({ value, portions }) => value[key] * portions);
    return [key, known.length ? known.reduce((sum, value) => sum + value, 0) : null];
  }));
}

export function captureMealWeek(state, week, title, person, place) {
  const id = crypto.randomUUID();
  const snapshots = [];
  const weekEntries = [];
  for (let day = 0; day < 7; day++) {
    const date = dateOffset(mealWeekStart(week), day);
    const plans = mealsOn(state, date, person === ANYONE ? '' : person, place)
      .filter(({ value }) => person !== ANYONE || value.person === ANYONE);
    for (const { value } of plans) {
      const recipeId = crypto.randomUUID();
      snapshots.push({ id: recipeId, kind: 'meal_template',
        value: validateMeal('meal_template', recipeId, { ...value, weekRecipe: true }, state.people) });
      weekEntries.push({ day, recipe: recipeId });
    }
  }
  return [...snapshots, { id, kind: 'meal_template',
    value: validateMeal('meal_template', id, { title, weekEntries }, state.people) }];
}

async function weekPlanId(values) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(values))));
  hash[6] = (hash[6] & 15) | 64;
  hash[8] = (hash[8] & 63) | 128;
  const hex = Array.from(hash.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export async function mealWeekPlans(state, menu, week, person, place) {
  const row = state.rows[menu];
  if (row?.deleted || !Array.isArray(row?.value?.weekEntries) || !validDate(week)) throw new Error('Choose a saved weekly menu and week.');
  return Promise.all(row.value.weekEntries.map(async ({ day, recipe: recipeId }) => {
    const saved = state.rows[recipeId];
    if (saved?.kind !== 'meal_template' || saved.deleted || !saved.value.weekRecipe) throw new Error('This weekly menu is missing a recipe.');
    const date = dateOffset(mealWeekStart(week), day);
    const id = await weekPlanId([menu, recipeId, date, person, place || '']);
    return { id, kind: 'meal_plan',
      value: validateMeal('meal_plan', id, { ...saved.value, date, repeat: 'once', person, place }, state.people, state.places) };
  }));
}

export function availableWeekPlans(state, entries, overlap = 'fill') {
  return entries.filter(({ id, value }) => !Object.hasOwn(state.rows, id) && (overlap === 'add' ||
    !mealsOn(state, value.date).some(({ value: existing }) => existing.person === value.person && existing.mealType === value.mealType &&
      locationFor(state, existing)?.id === locationFor(state, value)?.id)));
}

export function mealIngredients(state, id, date) {
  const meal = requireOccurrence(state, id, date);
  const openNames = new Set(Object.values(state.rows)
    .filter((row) => isShoppingItem(row) && !row.value.checked)
    .map(({ value }) => ingredientKey(value)));
  return meal.ingredients.map((value) => ({ ...value, alreadyOpen: openNames.has(ingredientKey(value)) }));
}

export async function mealGroceryEntries(state, id, date) {
  const ingredients = mealIngredients(state, id, date);
  const encoder = new TextEncoder();
  return Promise.all(ingredients.map(async (ingredient) => {
    const hash = await crypto.subtle.digest('SHA-256', encoder.encode(ingredientKey(ingredient)));
    const suffix = Array.from(new Uint8Array(hash).slice(0, 10), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const groceryId = 'meal-grocery-' + id + '-' + date + '-' + suffix;
    if (ingredient.alreadyOpen || Object.hasOwn(state.rows, groceryId)) return null;
    return { id: groceryId, kind: 'grocery', value: validateItem('grocery', { ...ingredient, category: 'Meal prep' }, state.people) };
  })).then((entries) => entries.filter(Boolean));
}

function numericQuantity(value) {
  const match = /^(\d{1,5})(?:\.(\d{1,3}))?(?:\s+([^\d]+))?$/.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'));
  return amount > 0 ? { amount, unit: (match[3] ?? '').trim().toLowerCase().replace(/\s+/g, ' ') } : null;
}

export async function mealWeekIngredients(state, week, person, place) {
  const start = mealWeekStart(week);
  const groups = new Map();
  for (let day = 0; day < 7; day++) {
    const date = dateOffset(start, day);
    for (const row of mealsOn(state, date, person, place)) {
      for (const ingredient of row.value.ingredients) {
        const parsed = numericQuantity(ingredient.quantity);
        const key = JSON.stringify([ingredientKey(ingredient), ...(parsed ? ['numeric', parsed.unit] : [row.id, date])]);
        if (parsed && groups.has(key)) groups.get(key).amount += parsed.amount;
        else groups.set(key, { ...ingredient, ...(parsed ?? {}) });
      }
    }
  }
  const openNames = new Set(Object.values(state.rows).filter((row) => isShoppingItem(row) && !row.value.checked)
    .map(({ value }) => ingredientKey(value)));
  return Promise.all([...groups].map(async ([key, ingredient]) => {
    const quantity = ingredient.amount == null ? ingredient.quantity :
      String(ingredient.amount / 1000) + (ingredient.unit ? ' ' + ingredient.unit : '');
    const id = 'meal-week-grocery-' + await weekPlanId([start, person || '', place || '', key]);
    return { id, title: ingredient.title, quantity, alreadyOpen: openNames.has(ingredientKey(ingredient)) || Object.hasOwn(state.rows, id) };
  }));
}
