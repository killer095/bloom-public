import { feedSummary, feedingFields, refreshFeedFields } from './feeding-view.js';
import { feedingLabel } from './feeding.js';
import { t } from './i18n.js';
import { encryptPrivateFile, readPrivateFile } from './backup.js';
import { openSheet } from './dialogs.js';
import { careKinds, careNote, elapsed, journalDay, sessionName, validateJournal } from './journal-model.js';
import { downloadFile, privateFileSheet } from './private-files.js';
import { icon, safe } from './view.js';

const reflections = { accomplished: 'What I accomplished', unfinished: 'What I couldn’t finish', tomorrow: 'What I want to do tomorrow' };

const stamp = (time) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(time);
const dayLabel = (date) => new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'));
const button = (action, label, main = false) =>
  `<button class="button${main ? ' primary-button' : ''}" data-act="journal-session" data-operation="${action}">${t(label)}</button>`;

function entries(days) {
  const values = Object.values(days).sort((first, second) => second.date.localeCompare(first.date));
  if (!values.length) return '<p class="empty">No days logged yet.</p>';
  return `<ul class="rows">${values.map(({ date, water, sleep, steps, note, ...day }) => {
    const metrics = [sleep === null ? '' : sleep + ' h sleep', water === null ? '' : water + ' mL water',
      steps === null ? '' : steps.toLocaleString() + ' steps'].filter(Boolean).join(' · ');
    return `<li class="journal-day"><button class="task-text" data-act="journal-day" data-date="${date}">
      <span class="task-title">${safe(dayLabel(date))}</span>
      ${metrics ? `<span class="task-detail">${safe(metrics)}</span>` : ''}
      ${Object.entries(reflections).filter(([key]) => day[key]).map(([key, label]) =>
        `<span class="journal-note"><strong>${t(label)}</strong> · ${safe(day[key])}</span>`).join('')}
      ${note ? `<span class="journal-note">${safe(note)}</span>` : ''}
    </button><button class="icon-button" data-act="journal-day" data-date="${date}" aria-label="Edit ${safe(dayLabel(date))}">${icon('more', 18)}</button></li>`;
  }).join('')}</ul>`;
}

function sessionHistory(records, isKicks) {
  if (!records.length) return '';
  return `<ul class="journal-history">${records.map(({ start, end, count }, index) =>
    `<li><span><strong>${isKicks ? count + (count === 1 ? ' kick' : ' kicks') : sessionName(elapsed(start, end))}</strong>
      <small>${safe(stamp(start))}${isKicks ? ' · ' + sessionName(elapsed(start, end)) : ''}</small></span>
      <button class="text-link" data-act="journal-remove" data-group="${isKicks ? 'kickSessions' : 'contractions'}" data-index="${index}"
        data-start="${start}" aria-label="Delete session from ${safe(stamp(start))}" data-copy="Delete">Delete</button></li>`).join('')}</ul>`;
}

function careProfiles(people, notes) {
  const profiles = new Map(people.map(({ id, name }) => [id, name]));
  for (const { person, personName } of notes) {
    if (person && !profiles.has(person)) profiles.set(person, personName || t('Family profile'));
  }
  return profiles;
}

const careOption = (value, label, selected) => `<option value="${safe(value)}" ${value === selected ? 'selected' : ''}>${safe(label)}</option>`;

