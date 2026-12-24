import { pendingFormRefs, referenceFields } from './references.js';
import { locale, t } from './i18n.js';
import { openSheet } from './dialogs.js';
import { ANYONE, personAny } from './model.js';
import { locationFor } from './locations.js';
import {
  mealDailyTotals, mealIngredients, mealLogFor, mealMetrics, mealParticipants, mealPrepOn, mealRows, mealStatuses, mealsOn, mealTargetId,
  mealTypes, mealWeekStart, validateMeal,
} from './meal-model.js';
import { dateOffset, validDate } from './schedule.js';
import { locationFilter, placeOptions, referenceBadge, safe } from './view.js';

const dateFormat = () => new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dateLabel = (date) => dateFormat().format(new Date(date + 'T12:00:00Z'));
const option = (id, title, current) => `<option value="${safe(id)}"${id === current ? ' selected' : ''}>${safe(title)}</option>`;
const rowData = (row, date) => `data-id="${safe(row.id)}" data-date="${safe(date)}"`;
const error = '<p class="sheet-error" role="alert"></p>';
const num = new Intl.NumberFormat();
const defaultMealTimes = { breakfast: '08:00', lunch: '13:00', dinner: '19:00', snack: '16:00' };
const weeklyMealOrder = ['breakfast', 'lunch', 'snack', 'dinner'];
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function checkOff(row, date, part, status, profile, portions) {
  const label = part === 'prep' ? 'Prep' : profile?.name ?? 'Meal';
  const action = (next, title) => `<button class="button" data-act="meal-log" ${rowData(row, date)}
    data-part="${part}" data-status="${next}"${profile ? ` data-person="${safe(profile.id)}"` : ''} aria-label="${safe(t(title) + ' ' + (part === 'prep' ? 'prep for ' : '') + row.value.title + (profile ? ' · ' + profile.name : ''))}">${t(title)}</button>`;
  return `<div class="meal-status"><span>${safe(t(label))} · ${t(mealStatuses[status])}${status === 'done' && part === 'meal' ? ' · ' + (portions ?? 1) + ' serving(s)' : ''}</span><div>
    ${part === 'meal' && status === 'pending' ? `<label class="meal-portion"><span>Servings</span><input aria-label="${safe('Servings for ' + (profile?.name ?? row.value.title))}" type="number" min="1" max="50" step="1" value="1"></label>` : ''}
    ${status === 'pending' ? action('done', part === 'prep' ? 'Prepared' : 'Ate meal') + action('skipped', 'Skip') : action('pending', 'Reset')}
  </div></div>`;
}

function planItem(state, row, date, selectedPerson) {
  const value = row.value;
  const log = mealLogFor(state, row.id, date);
  const person = [personAny, ...state.people].find(({ id }) => id === value.person)?.name ?? 'Profile';
  const location = locationFor(state, value);
  return `<li class="meal-card"><div class="meal-card-head"><div><strong>${safe(value.title)}</strong>
    <p class="task-detail">${t(mealTypes[value.mealType])} · ${safe(value.mealTime)} · ${safe(person)}${location ? ' · ' + safe(location.name) : ''}
    ${value.repeat !== 'once' ? ' · Weekly' : ''}${value.replacesHousehold ? ' · Personal alternative' : ''}</p>
    <p class="task-detail">${value.servings === 1 ? '1 serving' : safe(value.servings) + ' servings'}${value.prepTime ?
      ' · Prep ' + (value.prepDaysBefore ? safe(dateLabel(dateOffset(date, -value.prepDaysBefore))) + ' · ' : '') + safe(value.prepTime) : ''}</p>
    </div>${referenceBadge(row.id, value.refs)}<button class="button" data-act="meal-edit" data-kind="meal_plan" ${rowData(row, date)} aria-label="${safe('Edit ' + value.title)}" data-copy="Edit">Edit</button></div>
    ${value.note ? `<p class="meal-note">${safe(value.note)}</p>` : ''}
    ${value.prepTime ? checkOff(row, date, 'prep', log.prep) : ''}
    ${value.person === ANYONE && state.people.length ? mealParticipants(state, value)
      .filter(({ id }) => !selectedPerson || selectedPerson === id)
      .filter(({ id }) => mealsOn(state, date, id).some((planned) => planned.id === row.id) ||
        mealLogFor(state, row.id, date, id).meal !== 'pending')
      .map((profile) => {
        const personal = mealLogFor(state, row.id, date, profile.id);
        return checkOff(row, date, 'meal', personal.meal, profile, personal.portions);
      }).join('') + (log.meal !== 'pending' ? `<p class="task-detail">Previous household check-off: ${t(mealStatuses[log.meal])}</p>` : '')
      : checkOff(row, date, 'meal', log.meal, undefined, log.portions)}
    ${value.ingredients.length ? `<button class="button" data-act="meal-ingredients" ${rowData(row, date)} aria-label="${safe('Ingredients for ' + value.title)}" data-copy="Ingredients">Ingredients</button>` : ''}
    </li>`;
}

