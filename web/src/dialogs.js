import { guidePicker } from './guide-view.js';
import { referenceFields } from './references.js';
import { ANYONE, exercises, OPTIONAL, personAny, personOptional, recurrence, reminderNoteLimit, reminderTypes } from './model.js';
import { languageOptions, locale, localize, t } from './i18n.js';
import { groceryCategoryField, icon, moneyReferenceFields, placeOptions, safe } from './view.js';
import { alarmVersionNote, androidPairingLink, androidSettingsLink } from './alarm-setup.js';
import { onHomeScreen, phonePlatform } from './phone-platform.js';

export const dialog = document.querySelector('#sheet');
const kindNames = { reminder: 'Reminder', task: 'Task', exercise: 'Exercise', grocery: 'Grocery item' };
const repeatNames = { once: 'Does not repeat', daily: 'Daily', weekdays: 'Weekdays', weekly: 'Weekly', custom: 'Selected days', interval: 'Every N days' };
const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function option(value, label, selected) {
  return `<option value="${safe(value)}" ${value === selected ? 'selected' : ''}>${safe(label)}</option>`;
}

export function openSheet(title, body) {
  dialog.innerHTML = `<div class="sheet-content"><header class="sheet-header">
    <h2 id="sheet-title" tabindex="-1" autofocus>${safe(t(title))}</h2><button class="icon-button" data-act="close" aria-label="${safe(t('Close'))}">${icon('close')}</button>
  </header>${body}</div>`;
  localize(dialog);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  dialog.querySelector('#sheet-title').focus({ preventScroll: true });
}

export function showError(message) {
  const area = dialog.querySelector('.sheet-error');
  if (area) area.textContent = message;
}

const errors = '<p class="sheet-error" role="alert"></p>';
const submit = (text) => `<button class="button primary-button" type="submit">${t(text)}</button>`;