function careSection(notes, people, filter, today) {
  const profiles = careProfiles(people, notes);
  const filtered = notes.filter(({ person }) => filter === 'all' || person === filter).sort((a,b) => b.createdAt - a.createdAt);
  return `<section class="section" aria-labelledby="care-notes-heading">
    <div class="section-head journal-heading"><h2 id="care-notes-heading">${t('Care notes')}</h2>
      <button class="button primary-button" data-act="journal-care">${t('Add care note')}</button></div>
    <div class="list-card care-notes-card">
      <div class="care-notes-toolbar">
        <div class="field"><label for="journal-care-person">${t('Show care notes for')}</label><select id="journal-care-person">
          ${careOption('all', t('All people'), filter)}${careOption('', t('Personal'), filter)}
          ${[...profiles].map(([id,name]) => careOption(id,name,filter)).join('')}</select></div>
        <button class="button" data-act="journal-care" data-kind="feeding">${t('Log baby care')}</button>
      </div>
      ${feedSummary(notes.map((note) => ({ ...note, editable: true })), profiles.has(filter) ? filter : '', today, false)}
      ${filtered.length ? `<ul class="rows">${filtered.map((entry) => `<li class="journal-day">
        <button class="task-text" data-act="journal-care" data-id="${safe(entry.id)}">
          <span class="task-title">${safe(entry.feeding ? feedingLabel(entry.feeding) : entry.title || t(careKinds[entry.kind]))}</span>
          <span class="task-detail">${safe([profiles.get(entry.person) ?? t('Personal'), t(careKinds[entry.kind]),
            entry.date ? dayLabel(entry.date) : t('Reference note'), entry.time,
            entry.count == null ? '' : t('Count') + ' ' + entry.count].filter(Boolean).join(' · '))}</span>
          ${entry.note ? `<span class="journal-note">${safe(entry.note)}</span>` : ''}
        </button></li>`).join('')}</ul>` : `<p class="empty">${t('No care notes yet.')}</p>`}
    </div></section>`;
}

function sharedCareSection(shared, people, filter, today) {
  if (!shared) return '';
  const profiles = people.filter(({ id }) => shared.profiles.includes(id));
  const names = new Map(profiles.map(({ id, name }) => [id, name]));
  const rows = Object.values(shared.rows).filter(({ id, deleted, profile }) =>
    names.has(profile) && (!deleted || shared.conflicts[id]))
    .sort((a, b) => (b.value.createdAt ?? 0) - (a.value.createdAt ?? 0));
  const child = names.has(filter) ? filter : profiles[0]?.id;
  const notes = rows.filter((row) => !row.deleted).map((row) => ({
    ...row.value, id: row.id, editable: row.own && !shared.conflicts[row.id],
    pending: Boolean(shared.outbox[row.id]), logger: row.own ? 'You' : row.logger || 'Caregiver',
  }));
  if (!profiles.length && !shared.canManage && !shared.dropped && !shared.error) return '';
  return `<section class="section" aria-labelledby="shared-care-heading">
    <div class="section-head journal-heading"><h2 id="shared-care-heading">Shared care log</h2>
      ${profiles.length ? '<button class="button primary-button" data-act="shared-care-edit">Log care</button>' : ''}</div>
    <div class="list-card care-notes-card">
      <div class="care-notes-toolbar">
        <span>Only caregivers selected for each profile can read its log.</span>
        ${shared.canManage ? '<button class="button" data-act="shared-care-access">Manage caregivers</button>' : ''}
        ${profiles.length || shared.error ? '<button class="button" data-act="shared-care-sync">Sync now</button>' : ''}
      </div>
      ${child ? `<label class="field">Shared feeding profile<select id="shared-feeding-profile">
        ${profiles.map(({ id, name }) => careOption(id, name, child)).join('')}</select></label>
        ${feedSummary(notes, child, today, true)}` : ''}
      ${shared.error ? `<p role="status" class="empty">${safe(shared.error)}</p>` : ''}
      ${shared.dropped ? '<p role="status" class="empty">Bloom removed unsynced changes after sharing access changed.</p>' : ''}
      ${rows.length ? `<ul class="rows">${rows.map(({ id, profile, own, value, deleted }) => `<li class="journal-day">
        <div class="task-text">
          <span class="task-title">${safe(deleted ? 'Deleted care note' : value.feeding ? feedingLabel(value.feeding) : value.title || t(careKinds[value.kind]))}</span>
          <span class="task-detail">${safe([names.get(profile), !deleted && t(careKinds[value.kind]),
            !deleted && (value.date ? dayLabel(value.date) : t('Reference note')), value.time,
            value.count == null ? '' : t('Count') + ' ' + value.count].filter(Boolean).join(' · '))}</span>
          ${value.note ? `<span class="journal-note">${safe(value.note)}</span>` : ''}
          ${!deleted && value.feeding ? `<span class="task-detail">${safe(own ? 'You' : shared.rows[id].logger || 'Caregiver')}</span>` : ''}
          ${!deleted ? (shared.library?.guides ?? []).filter((g) => g.profile === profile && g.category === value.kind)
            .map((g) => `<button class="button" data-act="guide-open" data-id="${safe(g.id)}" data-instance="care:${safe(id)}">${safe(g.title)} · Checklist</button>`).join('') : ''}
          ${shared.outbox[id] ? '<span class="task-detail">Waiting to sync</span>' : ''}
          ${shared.conflicts[id] ? `<span class="journal-note">This note changed on another phone.</span>
            <div class="journal-actions"><button class="button" data-act="shared-care-resolve" data-id="${safe(id)}">Use synced version</button>
            <button class="button" data-act="shared-care-resolve" data-id="${safe(id)}" data-keep="yes">Keep my change</button></div>` : ''}
        </div>${own && !shared.conflicts[id] ? `<button class="text-link" data-act="shared-care-edit" data-id="${safe(id)}">Edit</button>` : ''}</li>`).join('')}</ul>`
        : '<p class="empty">No shared care notes yet.</p>'}
    </div></section>`;
}