function targetPanel(state, profile, date, place) {
  const row = state.rows[mealTargetId(profile.id)];
  const target = row?.deleted ? null : row?.value;
  const total = mealDailyTotals(state, profile.id, date, place);
  return `<section class="section list-card meal-target-card"><div class="meal-card-head"><div>
    <h3>${safe(profile.name)}</h3><p class="task-detail">${safe(dateLabel(date))} · portions marked eaten</p>
    </div><button class="button" data-act="meal-edit" data-kind="meal_target" data-id="${safe(mealTargetId(profile.id))}"
      aria-label="${safe('Edit targets for ' + profile.name)}" data-copy="Edit targets">Edit targets</button></div>
    <dl class="meal-metrics">${mealMetrics.map(([key, label]) =>
      `<div><dt>${t(label)}</dt><dd>${total[key] === null ? '—' : num.format(total[key])}${Number.isInteger(target?.[key]) ? ' / ' + num.format(target[key]) : ''}</dd></div>`
    ).join('')}</dl>
  </section>`;
}

export function mealPrepSection(state, date, person, place) {
  const meals = mealPrepOn(state, date, person, place).filter(({ row, mealDate }) => mealLogFor(state, row.id, mealDate).prep === 'pending');
  if (!meals.length) return '';
  return `<section class="section"><div class="section-head"><h2 data-copy="Meal prep today">Meal prep today</h2></div>
    <ul class="list-card">${meals.map(({ row, mealDate }) => `<li class="meal-card"><span><strong>${safe(row.value.title)}</strong>
      <p class="task-detail">Prep ${safe(row.value.prepTime)}${mealDate !== date ? ' · Meal ' + safe(dateLabel(mealDate)) : ''}</p></span>
      ${checkOff(row, mealDate, 'prep', 'pending')}</li>`).join('')}</ul></section>`;
}

