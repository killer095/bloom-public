import { ANYONE, exercises, itemCompleted, OPTIONAL, personAny, personOptional, reminderProgressProfiles, reminderTypes } from './model.js';
import { atLocation, locationFor } from './locations.js';
import { locale, t } from './i18n.js';
import { groupMoneyTags, moneyLabelNames, moneyLabels, paymentGroup, paymentGroups } from './money.js';
import { mealLogFor, mealPrepOn, mealsOn, mealStatuses, mealTypes, mealWeekStart } from './meal-model.js';
import { occurrenceKey, dateInZone, dateOffset, dayDistance, instantFor, matchesDate, dailyTimes, completionSlot } from './schedule.js';
import { formatShoppingCost, isShoppingItem, isShoppingTemplate, shoppingDetail, shoppingGroups, shoppingSummary } from './shopping.js';

const paths = {
  rotate: '<path d="M20 6v5h-5M4 18v-5h5M5.2 8.5A7.5 7.5 0 0 1 18 6.3L20 9M4 15l2 2.7a7.5 7.5 0 0 0 12.8-2.2"/>',
  offline: '<path d="m3 3 18 18M8.4 8.4a4 4 0 0 0-.6 7.6H15m3.6-1.4a3 3 0 0 0-2.4-4.8h-1A4.8 4.8 0 0 0 9 6.8"/>',
  warning: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5m0 3.5h.01"/>',
  today: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/>',
  plan: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  lists: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h.01M11 8h5M8 12h.01M11 12h5M8 16h.01M11 16h5"/>',
  money: '<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 10h18m-6 5h3"/>',
  family: '<circle cx="10" cy="8" r="3"/><path d="M4 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2M17 5a3 3 0 0 1 0 6m2 3a4 4 0 0 1 2 4v2"/>',
  journal: '<path d="M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2zm0 13a2 2 0 0 1 2-2h12M9 8h6m-6 3h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  cloud: '<path d="M20 16a4 4 0 1 0-2-7.5 6 6 0 0 0-11.2.9A3.5 3.5 0 1 0 7 16"/><path d="m10 17 2 2 4-4"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M10 18h4"/>',
  bag: '<path d="M5 8h14l2 12H3L5 8Z"/><path d="M9 9V6a3 3 0 1 1 6 0v3"/>',
};