export function itemSheet(state, row, kind, today, initialPerson = ANYONE, initialPlace = '') {
  if (row?.value.activity === 'exercise') kind = 'exercise';
  const value = row?.value ?? { person: initialPerson, place: initialPlace, date: ['reminder', 'exercise'].includes(kind) ? today : '', repeat: 'once' };
  openSheet(row ? 'Edit ' + kindNames[kind].toLowerCase() : 'Add to Bloom', `
    <form id="item-form" data-id="${safe(row?.id)}" data-kind="${safe(kind)}" data-private="${Boolean(row?.private)}">
    <div class="fields">
      <label class="field" data-copy="Title">Title<input name="title" autocomplete="off" value="${safe(value.title)}" maxlength="100" required></label>
      ${row ? '' : `<label class="field" data-copy="Type">Type<select name="kind">${Object.entries(kindNames).map(([key, label]) => option(key, t(label), kind)).join('')}</select></label>`}
      <label class="field" data-reminder>${t('Reminder type')}<select name="reminderType">
        ${Object.entries(reminderTypes).map(([id, label]) => option(id, t(label), value.reminderType ?? 'general')).join('')}
      </select></label>
      <fieldset class="fields" data-appointment hidden disabled><legend>${t('Appointment details')}</legend>
        <label class="field">${t('Meeting with')}<input name="appointmentWith" maxlength="120" value="${safe(value.appointment?.with)}"></label>
        <label class="field">${t('Venue')}<input name="appointmentVenue" maxlength="120" value="${safe(value.appointment?.venue)}"></label>
        ${state.people.length ? `<fieldset class="day-picker"><legend>${t('Family attendees')}</legend>
          ${state.people.map(({ id, name }) => `<label class="check-field"><input type="checkbox" name="appointmentAttendees"
            value="${safe(id)}" ${value.appointment?.attendees?.includes(id) ? 'checked' : ''}>${safe(name)}</label>`).join('')}
        </fieldset>` : ''}
        <label class="field">${t('Other attendees')}<input name="appointmentGuests" maxlength="120" value="${safe(value.appointment?.guests)}"></label>
        <p class="field-help">${t('Use the For field to choose who gets the reminder.')}</p>
      </fieldset>
      <label class="field" data-schedule data-copy="For">For<select name="person">
        ${[option(ANYONE, t(personAny.name), value.person), option(OPTIONAL, t(personOptional.name), value.person),
          ...state.people.map(({ id, name }) => option(id, name, value.person))].join('')}
      </select></label>
      ${state.places?.length ? `<label class="field" data-schedule data-copy="Location">Location<select name="place">
        ${placeOptions(state, value.place, 'Use profile location')}</select></label>` : ''}
      <p class="field-help" data-reminder>Everyone requires each profile to mark it done. Anyone is welcome to do it and can leave it unchecked.</p>
      <div class="field-grid" data-schedule>
        <label class="field" data-copy="Date">Date<input type="date" name="date" value="${safe(value.date)}"></label>
        <label class="field" data-timed data-copy="Time">Time<input type="time" name="time" value="${safe(value.time || (kind === 'reminder' ? '19:00' : ''))}"></label>
      </div>
      <label class="field" data-intraday>Times during the day<select name="timeMode">
        ${option('single', 'Once', value.times ? '' : 'single')}
        ${option('multiple', 'Specific times', value.times && !value.slotInterval ? 'multiple' : '')}
        ${option('interval', 'Repeat within the day', value.slotInterval ? 'interval' : '')}
      </select></label>
      <label class="field" data-time-list>Additional times (HH:MM, separated by commas)
        <input name="timeList" placeholder="12:00, 16:00" value="${safe(value.times?.slice(1).join(', '))}" maxlength="350"></label>
      <div class="field-grid" data-time-window>
        <label class="field">Until time<input name="slotUntil" type="time" value="${safe(value.slotUntil ?? '20:00')}"></label>
        <label class="field">Every (minutes)<input name="slotInterval" type="number" min="5" max="1440" step="1" value="${safe(value.slotInterval ?? 120)}"></label>
      </div>
      <div class="field-grid" data-exercise>
        <label class="field" data-copy="Activity">Activity<select name="exercise">${Object.entries(exercises).map(([id, label]) => option(id, t(label), value.exercise)).join('')}</select></label>
        <label class="field" data-copy="Duration (minutes)">Duration (minutes)<input type="number" name="minutes" min="1" max="600" value="${safe(value.minutes ?? 30)}"></label></div>
      <label class="field" data-schedule data-copy="Repeat">Repeat<select name="repeat">${recurrence.map((key) => option(key, t(repeatNames[key]), value.repeat)).join('')}</select></label>
      <fieldset class="day-picker" data-custom-days><legend data-copy="Repeat on">Repeat on</legend>
        ${days.map((label, day) => `<label><input type="checkbox" name="days" value="${day}" ${value.days?.includes(day) ? 'checked' : ''}>${t(label)}</label>`).join('')}
      </fieldset>
      <label class="field" data-interval>Repeat interval (days)<input type="number" name="every" min="1" max="366" step="1" value="${safe(value.every ?? 2)}"></label>
      <label class="field" data-end>End date · optional<input type="date" name="end" value="${safe(value.end)}"></label>
      ${state.id ? `<div data-task-evidence>
        <label class="field">Completion proof<select name="evidence">
          ${option('', 'Normal check-off', value.evidence ?? '')}${option('photo','Require photo',value.evidence)}
          ${option('video','Require short video',value.evidence)}${option('gps','Require GPS location',value.evidence)}
        </select></label>
        <label class="check-field"><input type="checkbox" name="evidenceGps" ${value.evidenceGps ? 'checked' : ''}> Also require GPS with photo or video</label>
        ${row?.kind === 'task' && value.evidence ? `<button type="button" class="button" data-act="proof-list" data-id="${safe(row.id)}">View completion evidence</button>` : ''}
      </div>` : ''}
      ${!row ? '<label class="check-field" data-private-item data-copy="Private to me and family admins"><input type="checkbox" name="private"> Private to me and family admins</label>' :
        row.private ? '<p class="field-help" data-copy="Private to its creator and family admins">Private to its creator and family admins</p>' : ''}
      <p class="field-help" data-phone-option>Schedule time zone · ${safe(state.zone)}</p>
      <label class="check-field" data-phone-option><input type="checkbox" name="phoneAlert" ${value.phoneAlert === false ? '' : 'checked'}> ${t('Send a phone alert')}</label>
      <label class="field" data-lead-option>Also notify before the scheduled time (minutes)
        <input name="leadMinutes" type="number" min="0" max="1440" step="1" value="${safe(value.leadMinutes ?? 0)}"></label>
      <p class="field-help" data-private-phone>${t('Private alerts go only to devices connected to your account.')}</p>
      <label class="check-field" data-calendar-option><input type="checkbox" name="offline" ${value.offline ? 'checked' : ''}> ${t('Also send to connected calendars')}</label>
      <div class="field" data-alarm-speech><label for="alarm-speech-mode">Read aloud on Android</label><select id="alarm-speech-mode" name="alarmSpeech">
        ${option('', t('Use this phone’s setting'), value.alarmSpeech ?? '')}
        ${option('title', t('Reminder title only'), value.alarmSpeech)}
        ${option('custom', t('Custom message'), value.alarmSpeech)}
      </select></div>
      <label class="field" data-alarm-message>Spoken message<textarea name="alarmMessage" maxlength="180" rows="2">${safe(value.alarmMessage)}</textarea></label>
      <p class="field-help" data-alarm-speech>${t('This applies when the phone is set to read item details.')}</p>
      <div class="field-grid" data-grocery>
        <label class="field" data-copy="Quantity">Quantity<input name="quantity" maxlength="48" value="${safe(value.quantity)}"></label>
        ${groceryCategoryField(state, value.category)}
      </div>
      <label class="field" data-grocery data-copy="Purchase cost (₹) · optional">Purchase cost (₹) · optional<input name="purchase-cost" inputmode="decimal" value="${Number.isInteger(value.costPaise) ? (value.costPaise / 100).toFixed(2) : ''}"></label>
      <label class="check-field" data-grocery><input name="purchased" type="checkbox" ${value.checked ? 'checked' : ''}> Picked up</label>
      <div class="grocery-money-fields" data-grocery>${moneyReferenceFields(state, value)}</div>
      <div class="field"><label for="item-note" data-copy="Note">Note</label>
        <textarea id="item-note" name="note" rows="2" maxlength="240">${safe(value.note)}</textarea></div>
      ${state.id ? `<div data-medication-photo hidden>
        <label class="field">${t('Medication photo · optional')}<input type="file" name="medicationPhoto" accept="image/*" aria-describedby="medication-photo-help"></label>
        <p class="field-help" id="medication-photo-help">${t('Add a photo of the label or packaging. Bloom saves it to the family’s private Drive.')}</p>
      </div>` : ''}
      ${state.library ? guidePicker(state.library, row ?? { id:'', kind, value }) : ''}
      ${referenceFields(value.refs, Boolean(row && state.id && !state.outbox?.[row.id]))}
      ${errors}
    </div>
    <div class="sheet-buttons">${row ? '<button type="button" class="button danger" data-act="ask-delete" data-copy="Delete">Delete</button>' : ''}
    ${row?.kind === 'grocery' ? `<button type="button" class="button" data-act="money-shopping" data-id="${safe(row.id)}" data-copy="Record purchase in Money">Record purchase in Money</button>` : ''}
    <button class="button" type="button" data-act="close" data-copy="Cancel">Cancel</button>${submit(row ? 'Save changes' : 'Add item')}</div>
    </form>`);
  updateItemFields(today);
}