export function mealView(state, today, weekStart, selectedDate, person = '', place = '') {
  const week = validDate(weekStart) ? mealWeekStart(weekStart) : mealWeekStart(today);
  const dates = Array.from({ length: 7 }, (_, offset) => dateOffset(week, offset));
  const date = dates.includes(selectedDate) ? selectedDate : dates.includes(today) ? today : week;
  const dayPlans = dates.map((day) => mealsOn(state, day, person, place));
  const matches = dayPlans[dates.indexOf(date)];
  const profiles = state.people.filter(({ id }) => !person || person === id);
  const library = mealRows(state, 'meal_template').sort((a, b) => a.value.title.localeCompare(b.value.title));
  const templates = library.filter(({ value }) => !value.weekEntries && !value.weekRecipe);
  const menus = library.filter(({ value }) => value.weekEntries);
  const dateRange = safe(dateLabel(week)) + ' – ' + safe(dateLabel(dates[6]));
  return `<div class="intro meal-intro"><div><h1 data-copy="Meals">Meals</h1></div><div class="meal-actions">
    ${profiles.length ? '<button class="button" data-act="meal-macros" data-copy="Daily macros">Daily macros</button>' : ''}
    <button class="button primary-button" data-act="meal-add" data-kind="meal_plan" data-date="${date}" data-copy="Plan a meal">Plan a meal</button></div></div>
    <div class="meal-view narrow">
    <section aria-labelledby="meal-week-heading">
      <div class="section-head meal-week-heading"><div><h2 id="meal-week-heading" data-copy="Weekly meal plan">Weekly meal plan</h2><p class="task-detail">${dateRange}</p></div>
        <nav class="meal-actions" aria-label="Meal plan week">
          <button class="button" data-act="meal-week" data-date="${dateOffset(week, -7)}" aria-label="${t('Previous week')}">&larr;</button>
          <button class="button" data-act="meal-week" data-date="${today}" data-copy="This week">This week</button>
          <button class="button" data-act="meal-week" data-date="${dateOffset(week, 7)}" aria-label="${t('Next week')}">&rarr;</button>
        </nav></div>
      ${state.people.length || state.places?.length ? `<div class="meal-filters" id="meal-filters"><div class="field-grid">
        ${state.people.length ? `<label class="field" data-copy="Show meals for">Show meals for<select id="meal-view-person">${option('', t('All profiles'), person)}
          ${state.people.map(({ id, name }) => option(id, name, person)).join('')}</select></label>` : ''}
        ${locationFilter(state, place)}</div></div>` : ''}
      <ul class="list-card meal-week-list">${dates.map((day, index) => `<li>
        <button class="meal-week-day" data-act="meal-day" data-date="${day}" aria-pressed="${day === date}" aria-controls="meal-selected-day">
          <strong>${safe(dateLabel(day))}${day === today ? `<span>${t('Today')}</span>` : ''}</strong>
          <span class="meal-week-preview">${weeklyMealOrder.map((type) => {
            const dishes = dayPlans[index].filter(({ value }) => value.mealType === type);
            return `<span class="meal-week-slot"><small>${t(mealTypes[type])}</small>
              ${dishes.length ? dishes.map(({ value }) => {
                const profileName = value.person === ANYONE ? 'Household' : state.people.find(({ id }) => id === value.person)?.name;
                const location = locationFor(state, value);
                return `<span class="meal-week-dish">${safe(value.title)} <span class="meal-week-scope">${safe(profileName)}${location ? ' · ' + safe(location.name) : ''}</span></span>`;
              }).join('') : '<span aria-hidden="true">&mdash;</span>'}</span>`;
          }).join('')}</span>
        </button></li>`).join('')}</ul>
      <div class="meal-actions"><button class="button" data-act="meal-week-ingredients" data-date="${week}">Weekly shopping list</button></div>
    </section>
    <section class="section" id="meal-selected-day"><div class="section-head meal-card-head">
      <h2 tabindex="-1">${safe(dateLabel(date))}</h2><button class="text-link" data-act="meal-add" data-kind="meal_plan"
        data-date="${date}" data-copy="Add to this day">Add to this day</button></div>
      ${matches.length ? `<ul class="list-card">${matches.map((row) => planItem(state, row, date, person)).join('')}</ul>` :
        `<div class="list-card"><p class="empty" data-copy="No meals planned for this day.">No meals planned for this day.</p></div>`}</section>
    <details class="disclosure meal-extra section" id="meal-weekly-menus">
      <summary>Weekly menus</summary>
      <div class="meal-actions"><button class="button" data-act="meal-save-week" data-date="${week}">Save this week as a menu</button></div>
      ${menus.length ? `<ul class="list-card">${menus.map(({ id, value }) => `<li class="meal-card meal-card-head"><div><strong>${safe(value.title)}</strong><p class="task-detail">${value.weekEntries.length} meals</p></div>
        <div class="meal-actions"><button class="button" data-act="meal-apply-week" data-id="${safe(id)}" data-date="${week}">Apply menu</button>
        <button class="button" data-act="meal-delete" data-id="${safe(id)}">Remove</button></div></li>`).join('')}</ul>` :
        '<p class="task-detail">Save a planned week and reuse it for another week.</p>'}
      </details>
    <details class="disclosure meal-extra section" id="meal-templates">
      <summary data-copy="Meal templates">Meal templates</summary>
      <div class="section-head meal-card-head"><button class="button" data-act="meal-add" data-kind="meal_template" data-copy="New template">New template</button></div>
      ${templates.length ? `<ul class="list-card">${templates.map((row) => `<li class="meal-card meal-card-head"><strong>${safe(row.value.title)}</strong>
        <div class="meal-actions"><button class="button" data-act="meal-add" data-kind="meal_plan" data-template="${safe(row.id)}"
          data-date="${date}" aria-label="${safe('Plan ' + row.value.title)}" data-copy="Plan meal">Plan meal</button>
        ${referenceBadge(row.id, row.value.refs)}<button class="button" data-act="meal-edit" data-kind="meal_template" data-id="${safe(row.id)}"
          aria-label="${safe('Edit template ' + row.value.title)}" data-copy="Edit">Edit</button></div></li>`).join('')}</ul>` :
        '<p class="task-detail">Save a meal once and use it again.</p>'}
    </details>
    ${profiles.length ? `<details class="disclosure meal-extra section" id="meal-macros"><summary data-copy="Daily macros">Daily macros</summary>
      <h2 class="sr" data-copy="Daily macros and targets">Daily macros and targets</h2>
      ${profiles.map((profile) => targetPanel(state, profile, date, place)).join('')}</details>` : ''}
    </div>`;
}