export function journalView(state, people = [], careFilter = 'all', sharedCare = null, today = '') {
  const kicks = state.activeKicks;
  const active = state.activeContraction;
  return `<div class="intro"><div><h1 data-copy="Journal">Journal</h1><p class="intro-copy">Shared care logs, private notes and daily counters.</p></div>
    ${sharedCare ? '<button class="button" data-act="guide-library">Family Guides</button>' : ''}</div>
    <div class="journal-layout"><div>
      ${sharedCareSection(sharedCare, people, careFilter, today)}
      ${careSection(state.careNotes ?? [], people, careFilter, today)}
      <section class="section">
        <div class="section-head journal-heading"><h2 data-copy="Daily log">Daily log</h2><button class="button primary-button" data-act="journal-day">${icon('plus', 16)} Log a day</button></div>
        <div class="list-card">${entries(state.days)}</div>
      </section></div>
      <div class="journal-tools">
        <section class="summary-card"><div class="summary-heading"><span class="tile">${icon('today')}</span><h2 data-copy="Kick counter">Kick counter</h2></div>
          ${kicks ? `<div class="journal-count"><output aria-live="polite">${kicks.count}</output><span>${kicks.count === 1 ? 'kick' : 'kicks'} · started ${safe(stamp(kicks.start))}</span></div>
             <div class="journal-actions">${button('count-kick', 'Count a kick', true)}${button('undo-kick', 'Undo count')}${button('finish-kicks', 'Save session')}${button('cancel-kicks', 'Cancel')}</div>`
          : `<div class="journal-actions">${button('start-kicks', 'Start session')}</div>`}
          ${sessionHistory(state.kickSessions, true)}
        </section>
        <section class="summary-card"><div class="summary-heading"><span class="tile">${icon('clock')}</span><h2 data-copy="Contraction timer">Contraction timer</h2></div>
          ${active ? `<p role="status">Started ${safe(stamp(active.start))}</p><div class="journal-actions">${button('finish-contraction', 'End and save', true)}${button('cancel-contraction', 'Cancel')}</div>`
          : `<div class="journal-actions">${button('start-contraction', 'Start timing')}</div>`}
          ${sessionHistory(state.contractions, false)}
        </section>
        <section class="summary-card"><h2>Journal backup</h2><p>Download an encrypted copy or restore into this browser.</p>
          <div class="journal-actions"><button class="button" data-act="journal-export">Export journal</button>
          <button class="button" data-act="journal-import">Restore journal</button></div>
        </section>
      </div>
    </div>`;
}

