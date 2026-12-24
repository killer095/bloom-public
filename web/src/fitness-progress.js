import { mealDailyTotals, mealWeekStart } from './meal-model.js';
import { itemCompleted } from './model.js';
import { dateOffset, matchesDate } from './schedule.js';

const mean = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

export function fitnessProgress(state, measurements, person, today) {
  const start = mealWeekStart(today);
  const exercises = Object.values(state.rows).filter(({ kind, deleted, value }) =>
    kind === 'task' && !deleted && value.activity === 'exercise' && value.person === person);
  const week = (first, last) => {
    const readings = measurements.filter(({ date }) => date >= first && date <= last);
    const weights = readings.map(({ value }) => value.weight).filter(Number.isFinite);
    const waist = readings.filter(({ value }) => Number.isFinite(value.waist))
      .sort((a, b) => b.date.localeCompare(a.date))[0]?.value.waist ?? null;
    const nutrition = [];
    let planned = 0;
    let completed = 0;
    for (let day = first; day <= last; day = dateOffset(day, 1)) {
      nutrition.push(mealDailyTotals(state, person, day));
      for (const row of exercises) {
        if (!matchesDate(row.value, day)) continue;
        planned++;
        if (itemCompleted(state, row, day)) completed++;
      }
    }
    return { start: first, end: last, weight: mean(weights), weighIns: weights.length, waist, planned, completed,
      calories: mean(nutrition.map((day) => day.calories).filter(Number.isFinite)),
      protein: mean(nutrition.map((day) => day.protein).filter(Number.isFinite)) };
  };
  return { current: week(start, today), prior: week(dateOffset(start, -7), dateOffset(start, -1)) };
}
