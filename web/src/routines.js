import { validateItem } from './model.js';
import { dateOffset, validDate } from './schedule.js';

const fields = ['title', 'note', 'person', 'place', 'time', 'activity', 'exercise', 'minutes', 'phoneAlert', 'evidence', 'evidenceGps'];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function routineTasks(state, exerciseOnly = false) {
  return Object.values(state.rows).filter((row) => row.kind === 'task' && !row.deleted && !row.private &&
    (!exerciseOnly || row.value.activity === 'exercise'));
}

function snapshot(input, people, places) {
  const data = Object.fromEntries(fields.filter((key) => Object.hasOwn(input, key)).map((key) => [key, input[key]]));
  const valid = validateItem('task', { ...data, date: '2000-01-01', repeat: 'once' }, people, places);
  return Object.fromEntries(fields.filter((key) => Object.hasOwn(valid, key)).map((key) => [key, valid[key]]));
}

export function validateRoutine(id, value, people, places) {
  const title = typeof value?.title === 'string' ? value.title.trim() : '';
  if (!uuid.test(id) || !title || title.length > 100 || !Array.isArray(value.tasks) || !value.tasks.length || value.tasks.length > 8) {
    throw new Error('Enter a routine name and select up to eight tasks.');
  }
  const tasks = value.tasks.map(({ offset, task }) => {
    if (!Number.isInteger(offset) || offset < 0 || offset > 30 || !task) throw new Error('Choose a day offset from 0 to 30.');
    return { offset, task: snapshot(task, people, places) };
  });
  const clean = { title, tasks };
  if (new TextEncoder().encode(JSON.stringify(clean)).length > 2600) throw new Error('Shorten task notes or select fewer tasks.');
  return clean;
}

export function captureRoutine(state, title, selected) {
  const id = crypto.randomUUID();
  const eligible = new Map(routineTasks(state).map((row) => [row.id, row]));
  if (new Set(selected.map(({ id }) => id)).size !== selected.length) throw new Error('Select each task only once.');
  const tasks = selected.map(({ id, offset }) => {
    if (!eligible.has(id)) throw new Error('Choose existing shared tasks.');
    return { offset, task: snapshot(eligible.get(id).value, state.people, state.places) };
  });
  return { id, kind: 'routine_template', value: validateRoutine(id, { title, tasks }, state.people, state.places) };
}

async function routineTaskId(values) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(values)));
  return 'routine-' + Array.from(new Uint8Array(hash).slice(0, 20), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function buildRoutine(state, id, firstDate) {
  const row = state.rows[id];
  if (row?.kind !== 'routine_template' || row.deleted || !validDate(firstDate)) throw new Error('Choose a saved routine and start date.');
  const { tasks } = validateRoutine(id, row.value, state.people, state.places);
  return Promise.all(tasks.map(async ({ offset, task }, index) => {
    const date = dateOffset(firstDate, offset);
    const taskId = await routineTaskId([id, firstDate, index]);
    return { id: taskId, kind: 'task', value: validateItem('task', { ...task, date, repeat: 'once' }, state.people, state.places) };
  }));
}

export function availableRoutineTasks(state, rows) {
  return rows.filter(({ id }) => !Object.hasOwn(state.rows, id));
}