export function updateItemFields(today) {
  const form = dialog.querySelector('#item-form');
  const kind = form.elements.kind?.value ?? form.dataset.kind;
  const timed = kind !== 'grocery';
  form.querySelectorAll('[data-schedule]').forEach((element) => { element.hidden = kind === 'grocery'; });
  form.querySelectorAll('[data-reminder]').forEach((element) => { element.hidden = kind !== 'reminder'; });
  form.querySelector('[data-refs]').hidden = kind === 'grocery';
  form.elements.reminderType.disabled = kind !== 'reminder';
  const appointment = kind === 'reminder' && form.elements.reminderType.value === 'appointment';
  const appointmentFields = form.querySelector('[data-appointment]');
  appointmentFields.hidden = appointmentFields.disabled = !appointment;
  form.elements.note.rows = kind === 'reminder' ? 6 : 2;
  form.elements.note.maxLength = kind === 'reminder' ? reminderNoteLimit : 240;
  if (form.elements.medicationPhoto) {
    const medication = kind === 'reminder' && form.elements.reminderType.value === 'medication';
    form.querySelector('[data-medication-photo]').hidden = !medication;
    form.elements.medicationPhoto.disabled = !medication || !navigator.onLine;
  }
  const evidence = form.querySelector('[data-task-evidence]');
  if (evidence) {
    evidence.hidden = !['task','exercise'].includes(kind);
    form.elements.evidence.disabled = evidence.hidden;
    form.elements.evidenceGps.disabled = evidence.hidden || !['photo','video'].includes(form.elements.evidence.value);
  }
  form.querySelectorAll('[data-grocery]').forEach((element) => { element.hidden = kind !== 'grocery'; });
  form.querySelector('[data-timed]').hidden = !timed;
  form.querySelector('[data-exercise]').hidden = kind !== 'exercise';
  const optional = form.elements.person.querySelector(`option[value="${OPTIONAL}"]`);
  optional.hidden = kind !== 'reminder';
  optional.disabled = kind !== 'reminder';
  if (kind !== 'reminder' && form.elements.person.value === OPTIONAL) form.elements.person.value = ANYONE;
  form.elements.time.required = kind === 'reminder';
  form.elements.time.disabled = !timed;
  const reminder = kind === 'reminder';
  const multiple = reminder && form.elements.timeMode.value === 'multiple';
  const interval = reminder && form.elements.timeMode.value === 'interval';
  form.querySelector('[data-intraday]').hidden = !reminder;
  form.querySelector('[data-time-list]').hidden = !multiple;
  form.querySelector('[data-time-window]').hidden = !interval;
  form.elements.timeMode.disabled = !reminder;
  form.elements.timeList.disabled = !multiple;
  form.elements.slotUntil.disabled = form.elements.slotInterval.disabled = !interval;
  form.elements.slotUntil.required = form.elements.slotInterval.required = interval;
  form.querySelector('[data-lead-option]').hidden = !reminder;
  form.elements.leadMinutes.disabled = !reminder;
  form.elements.date.required = ['reminder', 'exercise'].includes(kind) || (kind === 'task' && !!form.elements.time.value);
  form.elements.minutes.required = kind === 'exercise';
  form.elements.minutes.disabled = kind !== 'exercise';
  const privateField = form.elements.private;
  if (privateField) {
    privateField.disabled = kind === 'grocery';
    privateField.closest('label').hidden = privateField.disabled;
  }
  const privateItem = kind !== 'grocery' && (privateField?.checked || form.dataset.private === 'true');
  form.querySelectorAll('[data-calendar-option]').forEach((element) => { element.hidden = kind !== 'reminder' || privateItem; });
  const phone = timed && (kind === 'reminder' || !!form.elements.time.value);
  form.querySelectorAll('[data-phone-option]').forEach((element) => { element.hidden = !phone; });
  form.elements.phoneAlert.disabled = !phone;
  form.querySelector('[data-private-phone]').hidden = !privateItem || !phone || !form.elements.phoneAlert.checked;
  const speech = kind === 'reminder' && !privateItem && phone && form.elements.phoneAlert.checked;
  form.querySelectorAll('[data-alarm-speech]').forEach((element) => { element.hidden = !speech; });
  form.elements.alarmSpeech.disabled = !speech;
  const custom = speech && form.elements.alarmSpeech.value === 'custom';
  form.querySelector('[data-alarm-message]').hidden = !custom;
  form.elements.alarmMessage.disabled = !custom;
  form.elements.alarmMessage.required = custom;
  const repeat = form.elements.repeat.value;
  form.querySelector('[data-custom-days]').hidden = kind === 'grocery' || repeat !== 'custom';
  form.querySelector('[data-interval]').hidden = kind === 'grocery' || repeat !== 'interval';
  form.querySelector('[data-end]').hidden = kind === 'grocery' || repeat === 'once';
  form.elements.every.disabled = kind === 'grocery' || repeat !== 'interval';
  form.elements.end.disabled = kind === 'grocery' || repeat === 'once';
  if (timed && !form.elements.date.value) form.elements.date.value = today;
  if (kind === 'reminder' && !form.elements.time.value) form.elements.time.value = '19:00';
}