function macroFields(value) {
  return `<div class="field-grid">${mealMetrics.map(([key, label, max]) =>
    `<label class="field">${t(label)}<input type="number" min="0" max="${max}" step="1" name="${key}" value="${safe(value[key])}"></label>`
  ).join('')}</div>`;
}

function timingFields(value, suffix = '') {
  const time = `<label class="field" data-copy="Meal time">Meal time<input name="mealTime${suffix}" type="time" required value="${safe(value.mealTime ?? '19:00')}"></label>`;
  return time + `<details class="disclosure" ${value.prepTime ? 'open' : ''}><summary data-copy="Prep schedule">Prep schedule</summary>
    <div class="field-grid">
      <label class="field" data-copy="Prep time">Prep time<input name="prepTime${suffix}" type="time" value="${safe(value.prepTime)}"></label>
      <label class="field" data-copy="Prep day">Prep day<select name="prepDaysBefore${suffix}">
        ${Array.from({ length: 8 }, (_, days) => option(String(days), t(days === 0 ? 'Same day' : days === 1 ? 'Day before' : days + ' days before'),
          String(value.prepDaysBefore ?? 0))).join('')}</select></label></div></details>`;
}

function customSchedule(value) {
  return `<fieldset class="meal-fieldset" data-meal-custom hidden><legend data-copy="Weekly schedule">Weekly schedule</legend>
    ${[1, 2, 3, 4, 5, 6, 0].map((day) => {
      const slot = value.slots?.find((entry) => entry.day === day);
      return `<div class="meal-weekday"><label class="check-field"><input type="checkbox" name="meal-day" value="${day}"
        ${slot ? 'checked' : ''}>${t(weekdays[day])}</label>
        <div data-meal-slot hidden>${timingFields(slot ?? value, '-' + day)}</div></div>`;
    }).join('')}</fieldset>`;
}

export function updateSuggestedMealTimes(form) {
  const nextTime = defaultMealTimes[form.elements.mealType.value];
  for (const input of form.querySelectorAll('input[name^="mealTime"]')) {
    if (input.value === input.defaultValue) input.value = nextTime;
    input.defaultValue = nextTime;
  }
}

export function updateMealSchedule(form) {
  const custom = form.elements.repeat?.value === 'custom';
  const weekly = form.querySelector('[data-meal-custom]');
  if (!weekly) return;
  form.querySelector('[data-meal-start]').textContent = t(form.elements.repeat.value === 'once' ? 'Date' : 'Start date');
  const single = form.querySelector('[data-meal-single]');
  single.hidden = custom;
  single.querySelectorAll('input,select').forEach((field) => { field.disabled = custom; });
  weekly.hidden = !custom;
  weekly.querySelectorAll('.meal-weekday').forEach((row) => {
    const check = row.querySelector('input[type=checkbox]');
    const slot = row.querySelector('[data-meal-slot]');
    check.disabled = !custom;
    slot.hidden = !custom || !check.checked;
    slot.querySelectorAll('input,select').forEach((field) => { field.disabled = slot.hidden; });
  });
}

function recipeDetails(value) {
  const hasRecipe = value.servings > 1 || value.note || value.ingredients?.length || mealMetrics.some(([key]) => Number.isInteger(value[key]));
  return `<details class="disclosure" ${hasRecipe ? 'open' : ''}><summary data-copy="Servings, ingredients and nutrition">Servings, ingredients and nutrition</summary>
    <label class="field" data-copy="Servings">Servings<input name="servings" type="number" min="1" max="50" step="1" required value="${safe(value.servings ?? 1)}"></label>
    <label class="field" data-copy="Ingredients">Ingredients <small>One per line. Add quantities like “Rice | 1 cup”.</small>
      <textarea name="ingredients" rows="4" maxlength="1224">${safe((value.ingredients ?? []).map(({ title, quantity }) =>
        quantity ? title + ' | ' + quantity : title).join('\n'))}</textarea></label>
    <fieldset class="meal-fieldset"><legend data-copy="Per serving">Per serving</legend>${macroFields(value)}</fieldset>
    <label class="field" data-copy="Notes">Notes<textarea name="note" rows="2" maxlength="240">${safe(value.note)}</textarea></label></details>`;
}