export function editCareNote(state, people, id, selected, kind, sharing = null, feeding = null) {
  const entry = (state.careNotes ?? []).find((item) => item.id === id) ?? sharing?.draft ?? {};
  const profiles = careProfiles(people, state.careNotes ?? []);
  const person = entry.person ?? (profiles.has(selected) ? selected : '');
  const title = sharing ? (id ? 'Edit shared care note' : 'Log shared care') : (id ? 'Edit care note' : 'Add care note');
  const structured = Boolean(feeding || entry.feeding);
  const feed = entry.feeding ?? {};
  openSheet(structured ? (id ? 'Edit feeding record' : 'Baby feeding log') : title, `<form id="journal-care-form" data-feeding="${structured}" class="fields" method="post" data-id="${safe(id)}" data-shared="${Boolean(sharing)}">
    ${sharing ? '<p class="field-help">Caregivers selected for this profile will see this note after sync.</p>' : ''}
    ${sharing && id ? `<input name="person" type="hidden" value="${safe(person)}"><p class="field-help">${safe(profiles.get(person))}</p>` :
      `<div class="field"><label for="care-note-person">${t('Person')}</label><select id="care-note-person" name="person">
        ${sharing ? '' : careOption('', t('Personal'), person)}
        ${[...profiles].map(([profile,name]) => careOption(profile,name,person)).join('')}</select></div>`}
    ${structured ? `<input type="hidden" name="kind" value="feeding">
      <input type="hidden" name="title" value="${safe(entry.title)}">
      <label class="field">Feeding date<input type="date" name="date" required value="${safe(entry.date || feeding?.date)}"></label>
      <label class="field">Feeding time<input type="time" name="time" required value="${safe(entry.time || feeding?.time)}"></label>
      ${feedingFields(feed)}` : `<div class="field"><label for="care-note-category">${t('Care category')}</label><select id="care-note-category" name="kind">
      ${Object.entries(careKinds).map(([value,label]) => careOption(value,t(label),entry.kind ?? kind ?? 'note')).join('')}</select></div>
    <label class="field">${t('Title · optional')}<input name="title" maxlength="100" value="${safe(entry.title)}"></label>`}
    ${sharing?.guides?.length ? `<div data-care-shortcuts>${sharing.guides.map((guide) =>
      `<details data-pin="${safe(guide.profile)}" data-kind="${safe(guide.category)}" hidden><summary>${safe(guide.title)} · Guide</summary>
       <ol>${guide.steps.map((step) => `<li>${safe(step)}</li>`).join('')}</ol>
       <label class="check-field"><input type="checkbox" name="startGuide" value="${safe(guide.id)}" disabled>Open checklist after saving</label></details>`).join('')}</div>` : ''}
    <div class="field"><label for="care-note-text">${t('Note')}</label>
      <textarea id="care-note-text" rows="5" maxlength="2000" name="note">${safe(entry.note)}</textarea></div>
    ${structured ? '' : `<label class="field">${t('Count · optional')}<input type="number" min="0" max="999" step="1" name="count" value="${safe(entry.count)}"></label>
    <div class="field-grid">
      <label class="field">${t('Date · optional')}<input type="date" name="date" value="${safe(entry.date)}"></label>
      <label class="field">${t('Time · optional')}<input type="time" name="time" value="${safe(entry.time)}"></label>
    </div>
    <p class="field-help">${t('Leave the date and time blank for a reference note.')}</p>`}
    <p class="sheet-error" role="alert"></p>
    <div class="sheet-buttons">${id ? `<button type="button" class="button danger" data-act="${sharing ? 'shared-care-remove' : 'journal-remove-care'}" data-id="${safe(id)}">${t('Delete note')}</button>` : ''}
      ${!sharing && id && state.sharedProfiles?.includes(person) ? `<button type="button" class="button" data-act="shared-care-copy" data-id="${safe(id)}">Copy to shared log</button>` : ''}
      <button type="submit" class="button primary-button">${structured ? (id ? 'Save feeding record' : 'Add feeding record') : t('Save care note')}</button></div></form>`);
  const form = document.querySelector('#journal-care-form');
  if (structured) refreshFeedFields(form);
  updateCarePins(form);
}

export function updateCarePins(form) {
  for (const pin of form.querySelectorAll('[data-pin]')) {
    const radio = pin.querySelector('input');
    pin.hidden = radio.disabled = pin.dataset.pin !== form.elements.person.value || pin.dataset.kind !== form.elements.kind.value;
    if (pin.hidden) radio.checked = false;
  }
}

export function careSharingSheet(people, profile, caregivers) {
  const available = people.filter(({ id }) => id !== 'everyone');
  openSheet('Manage caregivers', `<div class="fields" data-care-sharing>
    <p class="sheet-copy">Choose who can see this profile’s shared care log. Each caregiver needs their own invited Bloom sign-in.</p>
    <div class="field"><label for="care-sharing-profile">Profile</label><select id="care-sharing-profile">
      ${available.map(({ id, name }) => careOption(id, name, profile)).join('')}</select></div>
    ${!profile ? '<p>Add a family profile before selecting caregivers.</p>' :
      caregivers.map(({ id, email, granted, editor }) => `<div class="sheet-buttons">
        <span>${safe(email)}</span><button class="button" data-act="shared-care-grant" data-profile="${safe(profile)}"
          data-user="${safe(id)}" data-grant="${!granted}" aria-label="${granted ? 'Remove access for ' : 'Grant access to '}${safe(email)}">${granted ? 'Remove access' : 'Grant access'}</button>
        ${granted ? `<button class="button" data-act="guide-editor-access" data-profile="${safe(profile)}" data-user="${safe(id)}"
          data-enable="${!editor}" aria-label="${editor ? 'Remove guide editing for ' : 'Allow guide editing for '}${safe(email)}">${editor ? 'Remove guide editing' : 'Allow guide editing'}</button>` : ''}
      </div>`).join('') || '<p>No confirmed family sign-ins yet.</p>'}
  </div>`);
}