export function settingsSheet(state, { shared, theme, language, pending, status, example, canReview, adminAccess = {} }) {
  const action = (id, label, glyph) => `<button class="settings-action" type="button" data-act="${id}">
    ${icon(glyph, 19)}<span data-copy="${safe(label)}">${safe(t(label))}</span><span class="settings-caret" aria-hidden="true">›</span></button>`;
  const group = (label, body) => `<section class="settings-group"><h3 data-copy="${label}">${safe(t(label))}</h3>${body}</section>`;
  const vault = import.meta.env.VITE_BLOOM_VAULT_URL;
  const vaultLink = vault ? `<a class="settings-action settings-link" href="${safe(vault)}" target="_blank" rel="noopener noreferrer">
    ${icon('lock', 19)}<span data-copy="Password vault">${safe(t('Password vault'))}</span><span class="settings-caret" aria-hidden="true">↗</span></a>` : '';
  openSheet('Family settings', `
    <div class="settings-workspace">
      <span class="tile">${icon('family', 23)}</span>
      <div><h3>${safe(state.name)}</h3><p>${safe(t(status))}${pending ? ` · ${pending} waiting` : ''}</p></div>
      ${shared ? '<button class="button" data-act="refresh" data-copy="Sync now">Sync now</button>' : ''}
    </div>
    <div class="settings-groups">
      ${shared || state.relationships?.length ? group('Family access',
        (shared && (!adminAccess.configured || adminAccess.unlocked) ? action('family-admin', 'People and invitations', 'family') : '') +
        (shared ? action('guide-library', 'Family Guides', 'plan') : '') +
        action('family-tree', 'Family tree', 'family') +
        (adminAccess.admin ? (adminAccess.configured ?
          (adminAccess.unlocked ? action('lock-admin', 'Lock admin tools', 'lock') + action('set-admin-code', 'Change admin code', 'lock')
            : action('unlock-admin', 'Unlock admin tools', 'lock')) : action('set-admin-code', 'Set admin code', 'lock')) : '')) : ''}
      ${group('This device', (shared && state.people.length ? action('device-profiles', 'Profiles shown on this device', 'phone') : '') +
        (shared ? action('calendar', 'Phone alerts and calendars', 'bell') : '') +
        vaultLink +
        `<form class="settings-preferences fields"><label class="field" data-copy="Theme">Theme<select id="theme-select">${['system', 'light', 'dark'].map((key) => option(key, key[0].toUpperCase() + key.slice(1), theme)).join('')}</select></label>
        <label class="field" data-copy="Language">Language<select id="language-select">${languageOptions(language)}</select></label></form>`)}
      ${shared ? group('Family records', action('health-index', 'Health profiles', 'family') + action('attachments', 'Attachments', 'lists')) : ''}
      ${shared && canReview ? group('Owner tools', action('finance-open', 'Admin dashboard', 'money') + action('family-drive', 'Google Drive', 'cloud') +
        action('monthly-reviews', 'Monthly reviews', 'plan') + action('weekly-reviews', 'Weekly reviews', 'plan')) : ''}
      ${group('Backup', action('backup', 'Download backup', 'lists') + (shared ? '' : action('restore', 'Restore on this device', 'clock')))}
    </div>
    <footer class="settings-footer"><a href="/privacy.html" data-copy="Privacy">Privacy</a>
      ${shared ? '<button class="text-link" data-act="ask-signout" data-copy="Sign out">Sign out</button>' :
        example ? '<button class="text-link" data-act="start-local">Start with an empty planner</button>' : ''}</footer>`);
}