export function mealSheet(state, today, kind, { id, date, template, place, person } = {}) {
  const original = id && state.rows[id];
  if (original?.kind && original.kind !== kind) return;
  const existing = original && !original.deleted ? original.value : null;
  if (kind === 'meal_target') {
    const profile = state.people.find((person) => mealTargetId(person.id) === id);
    if (!profile) return;
    openSheet('Daily targets for ' + profile.name, `<form id="meal-form" class="fields" data-kind="${kind}" data-id="${safe(id)}">
      <input type="hidden" name="person" value="${safe(profile.id)}">
      <p class="field-help">Enter the targets this profile uses. Leave any field blank to omit it.</p>${macroFields(existing ?? {})}
      ${error}<div class="sheet-buttons"><button class="button primary-button" type="submit" data-copy="Save targets">Save targets</button></div></form>`);
    return;
  }
  if (!['meal_plan', 'meal_template'].includes(kind)) return;
  const source = template && state.rows[template];
  const value = existing ?? (source?.kind === 'meal_template' && !source.deleted ? source.value : {});
  const title = kind === 'meal_template' ? (existing ? 'Edit meal template' : 'New meal template')
    : (existing ? 'Edit meal' : 'Plan a meal');
  openSheet(title, `<form id="meal-form" class="fields" data-kind="${kind}" data-id="${safe(existing ? id : '')}" ${!existing && !value.mealTime ? 'data-suggest-time' : ''}>
    <label class="field" data-copy="Meal name">Meal name<input name="title" required maxlength="100" value="${safe(value.title)}"></label>
    <div class="field-grid"><label class="field" data-copy="Meal">Meal<select name="mealType">${Object.entries(mealTypes).map(([id, name]) =>
      option(id, t(name), value.mealType ?? 'dinner')).join('')}</select></label>
      ${kind === 'meal_plan' ? `<label class="field"><span data-meal-start data-copy="Date">Date</span><input type="date"
        name="date" required value="${safe(value.date ?? (validDate(date) ? date : today))}"></label>` : ''}</div>
    ${kind === 'meal_plan' ? `<label class="field" data-copy="Repeat">Repeat<select name="repeat">${option('once', t('Once'), value.repeat ?? 'once')}
      ${option('weekly', t('Same day each week'), value.repeat)}${option('custom', t('Custom days and times'), value.repeat)}</select></label>
      ${customSchedule(value)}` : ''}
    <div class="meal-single" data-meal-single>${timingFields(value)}</div>
    ${kind === 'meal_plan' ? `<details class="disclosure" ${(value.person && value.person !== ANYONE) || value.place || place || person ? 'open' : ''}>
      <summary data-copy="Who and where">Who and where</summary>
      <label class="field" data-copy="For profile">For profile<select name="person">${[personAny, ...state.people].map(({ id, name }) =>
        option(id, id === ANYONE ? t('Everyone') : name, value.person ?? (person || ANYONE))).join('')}</select></label>
      ${state.places?.length ? `<label class="field" data-copy="Location">Location<select name="place">${placeOptions(state, existing ? value.place : place, 'Use profile location')}</select></label>` : ''}
      <label class="check-field"><input type="checkbox" name="replacesHousehold" ${value.replacesHousehold ? 'checked' : ''}> Replace household meal for this individual</label>
      </details>` : ''}
    ${recipeDetails(value)}
    ${referenceFields(existing ? value.refs : value.refs?.filter((ref) => ref.type === 'link'),
      Boolean(existing && state.id && !state.outbox?.[id]))}
    ${error}<div class="sheet-buttons">${existing ? `<button class="button danger" type="button" data-act="meal-delete" data-id="${safe(id)}" data-copy="Delete">Delete</button>` : ''}
      <button class="button primary-button" type="submit">${t(kind === 'meal_template' ? 'Save template' : 'Save meal')}</button></div>
  </form>`);
  updateMealSchedule(document.querySelector('#meal-form'));
}