export function saveCareNote(state, values, people, id) {
  const notes = state.careNotes ?? [];
  const original = notes.find((note) => note.id === id);
  if (id && !original) throw new Error('This care note is unavailable.');
  if (!original && notes.length >= 2000) throw new Error('Export your journal before adding more care notes.');
  const profiles = careProfiles(people, notes);
  if (values.person && !profiles.has(values.person)) throw new Error('Choose a family profile.');
  const note = careNote({ ...values, personName: profiles.get(values.person) ?? '', id: original?.id ?? crypto.randomUUID(),
    createdAt: original?.createdAt ?? Date.now() });
  return { ...state, careNotes: original ? notes.map((item) => item.id === id ? note : item) : [...notes, note] };
}

export function editJournalDay(state, date, today) {
  const initial = state.days[date || today] || {};
  const number = (name, label, max, step = '1') => `<label class="field">${t(label)}<input type="number" min="0" max="${max}" step="${step}" name="${name}" value="${safe(initial[name])}"></label>`;
  openSheet(initial.date ? 'Edit daily log' : 'Log a day', `<form id="journal-log-form" class="fields" data-initial="${safe(initial.date)}">
    <label class="field" data-copy="Date">Date<input type="date" required name="date" value="${safe(initial.date || today)}"></label>
    <div class="field-grid">${number('sleep', 'Sleep hours', 24, '.1')}${number('water', 'Water (mL)', 100000)}</div>
    ${number('steps', 'Steps', 1000000)}
    ${Object.entries(reflections).map(([key, label]) =>
      `<label class="field">${t(label)}<textarea name="${key}" maxlength="1500" rows="2">${safe(initial[key])}</textarea></label>`).join('')}
    <label class="field" data-copy="Note">Note<textarea name="note" maxlength="1500" rows="4">${safe(initial.note)}</textarea></label>
    <p class="sheet-error" role="alert"></p>
    <div class="sheet-buttons">${initial.date ? `<button class="button danger" type="button" data-act="journal-delete-day" data-date="${safe(initial.date)}">Delete day</button>` : ''}
      <button class="button primary-button" type="submit" data-copy="Save daily log">Save daily log</button></div></form>`);
}

export function saveJournalDay(state, values, original) {
  const day = journalDay(values);
  if (day.date !== original && Object.hasOwn(state.days, day.date)) throw new Error('That date already has a log. Open it to make changes.');
  if (original && original !== day.date) delete state.days[original];
  state.days[day.date] = day;
  return state;
}

export function showJournalFile(restore) {
  privateFileSheet(restore ? 'journal-import-form' : 'journal-export-form', restore ? 'Restore private journal' : 'Export private journal',
    restore ? 'A backup can replace the journal stored for this account on this browser after you review it.'
      : 'Save your file password separately. This file includes journal notes and sessions.', restore);
}

export async function exportJournal(state, password, date) {
  const file = await encryptPrivateFile('journal', state, password);
  downloadFile('Bloom-journal-' + date + '.bloom-journal', file);
}

export async function importJournal(file, password) {
  return validateJournal(await readPrivateFile('journal', await file.text(), password));
}

export function previewJournalRestore(state) {
  const days = Object.keys(state.days).length;
  openSheet('Replace the private journal?', `<p class="sheet-copy">This file contains ${days} daily logs, ${(state.careNotes ?? []).length} care notes, ${state.kickSessions.length} kick sessions and ${state.contractions.length} timed contractions.</p>
    <div class="sheet-buttons"><button class="button" data-act="close" data-copy="Cancel">Cancel</button><button class="button danger" data-act="journal-restore">Replace journal</button></div>`);
}