export const icon = (name, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? ''}</svg>`;
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
// A compact button for rows with reference links, photos or videos; opens the reference sheet.
export function referenceBadge(id, refs) {
  if (!refs?.length) return '';
  return `<button type="button" class="reference-badge" data-act="ref-sheet" data-id="${safe(id)}"
    aria-label="${safe(t('References') + ': ' + refs.length)}">📎 ${refs.length}</button>`;
}

export const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => entities[char]);

export function paymentOptions(state, mode, selected) {
  const group = paymentGroup(mode);
  const methods = moneyLabels(state, 'payment_method', [selected]).filter(({ id, value }) =>
    !group || paymentGroup(value.mode) === group || (!value.mode && id === selected));
  return '<option value="" data-copy="None">None</option>' + methods.map(({ id, value }) =>
    `<option value="${safe(id)}" ${id === selected ? 'selected' : ''}>${safe(value.title)}</option>`).join('');
}

export function moneyPaymentField(state, value = {}) {
  return `<label class="field money-payment-field" data-payment-method ${value.mode === 'cash' ? 'hidden' : ''}><span>${t(paymentGroups[paymentGroup(value.mode)] ?? 'Payment method')}</span>
    <select name="paymentMethod" ${value.mode === 'cash' ? 'disabled' : ''}>${paymentOptions(state, value.mode, value.paymentMethod)}</select></label>`;
}

export function moneyTagFields(state, value = {}) {
  const selectedTags = value.tags ?? [];
  const tags = moneyLabels(state, 'money_tag', selectedTags);
  return tags.length ? `<details class="disclosure money-tag-picker">
    <summary>${t('Tags')} <span data-money-tag-count>${selectedTags.length ? selectedTags.length + ' ' + t('selected') : ''}</span></summary>
    <p class="field-help">${t('Choose up to eight tags.')}</p>
    <fieldset class="money-tags"><legend class="sr">${t('Tags')}</legend>
    ${groupMoneyTags(tags).map(({ title, rows }) => `<div class="money-tag-group">
      ${title ? `<span class="field-help">${safe(title)}</span>` : ''}
      <div>${rows.map(({ id, value: tag }) => `<label><input type="checkbox" name="tags" value="${safe(id)}"
        ${selectedTags.includes(id) ? 'checked' : ''}><span>${safe(tag.title)}</span></label>`).join('')}</div></div>`).join('')}
    </fieldset></details>` : '<p class="field-help" data-copy="Create reusable tags under Manage lists in Money.">Create reusable tags under Manage lists in Money.</p>';
}

export function moneyReferenceFields(state, value = {}) {
  return moneyPaymentField(state, value) + moneyTagFields(state, value);
}

export function groceryCategoryField(state, category = '', name = 'category') {
  const choices = new Set(moneyLabels(state, 'money_category').map(({ value }) => value.title).filter((title) => title.length <= 48));
  if (category) choices.add(category);
  return `<label class="field" data-copy="Category">Category<select name="${name}"><option value="" data-copy="Uncategorized">Uncategorized</option>
    ${[...choices].sort().map((title) => `<option value="${safe(title)}" ${title === category ? 'selected' : ''}>${safe(title)}</option>`).join('')}</select></label>`;
}

export function placeOptions(state, selected, placeholder) {
  return `<option value="">${t(placeholder)}</option>` + (state.places ?? []).map(({ id, name }) =>
    `<option value="${safe(id)}" ${id === selected ? 'selected' : ''}>${safe(name)}</option>`).join('');
}

export function locationFilter(state, place) {
  return state.places?.length ? `<label class="field place-filter" data-copy="Location">Location<select id="place-select">
    ${placeOptions(state, place, 'All locations')}</select></label>` : '';
}
const pages = [['today', 'Today'], ['plan', 'Plan'], ['lists', 'Lists'], ['money', 'Money'], ['journal', 'Journal']];

const dateLabel = (date, options) => new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', ...options })
  .format(new Date(date + 'T12:00Z'));

function timeLabel(instant, zone) {
  return new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit', timeZone: zone }).format(instant);
}

function allItems(state, kind) {
  return Object.values(state.rows).filter((row) => !row.deleted
    && (kind ? row.kind === kind : row.kind === 'reminder' || row.kind === 'task'));
}

function personName(state, id) {
  if (id === OPTIONAL) return t(personOptional.name);
  return state.people.find((person) => person.id === id)?.name ?? t(personAny.name);
}

function taskRow(row, state, date, label, person, time = row.value.time, slot) {
  const { value } = row;
  const checked = row.kind === 'grocery' ? value.checked : itemCompleted(state, row, date, person, slot);
  const detail = row.kind === 'grocery' ? [shoppingDetail(value), ...moneyLabelNames(state, value)].filter(Boolean).join(' · ') : [
    label, row.kind === 'reminder' && reminderTypes[value.reminderType] && t(reminderTypes[value.reminderType]),
    value.appointment?.with ? t('Meeting with') + ' ' + value.appointment.with : '',
    person ? personName(state, person) + ' · Required' : personName(state, value.person),
    time && date ? timeLabel(instantFor(date, time, state.zone), state.zone) : '',
    value.activity ? exercises[value.exercise] + ' · ' + value.minutes + ' min' : '',
    value.evidence ? (value.evidence === 'gps' ? 'GPS required' : value.evidence === 'photo' ? 'Photo required' : 'Video required') : '',
    value.evidenceGps && value.evidence !== 'gps' ? 'GPS required' : '',
    locationFor(state, value, person)?.name,
  ].filter(Boolean).join(' · ');
  const accessibleTitle = value.title + (person ? ' for ' + personName(state, person) : '') + (slot ? ' at ' + slot : '');
  return `<li class="task-row ${checked ? 'complete' : ''}">
    <button class="check-button" data-act="toggle" data-id="${safe(row.id)}" data-date="${safe(date)}" data-person="${safe(person)}" data-slot="${safe(slot)}"
      aria-pressed="${checked}" aria-label="${safe(checked ? 'Mark incomplete: ' + accessibleTitle : 'Mark done: ' + accessibleTitle)}">
      <span class="checkbox">${checked ? icon('check', 15) : ''}</span>
    </button>
    <button class="task-text" data-act="edit" data-id="${safe(row.id)}">
      <span class="task-title">${safe(value.title)}</span>${detail ? `<span class="task-detail">${safe(detail)}</span>` : ''}
      ${row.kind === 'reminder' && value.note ? `<span class="reminder-note-preview">${safe(value.note)}</span>` : ''}
    </button>
    ${(state.guideLinks ?? []).filter((link) => link.item === row.id).map((link) =>
      `<button class="text-link row-guide" data-act="guide-open" data-id="${safe(link.id)}"
        data-instance="${safe(occurrenceKey(row.id,date,person,slot))}">${link.profile ? 'Care guide' : link.required ? 'Guide · required' : 'Guide'}</button>`).join('')}
    ${referenceBadge(row.id, value.refs)}
    <button class="icon-button more" data-act="edit" data-id="${safe(row.id)}" aria-label="Edit ${safe(value.title)}">${icon('more', 19)}</button>
  </li>`;
}

function listBlock(title, rows, state, empty) {
  return `<section class="section">
    <div class="section-head"><h2>${t(title)}</h2>${rows.length ? `<span class="number">${rows.length}</span>` : ''}</div>
    <div class="list-card">${rows.length
      ? `<ul class="rows">${rows.map(({ row, date, label, person, time, slot }) => taskRow(row, state, date, label, person, time, slot)).join('')}</ul>`
      : `<p class="empty">${empty}</p>`}</div>
  </section>`;
}

function showsProfile(selection, id) {
  return selection === 'all' || (Array.isArray(selection) ? selection.includes(id) : selection === id);
}

function profileFilter(state, selection, preferredCount, className, label) {
  return `<label class="${className}"><span>${t(label)}</span><select id="person-select">
    <option value="all">${t('Household')}</option>
    ${preferredCount ? `<option value="preferred" ${Array.isArray(selection) ? 'selected' : ''}>${t('My selected profiles')}</option>` : ''}
    ${state.people.map(({ id, name }) => `<option value="${safe(id)}" ${id === selection ? 'selected' : ''}>${safe(name)}</option>`).join('')}
    </select></label>`;
}

function withRequiredProfiles(items, state, selection = 'all') {
  return items.flatMap((item) => {
    const profiles = reminderProgressProfiles(state, item.row);
    return profiles.length
      ? profiles.filter(({ id }) => showsProfile(selection, id)).map(({ id }) => ({ ...item, person: id }))
      : [item];
  });
}

function expandScheduleSlots(items) {
  return items.flatMap((item) => dailyTimes(item.row.value).map((time) => ({
    ...item, time, slot: completionSlot(item.row.value, time),
  }))).sort((a, b) => (a.time ?? '99:99').localeCompare(b.time ?? '99:99'));
}

function incompleteForProfiles(state, row, date, selection, slot) {
  const profiles = reminderProgressProfiles(state, row);
  return profiles.length ? profiles.some(({ id }) => showsProfile(selection, id) && !itemCompleted(state, row, date, id, slot))
    : !itemCompleted(state, row, date, undefined, slot);
}

function scheduleCandidates(rows, today, state, selection) {
  return rows.flatMap((row) => {
    const first = row.value.date > today ? row.value.date : today;
    const next = row.value.repeat === 'interval'
      ? dateOffset(first, (row.value.every - dayDistance(row.value.date, first) % row.value.every) % row.value.every)
      : first;
    const dates = row.value.repeat === 'once' ? [first]
      : row.value.repeat === 'interval' ? [next, dateOffset(next, row.value.every)]
      : Array.from({ length: 8 }, (_, index) => dateOffset(first, index));
    return expandScheduleSlots(dates.filter((date) => matchesDate(row.value, date)).map((date) => ({ row, date })))
      .filter(({ date, slot }) => incompleteForProfiles(state, row, date, selection, slot))
      .map(({ date, time }) => ({ row, date, instant: instantFor(date, time, state.zone) }));
  })
    .sort((a, b) => a.instant - b.instant);
}

function todayView(state, today, selection, view) {
  const now = new Date();
  const relevant = allItems(state).filter(({ value }) => showsProfile(selection, value.person) || [ANYONE, OPTIONAL].includes(value.person));
  const reminders = relevant.filter(({ kind, value }) => kind === 'reminder' && value.person !== OPTIONAL
    && atLocation(state, value, view.place, typeof selection === 'string' && selection !== 'all' ? selection : undefined));
  const upcoming = scheduleCandidates(reminders, today, state, selection);
  const next = upcoming.find(({ instant }) => instant > now);
  const items = expandScheduleSlots(withRequiredProfiles(relevant.filter((row) => {
    const { value } = row;
    return !value.date || matchesDate(value, today)
      || (value.person !== OPTIONAL && value.repeat === 'once' && value.date < today
        && incompleteForProfiles(state, row, value.date, selection));
  })
    .map((row) => ({ row, date: row.value.date ? row.value.repeat === 'once' ? row.value.date : today : null })), state, selection))
    .filter(({ row, person }) => atLocation(state, row.value, view.place, person));
  const complete = items.filter(({ row, date, person, slot }) => itemCompleted(state, row, date, person, slot));
  const active = items.filter(({ row, date, person, slot }) => !itemCompleted(state, row, date, person, slot));
  const optional = active.filter(({ row }) => row.value.person === OPTIONAL);
  const late = ({ row, date, time }) => date && (date < today
    || (row.kind === 'reminder' && instantFor(date, time, state.zone) <= now));
  const required = active.filter(({ row }) => row.value.person !== OPTIONAL);
  const overdue = required.filter(late);
  const due = required.filter((item) => !late(item));
  const planItems = allItems(state, 'grocery').filter((row) => isShoppingItem(row) && !row.value.checked);
  const later = upcoming.filter(({ date }) => date > today && date <= dateOffset(today, 7)).slice(0, 3);
  return `<div class="intro"><div><p class="date-line">${safe(dateLabel(today, { weekday: 'long', month: 'long', day: 'numeric' }))}</p><h1 data-copy="Today">Today</h1></div>
    ${profileFilter(state, selection, view.preferredCount, 'filter field', 'Show tasks for')}</div>
  <div class="day-link planner-controls"><button class="button" data-act="plan-timeline" data-date="${safe(today)}">${icon('clock', 18)} Day timeline</button>
    <button class="button" data-act="nav" data-tab="meals" data-copy="Open Meals">Open Meals</button>
    <button class="button" data-act="nav" data-tab="exercise" data-copy="Exercise planner">Exercise planner</button>
    ${locationFilter(state, view.place)}</div>
  ${view.reviewReady ? '<div class="conflict"><span>Your Bloom monthly review is ready</span><button class="text-link" data-act="monthly-reviews">Open monthly review</button></div>' : ''}
  <div class="columns"><div class="primary">
    <section class="next-card" aria-labelledby="next-title">
      <div class="next-copy"><div class="next-label">${icon('bell', 17)}<span data-copy="Next reminder">Next reminder</span></div>
       ${next ? `<p class="next-time">${safe(timeLabel(next.instant, state.zone))}</p>
         <h2 id="next-title">${safe(next.row.value.title)}</h2>
         <p class="next-detail">${safe(next.date === today ? 'Today' : dateLabel(next.date, { weekday: 'short', month: 'short', day: 'numeric' }))} · ${safe(personName(state, next.row.value.person))}</p>`
        : `<h2 class="next-empty" id="next-title">No upcoming reminders</h2><p class="next-detail">Add a reminder to your plan.</p>`}
      </div>
      <div class="hero-art" aria-hidden="true"><svg viewBox="0 0 178 160" width="190" height="168">
        <circle cx="104" cy="82" r="69"/><circle cx="104" cy="82" r="54"/><circle cx="104" cy="82" r="39"/>
        <path class="petal-center" d="M104 40c17 14 22 29 0 46-22-17-17-32 0-46Z"/>
        <path class="petal-left" d="M60 76c22-2 40 9 41 36-25 0-42-13-41-36Z"/>
        <path class="petal-right" d="M148 76c-22-2-40 9-41 36 25 0 42-13 41-36Z"/>
      </svg></div>
      ${next ? `<button class="hero-action" data-act="edit" data-id="${safe(next.row.id)}" data-copy="View reminder">View reminder</button>`
        : `<button class="hero-action" data-act="add" data-kind="reminder" data-copy="Add reminder">Add reminder</button>`}
    </section>
    ${overdue.length ? listBlock('Overdue', overdue, state, '') : ''}
    ${listBlock('Due today', due, state, 'Nothing due today.')}
    ${optional.length ? listBlock('Optional today', optional, state, '') : ''}
    ${complete.length ? listBlock('Done', complete, state, '') : ''}
    ${view.prep}
  </div><aside class="secondary" aria-label="This week and shopping">
    <section class="summary-card"><div class="summary-heading"><span class="tile">${icon('plan')}</span><h2 data-copy="Coming up">Coming up</h2></div>
      ${later.length ? `<ul class="preview-list">${later.map(({ row, date, instant }) => `<li><button data-act="edit" data-id="${safe(row.id)}"><strong>${safe(row.value.title)}</strong><span>${safe(dateLabel(date, { weekday: 'short', month: 'short', day: 'numeric' }))} · ${safe(timeLabel(instant, state.zone))}</span></button></li>`).join('')}</ul>` : '<p>No reminders in the next seven days.</p>'}
      <button class="text-link" data-act="nav" data-tab="plan" data-copy="View plan">View plan</button>
    </section>
    <section class="summary-card"><div class="summary-heading"><span class="tile green">${icon('bag')}</span><h2 data-copy="Shopping">Shopping</h2></div>
      <p>${planItems.length ? `${planItems.length} item${planItems.length === 1 ? '' : 's'} to pick up` : 'Your shopping list is clear.'}</p>
      <button class="text-link" data-act="nav" data-tab="lists" data-copy="Open shopping list">Open shopping list</button>
    </section>
    <section class="summary-card"><div class="summary-heading"><span class="tile">${icon('money')}</span><h2 data-copy="Money">Money</h2></div>
      <button class="text-link" data-act="nav" data-tab="money" data-copy="Open Money">Open Money</button>
    </section>
  </aside></div>`;
}

function dayTimeline(state, date, today, selection, place, preferredCount) {
  const filter = selection === 'all' ? '' : selection;
  const due = allItems(state).filter(({ value }) => (showsProfile(selection, value.person) || [ANYONE, OPTIONAL].includes(value.person))
    && (value.date ? matchesDate(value, date) : date === today)).map((row) => ({ row, date: row.value.date ? date : null }));
  const detail = (value, person) => [personName(state, person || value.person), locationFor(state, value, person)?.name].filter(Boolean).join(' · ');
  const planner = expandScheduleSlots(withRequiredProfiles(due, state, selection)).filter(({ row, person }) => atLocation(state, row.value, place, person))
    .map(({ row, person, time, slot, date: occurrence }) => ({
    time, heading: row.value.title, kind: row.value.activity ? 'Exercise' : row.kind === 'task' ? 'Task'
      : reminderTypes[row.value.reminderType] ?? (row.value.person === OPTIONAL ? 'Optional reminder' : 'Reminder'),
    detail: detail(row.value, person) + (row.value.activity ? ' · ' + row.value.minutes + ' min' : ''),
    progress: itemCompleted(state, row, occurrence, person, slot) ? 'done' : 'pending',
    action: `data-act="edit" data-id="${safe(row.id)}"`, refs: referenceBadge(row.id, row.value.refs),
  }));
  const foodSlot = (row, mealDate, part) => {
    const { value } = row;
    const progress = mealLogFor(state, row.id, mealDate)[part];
    return { time: part === 'prep' ? value.prepTime : value.mealTime, heading: value.title,
      kind: part === 'prep' ? 'Meal prep' : mealTypes[value.mealType], detail: detail(value),
      progress, refs: part === 'meal' ? referenceBadge(row.id, value.refs) : '',
      action: `data-act="meal-edit" data-kind="meal_plan" data-id="${safe(row.id)}" data-date="${safe(mealDate)}"` };
  };
  const food = [
    ...mealsOn(state, date, filter, place).map((row) => foodSlot(row, date, 'meal')),
    ...mealPrepOn(state, date, filter, place).map(({ row, mealDate }) => foodSlot(row, mealDate, 'prep')),
  ];
  const entries = [...planner, ...food].map((entry) => ({
    ...entry, scheduled: entry.time ? instantFor(date, entry.time, state.zone) : null,
  })).sort((a, b) => (a.scheduled?.getTime() ?? Infinity) - (b.scheduled?.getTime() ?? Infinity)
    || a.heading.localeCompare(b.heading));
  return `<div class="intro"><div><h1 data-copy="Day timeline">Day timeline</h1>
    <p class="intro-copy">${safe(dateLabel(date, { weekday: 'long', month: 'long', day: 'numeric' }))}</p></div></div>
    <div class="narrow"><div class="timeline-controls"><nav aria-label="Timeline day">
      <button class="button" data-act="timeline-date" data-date="${safe(dateOffset(date, -1))}" data-copy="Previous">Previous</button>
      <button class="button" data-act="timeline-date" data-date="${safe(today)}" data-follow="true" data-copy="Today">Today</button>
      <button class="button" data-act="timeline-date" data-date="${safe(dateOffset(date, 1))}" data-copy="Next">Next</button></nav>
      <label class="field" data-copy="Date">Date<input id="timeline-date" type="date" min="2000-01-01" max="9999-12-31" value="${safe(date)}"></label>
      ${profileFilter(state, selection, preferredCount, 'field timeline-person', 'Profile')}${locationFilter(state, place)}</div>
    <ol class="day-timeline" data-timeline-date="${safe(date)}">
      <li class="timeline-now" aria-current="time" hidden><time class="timeline-time"></time><span>${t('Now')}</span></li>
      ${entries.map(({ scheduled, heading, kind, detail, progress, action, refs }) => `
      <li class="timeline-entry" data-at="${scheduled?.getTime() ?? ''}" data-progress="${safe(progress)}">
      ${scheduled ? `<time class="timeline-time" datetime="${scheduled.toISOString()}">${safe(timeLabel(scheduled, state.zone))}</time>`
        : `<span class="timeline-time">${t('Any time')}</span>`}
      <button class="timeline-item" ${action}><span class="timeline-meta"><span class="timeline-kind">${safe(t(kind))}</span>
        <span class="timeline-status">${progress === 'pending' ? '' : safe(t(mealStatuses[progress]))}</span></span>
        <strong>${safe(heading)}</strong><span class="task-detail">${safe(detail)}</span></button>${refs ?? ''}</li>`).join('')}
    </ol>
    ${entries.length ? '' : `<div class="list-card"><p class="empty">${t('Nothing planned for this day.')}</p></div>`}</div>`;
}

export function updateTimelineClock(timeline, zone, now) {
  const today = dateInZone(now, zone);
  const date = timeline.dataset.timelineDate;
  const sameDay = date === today;
  const minute = Math.floor(now.getTime() / 60_000) * 60_000;
  const marker = timeline.querySelector('.timeline-now');
  let next;
  for (const entry of timeline.querySelectorAll('.timeline-entry')) {
    const at = entry.dataset.at ? Number(entry.dataset.at) : Infinity;
    if (!next && at >= minute) next = entry;
    if (entry.dataset.progress !== 'pending') continue;
    const past = date < today || (sameDay && at < minute);
    entry.toggleAttribute('data-past-due', past);
    const label = entry.querySelector('.timeline-status');
    const status = past ? t('Not done') : '';
    if (label.textContent !== status) label.textContent = status;
  }
  marker.hidden = !sameDay;
  if (!sameDay) return;
  const clock = marker.querySelector('time');
  clock.dateTime = new Date(minute).toISOString();
  clock.textContent = timeLabel(now, zone);
  if (marker.nextElementSibling !== (next ?? null)) timeline.insertBefore(marker, next ?? null);
}

function planView(state, today, place, exercise = false, selection = 'all', preferredCount, selectedDate) {
  const rows = allItems(state).filter(({ value }) => value.date && (!exercise || value.activity === 'exercise')
    && (showsProfile(selection, value.person) || [ANYONE, OPTIONAL].includes(value.person)));
  const visible = (items) => expandScheduleSlots(withRequiredProfiles(items, state, selection)).filter(({ row, person }) => atLocation(state, row.value, place, person));
  const day = selectedDate || today;
  const start = exercise ? today : mealWeekStart(day);
  const last = dateOffset(start, 6);
  const groups = Array.from({ length: 7 }, (_, offset) => dateOffset(start, offset))
    .map((date) => ({ date, rows: visible(rows.filter(({ value }) => matchesDate(value, date))
      .map((row) => ({ row, date })).sort((a, b) => (a.row.value.time ?? '99:99').localeCompare(b.row.value.time ?? '99:99'))) }));
  const far = visible(rows.filter(({ value }) => value.date > last)
    .sort((a, b) => a.value.date.localeCompare(b.value.date))
    .map((row) => ({ row, date: row.value.date, label: dateLabel(row.value.date, { day: 'numeric', month: 'short' }) })));
  const actions = exercise ? `<button class="button primary-button" data-act="add" data-kind="exercise" data-copy="Plan exercise">Plan exercise</button>
      <button class="button" data-act="routines" data-exercise="yes" data-date="${safe(today)}">Workout routines</button>`
    : `<button class="button" data-act="nav" data-tab="meals" data-copy="Meals">Meals</button><button class="button" data-act="nav" data-tab="exercise" data-copy="Exercise planner">Exercise planner</button>
      <button class="button" data-act="plan-timeline" data-date="${safe(day)}" data-copy="Day timeline">Day timeline</button>
      ${state.guideLinks ? '<button class="button" data-act="guide-library">Family Guides</button>' : ''}<button class="button" data-act="routines" data-date="${safe(day)}">Task routines</button><button class="button" data-act="calendar" data-copy="Calendar links">Calendar links</button>`;
  const filters = `<div class="planner-filters">${profileFilter(state, selection, preferredCount, 'field', 'Profile')}${locationFilter(state, place)}</div>`;
  if (!exercise) {
    const current = groups.find(({ date }) => date === day);
    const title = (date, long = false) => safe(dateLabel(date, { weekday: long ? 'long' : 'short', day: 'numeric', ...(long ? { month: 'long' } : {}) }));
    return `<div class="intro meal-intro"><div><h1 data-copy="Plan">Plan</h1></div><div class="meal-actions">${actions}</div></div>
      <div class="narrow plan-workspace">${filters}
        <section class="summary-card plan-week" aria-labelledby="plan-week-title">
          <div class="plan-week-head"><div><h2 id="plan-week-title" data-copy="Weekly plan">Weekly plan</h2>
            <p>${safe(dateLabel(start, { month: 'short', day: 'numeric' }))} – ${safe(dateLabel(last, { month: 'short', day: 'numeric' }))}</p></div>
            <nav aria-label="Plan week">
              <button class="button" data-act="plan-date" data-date="${safe(dateOffset(day, -7))}" aria-label="Previous week">‹</button>
              <button class="button" data-act="plan-date" data-date="${safe(today)}" data-copy="Today" aria-label="${safe(t('Show today in plan'))}">Today</button>
              <button class="button" data-act="plan-date" data-date="${safe(dateOffset(day, 7))}" aria-label="Next week">›</button>
            </nav>
          </div>
          <div class="plan-days" role="group" aria-label="Choose a day">
            ${groups.map(({ date, rows }) => `<button class="plan-day" type="button" data-act="plan-date" data-date="${safe(date)}"
              aria-pressed="${date === day}" aria-label="${title(date, true)}, ${rows.length} planned">
              <span>${safe(dateLabel(date, { weekday: 'short' }))}</span><strong>${safe(dateLabel(date, { day: 'numeric' }))}</strong>
              <small>${rows.length || '–'}</small></button>`).join('')}
          </div>
        </section>
        ${listBlock(day === today ? 'Today' : title(day, true), current.rows, state, 'Nothing planned for this day.')}
        ${far.length ? `<details class="disclosure" id="plan-later"><summary>Later in the plan · ${far.length}</summary>${listBlock('Later', far, state, '')}</details>` : ''}
      </div>`;
  }
  const activeDays = groups.filter(({ rows }) => rows.length);
  return `<div class="intro meal-intro"><div><h1>${exercise ? 'Exercise planner' : 'Plan'}</h1></div><div class="meal-actions">${actions}</div></div>
    <div class="narrow">${filters}
    ${activeDays.map(({ date, rows }) => listBlock(date === today ? 'Today' : safe(dateLabel(date, { weekday: 'long', day: 'numeric', month: 'short' })), rows, state, '')).join('')}
    ${far.length ? listBlock('Later', far, state, '') : ''}${activeDays.length || far.length ? '' : listBlock('Next seven days', [], state, 'Nothing on the plan yet.')}</div>`;
}

function shoppingSection(rows, state, title, empty) {
  const groups = shoppingGroups(rows);
  if (groups.length === 0 || (groups.length === 1 && !groups[0].name)) {
    return listBlock(title, rows.map((row) => ({ row })), state, empty);
  }
  return `<section class="section">
    <div class="section-head"><h2>${title}</h2><span class="number">${rows.length}</span></div>
    <div class="list-card">${groups.map(({ name, rows: entries }) => `<div class="shopping-group">
      <h3>${safe(name || 'Uncategorized')}</h3><ul class="rows">${entries.map((row) => taskRow(row, state)).join('')}</ul>
    </div>`).join('')}</div>
  </section>`;
}

function listsView(state) {
  const rows = allItems(state, 'grocery');
  const items = rows.filter(isShoppingItem);
  const templates = rows.filter(isShoppingTemplate);
  const pending = items.filter(({ value }) => !value.checked);
  const completed = items.filter(({ value }) => value.checked);
  const spending = shoppingSummary(completed);
  return `<div class="intro"><h1 data-copy="Lists">Lists</h1></div>
    <div class="narrow">
    <section class="summary-card shopping-overview" aria-labelledby="shopping-list-title">
      <div class="summary-heading"><span class="tile green">${icon('bag')}</span><h2 id="shopping-list-title">${t('Shopping list')}</h2></div>
      <dl class="overview-stats">
        <div><dt>${t('To pick up')}</dt><dd>${pending.length}</dd></div>
        <div><dt>${t('Picked up')}</dt><dd>${completed.length}</dd></div>
        ${completed.length ? `<div><dt>${t('Shopping spending')}</dt>
          <dd>${spending.priced ? formatShoppingCost(spending.totalPaise) : '—'}</dd></div>` : ''}
      </dl>
      ${spending.unpriced ? `<p class="shopping-price-note">${spending.priced} with a price · ${spending.unpriced} without a price</p>` : ''}
      <form class="quick-add" id="quick-add"><label class="sr" for="grocery-input">${t('Add a grocery item')}</label>
        <input id="grocery-input" name="title" placeholder="${safe(t('Add a grocery item'))}" maxlength="100" required>
        <button class="button primary-button" type="submit">${icon('plus', 19)} ${t('Add item')}</button></form>
      <button class="text-link" data-act="manage-categories" data-copy="Manage categories">Manage categories</button>
    </section>
    ${shoppingSection(pending, state, 'To pick up', 'Nothing on your shopping list yet.')}
    ${completed.length ? shoppingSection(completed, state, 'Picked up', '') : ''}
    <section class="section">
      <div class="section-head shopping-list-head"><h2 data-copy="Shopping templates">Shopping templates</h2><button class="button" data-act="shopping-new-template" data-copy="New template">New template</button></div>
      <div class="list-card">${templates.length ? `<ul>${templates.map((row) => `<li class="shopping-template-row">
        <div><strong>${safe(row.value.title)}</strong><span class="task-detail">${row.value.templateItems.length} items</span></div>
        <div class="shopping-template-actions">
          <button class="button" data-act="shopping-use-template" data-id="${safe(row.id)}" aria-label="${safe('Add ' + row.value.title + ' to shopping')}">Add to list</button>
          <button class="icon-button" data-act="shopping-edit-template" data-id="${safe(row.id)}" aria-label="${safe('Edit ' + row.value.title + ' template')}">${icon('more', 19)}</button>
        </div>
      </li>`).join('')}</ul>` : '<p class="empty">Save a group of groceries you buy together.</p>'}</div>
    </section></div>`;
}

export function render(state, view) {
  const { tab, status, selection } = view;
  const today = dateInZone(new Date(), state.zone);
  const activeTab = ['meals', 'timeline', 'exercise'].includes(tab) ? 'plan' : tab;
  const syncIcon = { 'Shared workspace': 'check', 'Syncing': 'rotate', 'Waiting to sync': 'clock', 'Sync needs attention': 'warning',
    'Offline': 'offline', 'Saved on this phone': 'offline', 'Offline · On this device': 'offline' }[status] ?? 'cloud';
  const nav = (mobile) => pages.map(([key, name]) => `<button data-act="nav" data-tab="${key}" class="nav-button ${key === activeTab ? 'current' : ''}" ${key === activeTab ? 'aria-current="page"' : ''}>${icon(key)}<span>${t(name)}</span></button>`).join('')
    + (mobile ? `<button data-act="add" class="nav-button mobile-add">${icon('plus')}<span data-copy="Add">Add</span></button>` : '');
  const brand = `<img src="/icons/bloom-192.png" width="36" height="36" alt=""><span>Bloom</span>`;
  const conflictCount = Object.keys(state.conflicts).length;
  return `<div class="shell">
    <aside class="sidebar">
      <button class="brand" data-act="nav" data-tab="today" aria-label="Bloom home">${brand}</button>
      <nav class="side-nav" aria-label="Bloom">${nav(false)}</nav>
      <button class="nav-button settings-nav" data-act="settings">${icon('family')}<span data-copy="Family settings">Family settings</span></button>
    </aside>
    <div class="body">
      <header class="topbar">
        <button class="brand mobile-brand" data-act="nav" data-tab="today" aria-label="Bloom home">${brand}</button>
        <button class="workspace-name" data-act="settings">${icon('family', 20)}<span>${safe(state.name)}</span></button>
        <div class="top-actions">
          <button class="sync-status" data-sync-icon="${syncIcon}" data-act="settings" aria-label="${t('Workspace status')}: ${safe(t(status))}">${icon(syncIcon, 18)}<span>${safe(t(status))}</span></button>
          <button class="button primary-button desktop-add" data-act="add">${icon('plus', 19)}<span data-copy="Add">Add</span></button>
        </div>
      </header>
      <main id="content" tabindex="-1">
        ${conflictCount ? `<div class="conflict"><span>${conflictCount} ${conflictCount === 1 ? 'change needs' : 'changes need'} review.</span><button class="text-link" data-act="conflicts">Review</button></div>` : ''}
        ${tab === 'timeline' ? dayTimeline(state, view.timelineDate, today, selection, view.place, view.preferredCount) : tab === 'meals' ? view.meals
          : tab === 'money' ? view.money : tab === 'journal' ? view.journal : tab === 'today' ? todayView(state, today, selection, view)
            : ['plan', 'exercise'].includes(tab) ? planView(state, today, view.place, tab === 'exercise', selection, view.preferredCount, view.planDate) : listsView(state)}
      </main>
    </div>
    <nav class="mobile-nav" aria-label="Bloom on mobile">${nav(true)}</nav>
  </div>`;
}
