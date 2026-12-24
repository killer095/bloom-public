import { openSheet } from './dialogs.js';
import { routineTasks } from './routines.js';
import { safe } from './view.js';
import { dayDistance } from './schedule.js';

export function routinesSheet(state, date, exerciseOnly) {
  const templates = Object.values(state.rows).filter((row) => row.kind === 'routine_template' && !row.deleted &&
    (!exerciseOnly || row.value.tasks.every(({ task }) => task.activity === 'exercise')));
  openSheet(exerciseOnly ? 'Workout routines' : 'Task routines', `
    <button class="button primary-button" data-act="routine-new" data-date="${safe(date)}" data-exercise="${exerciseOnly ? 'yes' : ''}">Create routine</button>
    ${templates.length ? `<ul class="list-card">${templates.map(({ id, value }) => `<li class="meal-card">
      <h3>${safe(value.title)}</h3><p class="task-detail">${value.tasks.length} tasks</p>
      <div class="meal-actions"><button class="button" data-act="routine-apply" data-id="${safe(id)}" data-date="${safe(date)}">Apply routine</button>
      <button class="button" data-act="routine-delete" data-id="${safe(id)}">Remove</button></div></li>`).join('')}</ul>` :
      '<p class="sheet-copy">Reuse a collection of existing tasks or exercises.</p>'}`);
}

export function createRoutineSheet(state, date, exerciseOnly) {
  const tasks = routineTasks(state, exerciseOnly);
  openSheet('Create routine', `<form id="routine-save-form" class="fields">
    <label class="field">Routine name<input name="title" required maxlength="100" placeholder="Morning routine"></label>
    <p class="sheet-copy">Select up to eight shared tasks. Day 0 starts on the day you apply the routine.</p>
    ${tasks.length ? `<fieldset class="meal-fieldset"><legend>Choose tasks</legend>${tasks.map(({ id, value }) => {
      const offset = value.date ? Math.max(0, Math.min(30, dayDistance(date, value.date))) : 0;
      return `<div class="routine-task"><label class="check-field"><input type="checkbox" name="task" value="${safe(id)}"> ${safe(value.title)}</label>
        <label class="field">Day offset<input name="offset-${safe(id)}" type="number" min="0" max="30" step="1" value="${offset}"></label></div>`;
    }).join('')}</fieldset>` : '<p>Add shared tasks to your plan first.</p>'}
    <p class="sheet-error" role="alert"></p>
    <div class="sheet-buttons"><button class="button primary-button" type="submit"${tasks.length ? '' : ' disabled'}>Save routine</button></div></form>`);
}

export function applyRoutineSheet(state, id, date) {
  const row = state.rows[id];
  if (row?.kind !== 'routine_template' || row.deleted) return;
  openSheet('Apply ' + row.value.title, `<form id="routine-apply-form" class="fields" data-id="${safe(id)}">
    <label class="field">Start date<input type="date" name="date" required value="${safe(date)}"></label>
    <p class="sheet-copy">Tasks become one-time occurrences at their saved day offset. Existing assignees and locations are kept.</p>
    <ul class="meal-ingredients">${row.value.tasks.map(({ offset, task }) =>
      `<li><span>Day ${offset}</span><strong>${safe(task.title)}</strong>${task.time ? `<span>${safe(task.time)}</span>` : ''}</li>`).join('')}</ul>
    <p class="sheet-error" role="alert"></p>
    <div class="sheet-buttons"><button class="button primary-button" type="submit">Add routine to plan</button></div></form>`);
}
