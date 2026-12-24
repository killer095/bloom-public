import { t } from './i18n.js';
import { openSheet } from './dialogs.js';
import { safe } from './view.js';
import { fitnessProgress } from './fitness-progress.js';

const details = [
  ['birthDate', 'Date of birth', 10],
  ['gender', 'Gender', 32],
  ['relationship', 'Family relationship', 60],
  ['phone', 'Phone number', 48],
  ['email', 'Email', 254],
  ['bloodGroup', 'Blood group', 16],
  ['allergies', 'Allergies', 1000],
  ['conditions', 'Health conditions', 1000],
  ['currentMedications', 'Ongoing medications', 1000],
  ['pastMedications', 'Past medications', 1000],
  ['medications', 'Other medication notes', 1000],
  ['fitnessGoal', 'Fitness goal and routine', 3000],
  ['emergencyName', 'Emergency contact name', 100],
  ['emergencyPhone', 'Emergency contact phone', 48],
  ['emergencyRelationship', 'Emergency contact relationship', 80],
];

const metrics = [
  ['height', 'Height (cm)', 1, 300],
  ['weight', 'Weight (kg)', 0.01, 1000],
  ['waist', 'Waist (cm)', 1, 500],
  ['bodyFat', 'Body fat (%)', 0, 100],
];

const errors = '<p class="sheet-error" role="alert"></p>';
const genders = { female: 'Female', male: 'Male', nonbinary: 'Non-binary', other: 'Another identity', undisclosed: 'Prefer not to say' };

export function healthDetailsFromForm(values, today) {
  return Object.fromEntries(details.map(([key, label, max]) => {
    const value = String(values[key] ?? '').trim();
    if (Array.from(value).length > max) throw new Error(label + ' must be at most ' + max + ' characters.');
    if (key === 'birthDate' && value && (!/^\d{4}-\d\d-\d\d$/.test(value) || value < '1900-01-01' || value > today ||
      !Number.isFinite(Date.parse(value)) || !new Date(value).toISOString().startsWith(value))) throw new Error('Enter a valid date of birth.');
    if (key === 'gender' && value && !Object.hasOwn(genders, value)) throw new Error('Choose a gender from the list.');
    return [key, value];
  }).filter(([, value]) => value.length));
}

export function healthMeasurementsFromForm(values) {
  const results = [];
  for (const [key, label, min, max] of metrics) {
    const raw = String(values[key] ?? '').trim();
    if (!raw) continue;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < min || value > max || Number(value.toFixed(2)) !== value) {
      throw new Error(label + ' must be between ' + min + ' and ' + max + ' with up to two decimals.');
    }
    results.push([key, value]);
  }
  if (!results.length) throw new Error('Enter at least one body measurement.');
  return Object.fromEntries(results);
}

function detailsFields(value, today) {
  const fields = details.map(([key, label, max]) => {
    const current = safe(value[key]);
    if (key === 'birthDate') return `<label class="field">${t(label)}<input name="${key}" type="date" min="1900-01-01" max="${safe(today)}" value="${current}"></label>`;
    if (key === 'gender') return `<label class="field">${t(label)}<select name="${key}"><option value="" data-copy="Unspecified">Unspecified</option>
      ${Object.entries(genders).map(([id, text]) => `<option value="${id}" ${value[key] === id ? 'selected' : ''}>${t(text)}</option>`).join('')}</select></label>`;
    if (max >= 1000) return `<label class="field">${t(label)}<textarea name="${key}" maxlength="${max}" rows="${key === 'fitnessGoal' ? 6 : 2}">${current}</textarea></label>`;
    return `<label class="field">${t(label)}<input name="${key}" maxlength="${max}" type="${key === 'email' ? 'email' : ['phone','emergencyPhone'].includes(key) ? 'tel' : 'text'}"
      value="${current}"></label>`;
  });
  return fields.join('');
}

function measurementFields(row) {
  return metrics.map(([key, label, min, max]) => `<label class="field">${t(label)}<input type="number" inputmode="decimal" step=".01"
    min="${min}" max="${max}" name="${key}" value="${safe(row?.value[key])}"></label>`).join('');
}

function measurementHistory(rows, profile) {
  return rows.length ? `<ul class="rows">${rows.map((row) => `<li class="money-row">
    <div class="money-row-copy"><strong>${safe(row.date)}</strong>
    <p>${metrics.filter(([key]) => Object.hasOwn(row.value, key)).map(([key, label]) =>
      safe(label + ' ' + row.value[key])).join(' · ')}</p></div>
    <button class="button" data-act="health-edit-measurement" data-profile="${safe(profile)}" data-date="${safe(row.date)}"
      aria-label="Edit measurements on ${safe(row.date)}" data-copy="Edit">Edit</button></li>`).join('')}</ul>`
    : '<p class="empty">No body measurements yet.</p>';
}