export function mealFormEntry(state, form, formData = new FormData(form)) {
  const kind = form.dataset.kind;
  const id = form.dataset.id || crypto.randomUUID();
  const value = Object.fromEntries(formData);
  value.replacesHousehold = value.replacesHousehold === 'on';
  if (kind !== 'meal_target') value.refs = pendingFormRefs(form);
  delete value.refUrl;
  delete value.refLabel;
  if (value.repeat === 'custom') {
    value.slots = formData.getAll('meal-day').map((day) => ({ day, mealTime: value['mealTime-' + day],
      prepTime: value['prepTime-' + day], prepDaysBefore: value['prepTime-' + day] ? value['prepDaysBefore-' + day] : 0 }));
  }
  if (kind !== 'meal_target') {
    if (!value.prepTime) value.prepDaysBefore = 0;
    value.ingredients = value.ingredients.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
      const [title, quantity = '', extra] = line.split('|');
      if (extra !== undefined) throw new Error('Use one separator between each ingredient and its quantity.');
      return { title, quantity };
    });
  }
  return { id, kind, value: validateMeal(kind, id, value, state.people, state.places) };
}

export function mealIngredientsSheet(state, id, date) {
  const ingredients = mealIngredients(state, id, date);
  openSheet('Ingredients for ' + state.rows[id].value.title,
    `<p class="sheet-copy">Only missing ingredients are added. Check the amounts for your household before shopping.</p>
    <ul class="meal-ingredients">${ingredients.map(({ title, quantity, alreadyOpen }) => `<li><strong>${safe(title)}</strong>
      ${quantity ? `<span>${safe(quantity)}</span>` : ''}${alreadyOpen ? '<span>Already on Lists</span>' : ''}</li>`).join('')}</ul>
    <div class="sheet-buttons"><button class="button primary-button" data-act="meal-add-ingredients"
      data-id="${safe(id)}" data-date="${safe(date)}" data-copy="Add missing ingredients to Lists">Add missing ingredients to Lists</button></div>`);
}

export function mealWeekIngredientsSheet(ingredients, date) {
  openSheet('Weekly shopping list', `<p class="sheet-copy">Amounts using the same unit are combined. Other units and recipe notes stay on separate lines. Ingredients already in Lists are skipped; review their quantities before shopping.</p>
    ${ingredients.length ? `<ul class="meal-ingredients">${ingredients.map(({ title, quantity, alreadyOpen }) =>
      `<li><strong>${safe(title)}</strong>${quantity ? `<span>${safe(quantity)}</span>` : ''}${alreadyOpen ? '<span>Already in Lists</span>' : ''}</li>`).join('')}</ul>` :
      '<p>No ingredients planned this week.</p>'}
    <div class="sheet-buttons"><button class="button primary-button" data-act="meal-add-week-ingredients" data-date="${safe(date)}"
      ${ingredients.some(({ alreadyOpen }) => !alreadyOpen) ? '' : 'disabled'}>Add missing ingredients to Lists</button></div>`);
}

function menuScope(state, person, place) {
  return `<label class="field">For profile<select name="person">${option(ANYONE, 'Household meals', person || ANYONE)}
    ${state.people.map(({ id, name }) => option(id, name, person)).join('')}</select></label>
    ${state.places?.length ? `<label class="field">Location<select name="place">${placeOptions(state, place, 'All locations')}</select></label>` : ''}`;
}

export function saveWeekSheet(state, week, person, place) {
  openSheet('Save this week as a menu', `<form id="meal-save-week-form" class="fields" data-week="${safe(week)}">
    <p class="sheet-copy">Save a copy of the selected meal plan, including recipe, nutrition and prep details, for reuse in another week.</p>
    <label class="field">Menu name<input name="title" required maxlength="100" placeholder="Regular home week"></label>
    ${menuScope(state, person, place)}
    ${error}<div class="sheet-buttons"><button type="submit" class="button primary-button">Save weekly menu</button></div></form>`);
}

export function applyWeekSheet(state, menu, week, person, place) {
  const row = state.rows[menu];
  if (!row?.value.weekEntries || row.deleted) return;
  openSheet('Apply ' + row.value.title, `<form id="meal-apply-week-form" class="fields" data-menu="${safe(menu)}">
    <label class="field">Week beginning<input name="week" type="date" required value="${safe(week)}"></label>
    ${menuScope(state, person, place)}
    <label class="field">Existing meals<select name="overlap"><option value="fill">Fill empty meal slots</option><option value="add">Add beside existing meals</option></select></label>
    <details class="disclosure" open><summary>Menu preview</summary><ul class="meal-ingredients">${row.value.weekEntries.map(({ day, recipe }) =>
      `<li><span>${t(weekdays[(day + 1) % 7])}</span><strong>${safe(state.rows[recipe]?.value?.title ?? 'Recipe unavailable')}</strong></li>`).join('')}</ul></details>
    ${error}<div class="sheet-buttons"><button type="submit" class="button primary-button">Add week to plan</button></div></form>`);
}