export function deviceProfilesSheet(people, preferred) {
  openSheet('Profiles shown on this device', `<form id="device-profiles-form" class="fields">
    <p class="sheet-copy" data-copy="Choose which profiles you usually want to see in Today, Plan and the timeline.">Choose which profiles you usually want to see in Today, Plan and the timeline.</p>
    ${people.map(({ id, name }) => `<label class="check-field"><input name="profiles" type="checkbox" value="${safe(id)}"
      ${!preferred.length || preferred.includes(id) ? 'checked' : ''}>${safe(name)}</label>`).join('')}
    <p class="field-help" data-copy="You can switch to everyone at any time.">You can switch to everyone at any time.</p>${errors}
    <div class="sheet-buttons"><button type="button" class="button" data-act="settings" data-copy="Cancel">Cancel</button>${submit('Save')}</div></form>`);
}

export function signinView(invite = '', language, settingUpPhone = false) {
  return `<main id="content" class="signin-page" tabindex="-1">
    <div class="signin-card">
    <header class="signin-header"><img src="/icons/bloom-192.png" width="52" height="52" alt="">
      <h1 data-copy="Sign in to Bloom">Sign in to Bloom</h1>
      ${settingUpPhone ? '<p>Sign in to finish setting up alerts on this phone.</p>' :
        '<p data-copy="Your family planner. Sign in with your approved account.">Your family planner. Sign in with your approved account.</p>'}
    </header>
    <form id="signin-form" class="fields">
      <label class="field" data-copy="Email">Email<input name="email" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
      <label class="field" data-copy="Password">Password<input name="password" type="password" autocomplete="current-password" required></label>
      <details class="sheet-section" ${invite ? 'open' : ''}><summary data-copy="Have an invitation?">Have an invitation?</summary>
        <label class="field" data-copy="Invitation link or code">Invitation link or code<input name="invite" autocomplete="off" value="${safe(invite)}"></label>
      </details>
      <p class="field-help" data-signin-offline role="status" hidden>Connect to the internet to sign in on this device.</p>
      ${errors}<button class="button primary-button" type="submit" data-copy="Sign in">Sign in</button>
      <div class="signin-links"><button type="button" class="text-link" data-act="forgot-password" data-copy="Forgot password?">Forgot password?</button>
        <a href="/install">Install Bloom</a>
        <a href="/privacy.html" data-copy="Privacy">Privacy</a></div>
      <label class="field" data-copy="Language">Language<select id="signin-language">${languageOptions(language)}</select></label>
    </form></div></main>`;
}