export function healthProfilesSheet(data) {
  const items = data.people.map(({ id, name }) => `<li><button class="button" data-act="health-open"
    data-profile="${safe(id)}">${safe(name)}</button></li>`).join('');
  openSheet('Health profiles', `<section class="sheet-section">
    <p class="sheet-copy">Health records are visible to the family owner and caregivers assigned to each profile.</p>
    ${items ? `<ul class="feed-list">${items}</ul>` : `<p class="sheet-copy">${data.owner ?
      'Add a planner profile in People and invitations before recording health information.' :
      'The family owner can grant you access as a caregiver.'}</p>`}
    <div class="sheet-buttons"><button class="button" data-act="close" data-copy="Close">Close</button></div>
  </section>`);
}

function progressPanel(state, measurements, person, today) {
  const { current, prior } = fitnessProgress(state, measurements, person, today);
  const num = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  const amount = (number, units) => number === null ? '—' : num.format(number) + ' ' + units;
  const sessions = ({ planned, completed }) => planned ? completed + ' / ' + planned : '—';
  const rows = [
    ['Average weight', amount(current.weight, 'kg'), amount(prior.weight, 'kg')],
    ['Weigh-ins', current.weighIns, prior.weighIns],
    ['Latest waist', amount(current.waist, 'cm'), amount(prior.waist, 'cm')],
    ['Calories per logged day', amount(current.calories, 'kcal'), amount(prior.calories, 'kcal')],
    ['Protein per logged day', amount(current.protein, 'g'), amount(prior.protein, 'g')],
    ['Workouts completed / due', sessions(current), sessions(prior)],
  ];
  return `<details class="disclosure"><summary>${t('Weekly fitness progress')}</summary>
    <p class="field-help">${t('This week through today, compared with last week. Nutrition comes from meals marked eaten.')}</p>
    <div class="list-card money-report-table"><table><thead><tr><th scope="col">${t('Measure')}</th>
      <th scope="col">${t('This week')}</th><th scope="col">${t('Last week')}</th></tr></thead><tbody>
      ${rows.map(([label, now, previous]) => `<tr><th scope="row">${t(label)}</th><td>${safe(now)}</td><td>${safe(previous)}</td></tr>`).join('')}
    </tbody></table></div></details>`;
}

export function healthSheet(data, { today, editingDate, state } = {}) {
  const { profile, owner, caregivers } = data;
  const editing = data.measurements.find(({ date }) => date === editingDate);
  const startsWithDate = data.measurements.some(({ date }) => date === today) ? '' : today;
  const actions = `data-profile="${safe(profile.id)}" data-revision="${safe(editing?.revision ?? 0)}"`;
  openSheet(profile.name + ' · Health', `
    <button class="text-link" data-act="health-index">All health profiles</button>
    <section class="sheet-section">${progressPanel(state, data.measurements, profile.id, today)}</section>
    <section class="sheet-section">
      <h3 data-copy="Profile details and health notes">Profile details and health notes</h3>
      <p class="field-help">The family owner and assigned caregivers can view and edit this profile online.</p>
      <form id="health-details-form" class="fields" autocomplete="off" data-profile="${safe(profile.id)}"
        data-revision="${safe(data.details.revision)}">
        ${detailsFields(data.details.value, today)}
        ${errors}<div><button class="button primary-button" data-copy="Save health notes">Save health notes</button></div>
      </form>
    </section>
    <section class="sheet-section" id="health-measurements">
      <h3 data-copy="Body measurements">Body measurements</h3>
      <form id="health-measurement-form" class="fields" autocomplete="off" ${actions}>
        <label class="field">Measured on<input name="date" type="date" min="1900-01-01"
          max="${safe(today)}" value="${safe(editing?.date ?? startsWithDate)}" ${editing ? 'readonly' : ''} required></label>
        <div class="field-grid">${measurementFields(editing)}</div>
        ${errors}<div class="sheet-buttons">
          ${editing ? `<button class="button danger" type="button" data-act="health-delete-measurement" ${actions}
            data-date="${safe(editing.date)}">Remove measurement</button>
            <button class="button" type="button" data-act="health-open" data-profile="${safe(profile.id)}">Add another date</button>` : ''}
          <button class="button primary-button" data-copy="Save measurement">Save measurement</button>
        </div>
      </form>
      <div class="list-card">${measurementHistory(data.measurements, profile.id)}</div>
    </section>
    ${owner ? `<section class="sheet-section">
      <h3>Caregivers</h3><p class="field-help">Grant access to this profile to another confirmed member of your household.</p>
      <form id="health-caregiver-form" class="fields" data-profile="${safe(profile.id)}">
        <label class="field">Caregiver email<input name="email" type="email" maxlength="254" autocomplete="off" required></label>
        ${errors}<div><button class="button primary-button">Grant caregiver access</button></div>
      </form>
      ${caregivers.length ? `<ul class="feed-list">${caregivers.map(({ id, email }) => `<li><p>${safe(email)}</p>
        <button class="button" data-act="health-revoke-caregiver" data-profile="${safe(profile.id)}" data-user="${safe(id)}"
          aria-label="Revoke access for ${safe(email)}">Revoke access</button></li>`).join('')}</ul>` : ''}
    </section>` : ''}
  `);
}