export function calendarSheet(state, shared, newLink, testedAt) {
  const device = phonePlatform(navigator);
  const android = device === 'android';
  const apple = device === 'apple';
  const installed = onHomeScreen(navigator, matchMedia('(display-mode: standalone)').matches);
  const testAvailable = typeof Notification !== 'undefined' && typeof navigator.serviceWorker?.getRegistration === 'function' &&
    (!apple || installed);
  const nativeLink = newLink?.includes('/alarms/device/');
  const subscribe = newLink?.replace(/^https:/, 'webcal:');
  const ready = newLink ? `<section class="sheet-section" data-phone-link-ready>
    <h3>${nativeLink ? 'Pair this Android phone' : 'Subscribe to Bloom reminders'}</h3>
    ${nativeLink ? `<p class="sheet-copy">Tap Connect in Bloom Alarms, then approve Notifications and Exact alarms.</p>
      <div class="setup-actions">
        ${!apple ? `<a class="button primary-button calendar-app-link" href="${safe(androidPairingLink(newLink, location.origin))}" rel="noreferrer" data-copy="Open Bloom Alarms">Open Bloom Alarms</a>` : ''}
        <button class="button" data-act="copy-alarm-feed">Copy Android alarm link</button>
      </div>` : `
      <input value="${safe(newLink)}" aria-label="Private calendar link" readonly>
      <button class="button" data-act="copy-feed">Copy calendar link</button>
      <a class="button ${apple ? 'primary-button' : ''} calendar-app-link" href="${safe(subscribe)}" rel="noreferrer">Open in Apple Calendar</a>
      <p class="sheet-copy">The calendar subscription shows generic reminder times.</p>`}
    </section>` : '';
  const body = shared ? `<p class="sheet-copy">Choose whose reminders and timed tasks should alert on this device.</p>
      <form id="calendar-form" class="fields">
      <fieldset class="day-picker"><legend>Alert this device for</legend>
        <label><input type="checkbox" name="calendar-profiles" value="${ANYONE}" checked>Whole household</label>
        ${state.people.map(({ id, name }) => `<label><input type="checkbox" name="calendar-profiles" value="${safe(id)}">${safe(name)}</label>`).join('')}
      </fieldset>
      <label class="field">Device name (optional)<input name="name" maxlength="48" placeholder="Mum’s phone"></label>
      ${errors}
      ${!apple && !nativeLink ? `<section class="sheet-section">
        <h3 data-copy="Android offline alarms">Android offline alarms</h3>
        <p class="sheet-copy">Install Bloom Alarms once, then connect it from here.</p>
        <div class="setup-actions">
          <button class="button primary-button" type="submit" value="android" data-copy="Connect Bloom Alarms">Connect Bloom Alarms</button>
          <a class="button calendar-app-link" href="/install?device=android#android" data-copy="Get Bloom Alarms">Get Bloom Alarms</a>
        </div>
      </section>` : ''}
      ${testAvailable && 'PushManager' in window ? `<section class="sheet-section" data-browser-push>
        <h3>Scheduled phone notifications</h3>
        <p class="sheet-copy">Bloom sends alerts over the internet. Select the profiles above first. If you use another alert option on this phone, both may alert.</p>
        <p class="field-help" role="status">${navigator.onLine ? 'Checking notification setup…' : 'Connect to the internet to change notification setup.'}</p>
        <div class="setup-actions">
          <button type="button" class="button primary-button" data-act="enable-browser-push" hidden>Enable scheduled notifications</button>
          <button type="button" class="button" data-act="disable-browser-push" hidden>Turn off scheduled notifications</button>
        </div>
      </section>` : ''}
      <div class="setup-actions">
        <button class="button ${apple ? 'primary-button' : ''}" type="submit" value="calendar">Create calendar subscription</button>
      </div></form>
      <section class="sheet-section"><h3>Test on this phone</h3>
        <p class="sheet-copy">${android ? 'Use Sync this phone after saving a reminder or task due soon. In Bloom Alarms, check Next armed alarm before going offline.'
          : 'If you use a calendar, wait for the reminder to appear there, then turn on airplane mode and lock the phone until the alert time.'}</p>
        ${testedAt ? `<p class="sheet-copy">Last test marked passed on this browser · ${safe(new Date(testedAt).toLocaleString())}</p>` : ''}
        <button class="button" data-act="calendar-test-passed">Mark airplane-mode test passed</button>
      </section>
      <section class="sheet-section" data-feeds hidden></section>`
    : '<p class="sheet-copy">Connect your family workspace to create a private calendar link.</p>';
  openSheet('Phone alerts', `
    ${ready}
    <section class="sheet-section">
      ${!apple ? '<p class="sheet-copy"><b>Android</b> · Pair Bloom Alarms once for notification or full-screen delivery. The app keeps a private copy of the synced alarm times.</p>' +
        `<p class="sheet-copy" data-alarm-version-note>${safe(t(alarmVersionNote))}</p>` : ''}
      ${!android ? '<p class="sheet-copy"><b>Apple Calendar</b> · Subscribe if you want alerts in Calendar. Before going offline, check that the reminder appears in Calendar and its notifications are allowed.</p>' : ''}
      ${!installed ? '<a class="button calendar-app-link" href="/install">Install Bloom</a>' : ''}
    </section>
    <section class="sheet-section">${body}</section>
    ${testAvailable ? `<section class="sheet-section"><h3>Try a sample notification</h3>
      <p class="sheet-copy">This checks that the device can display a notification now.</p>
      <button class="button" data-act="test-web-notification">Send test notification</button>
    </section>` : ''}`);
  if (nativeLink) dialog.querySelector('[data-phone-link-ready] .calendar-app-link')?.focus({ preventScroll: true });
}

export function updateCalendarFeeds(feeds, people = []) {
  const listing = dialog.querySelector('[data-feeds]');
  if (!listing) return;
  listing.hidden = !feeds.length;
  listing.innerHTML = `<h3>${t('Connected devices and calendars')}</h3><ul class="feed-list">${feeds.map((feed) => {
    const names = (feed.profiles ?? [feed.person]).map((id) => id === ANYONE ? 'Whole household'
      : people.find((person) => person.id === id)?.name).filter(Boolean);
    const android = feed.delivery === 'android';
    return `<li><p>${safe(feed.name)}</p><small>${android ? 'Android alarms' : 'Calendar'}${names.length ? ' · ' + safe(names.join(', ')) : ''}</small>
      <div class="setup-actions">${android ? `<button class="button" data-act="alarm-device" data-id="${safe(feed.id)}">${t('Alarm settings')} <span class="sr">${safe(feed.name)}</span></button>
        ${phonePlatform(navigator) === 'android' ? `<a class="button" href="${safe(androidSettingsLink(feed.id, location.origin))}" rel="noreferrer">${t('Sync this phone')}</a>` : ''}` : ''}
      <button class="button danger" data-act="revoke-feed" data-id="${safe(feed.id)}">Revoke <span class="sr">${safe(feed.name)}</span></button></div></li>`;
  }).join('')}</ul>`;
}

export function alarmDeviceSheet(feed, saved = false) {
  const settings = feed.settings ?? { delivery: 'notification', speech: 'off', language: locale() === 'te-IN' ? 'te' : 'en',
    screen: 'locked', tone: false };
  const options = (values, selected) => Object.entries(values).map(([value, label]) => option(value, t(label), selected)).join('');
  openSheet('Alarm settings', `<button class="text-link" data-act="calendar">${t('Back to phone alerts')}</button>
    <p class="sheet-copy"><strong>${safe(feed.name)}</strong></p>
    ${!feed.settings ? `<p class="field-help">${t('Save to manage this phone’s alarms in Bloom.')}</p>` : ''}
    ${saved ? `<p class="sheet-copy" role="status">${t('Saved. These choices take effect after the phone syncs.')}</p>` : ''}
    <form id="alarm-device-form" class="fields" data-id="${safe(feed.id)}">
      <label class="field">${t('Show as')}<select name="delivery">${options({
        notification: 'Notification', 'full-screen': 'Full-screen alert',
      }, settings.delivery)}</select></label>
      <label class="field" data-alarm-screen>${t('Open full screen')}<select name="screen">${options({
        locked: 'When locked', unlocked: 'When unlocked', always: 'Locked and unlocked',
      }, settings.screen)}</select></label>
      <label class="field">${t('Read aloud')}<select name="speech">${options({
        off: 'Off', once: 'Read once', repeat: 'Repeat until dismissed',
      }, settings.speech)}</select></label>
      <label class="field" data-alarm-content>${t('What to read aloud')}<select name="speechContent">${options({
        announcement: 'Announcement only', item: 'Read item details',
      }, settings.speechContent ?? 'announcement')}</select></label>
      <p class="field-help" data-alarm-content>${t('Announcement only says to open Bloom. Item details can be heard even while the phone is locked.')}</p>
      <label class="field" data-alarm-language>${t('Voice language')}<select name="language">${options({
        en: 'English', te: 'తెలుగు',
      }, settings.language)}</select></label>
      <label class="check-field"><input name="tone" type="checkbox" ${settings.tone ? 'checked' : ''}> ${t('Also play an alarm tone')}</label>
      <label class="check-field"><input name="lockDetails" type="checkbox" ${settings.lockDetails ? 'checked' : ''}> ${t('Show alert details on the lock screen')}</label>
      <p class="field-help">${t('Turn this on to show reminder titles and notes before unlocking.')}</p>
      <p class="field-help">${t('Update Bloom Alarms on this phone. Then sync and grant any permissions Android asks for.')}</p>
      ${errors}
      <div class="setup-actions"><button class="button primary-button" type="submit">${t('Save alarm settings')}</button>
        ${phonePlatform(navigator) === 'android' ? `<a class="button" href="${safe(androidSettingsLink(feed.id, location.origin))}" rel="noreferrer">${t('Sync in Bloom Alarms')}</a>` : ''}
      </div>
    </form>`);
  updateAlarmDeviceFields(dialog.querySelector('#alarm-device-form'));
}

export function updateAlarmDeviceFields(form) {
  form.querySelector('[data-alarm-screen]').hidden = form.elements.delivery.value !== 'full-screen';
  const speechOff = form.elements.speech.value === 'off';
  form.querySelectorAll('[data-alarm-language], [data-alarm-content]').forEach((field) => { field.hidden = speechOff; });
}

export function backupSheet(restore) {
  openSheet(restore ? 'Restore on this device' : 'Download encrypted backup', `
    <form id="backup-form" class="fields" data-restore="${restore}">
      <p class="sheet-copy">${restore
        ? 'This replaces the planner on this device after you review the backup. Your shared family workspace stays separate.'
        : 'Save the password somewhere safe. You’ll need it to restore this file.'}</p>
      ${restore ? '<label class="field">Backup file<input type="file" name="file" accept=".bloom,application/json" required></label>' : ''}
      <label class="field">Backup password<input name="password" type="password" autocomplete="${restore ? 'current-password' : 'new-password'}" minlength="12" required></label>
      ${errors}<div class="sheet-buttons">${submit(restore ? 'Review backup' : 'Download backup')}</div>
    </form>`);
}

export function confirmSheet(title, copy, action, label, id = '') {
  openSheet(title, `<p class="sheet-copy">${safe(copy)}</p>
    <div class="sheet-buttons"><button class="button" data-act="close" data-copy="Cancel">Cancel</button>
    <button class="button danger" data-act="${safe(action)}" data-id="${safe(id)}">${safe(label)}</button></div>`);
}

export function conflictsSheet(state) {
  openSheet('Review changes', Object.entries(state.conflicts).map(([id, remote]) => {
    const row = state.rows[id];
    const recordName = row.kind === 'completion' ? state.rows[row.value.item]?.value.title ?? 'Task completion' : row.value.title;
    const remoteText = remote.deleted ? 'Removed' : remote.kind === 'completion' ? (remote.value.done ? 'Done' : 'Incomplete') : remote.value.title;
    return `<section class="sheet-section"><h3>${safe(recordName)}</h3><p class="sheet-copy">Shared version · ${safe(remoteText)}</p>
      <button class="button" data-act="keep-local" data-id="${safe(id)}">Keep this phone’s edit</button>
      <button class="button" data-act="use-remote" data-id="${safe(id)}">Use shared version</button></section>`;
  }).join('') || '<p class="sheet-copy">All changes have been reviewed.</p>');
}
