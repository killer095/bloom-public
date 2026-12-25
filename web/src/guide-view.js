import { safe } from './view.js';
import { openSheet } from './dialogs.js';
import { careKinds } from './journal-model.js';
import { checklistDone, currentRun } from './guides.js';

const starters = [
  ['Pack the baby bag', ['Pack diapers and wipes','Add a change of clothes','Pack feeding supplies','Put the changing mat in the bag','Check the front pocket for keys']],
  ['Evening kitchen cleanup', ['Put leftovers away','Wash utensils','Wipe the counters','Empty the food waste bin']],
  ['School morning', ['Check the timetable','Pack books and homework','Fill the water bottle','Take the lunch box']],
  ['Before leaving home', ['Check windows','Turn off unused appliances','Take keys and wallet','Lock the door']],
];

const option = (id, name, selected) => `<option value="${safe(id)}" ${id === selected ? 'selected' : ''}>${safe(name)}</option>`;
const action = (key, text, id, more = '', primary = false) =>
  `<button type="button" class="button${primary ? ' primary-button' : ''}" data-act="guide-${key}" data-id="${safe(id)}" ${more}>${safe(text)}</button>`;
const profileName = (id, people) => id ? people.find((p) => p.id === id)?.name || 'Care profile' : 'Whole family';
const dateTime = (at) => new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const errors = '<p class="sheet-error" role="alert"></p>';
const scopeLabel = (id, people) => id ? profileName(id, people) + ' · Selected caregivers' : 'Whole family';

export function guideLibrary(lib, people, error) {
  const ordered = [...lib.guides].sort((a,b) => Number(lib.favorites.includes(b.id)) - Number(lib.favorites.includes(a.id)));
  const runs = Object.values(lib.runs).sort((a,b) => b.started.localeCompare(a.started))
    .map(({ id, instance }) => currentRun(lib,id,instance));
  const renderRun = (run) => {
    const marked = run.steps.filter((_, i) => ['done','skip'].includes(run.marks[i]?.status)).length;
    return action('open',run.title + ' · ' + marked + '/' + run.steps.length + ' · ' + dateTime(run.started),
      run.id,`data-instance="${safe(run.instance)}"`);
  };
  const active = runs.filter((run) => !checklistDone(run));
  const completed = runs.filter(checklistDone);
  openSheet('Family Guides', `<div class="fields guide-library" data-guides>
    <div class="journal-actions">${lib.editors.length ? action('create','Create guide','', '',true) : ''}
      ${action('sync','Sync guides','')}</div>
    <p class="field-help" role="status">${safe(error || (lib.pending.length ? 'Waiting to sync · ' + lib.pending.length + ' changes' :
      'Open a checklist together or start a fresh copy. Stars are saved on this phone.'))}</p>
    ${active.length ? `<h3>Continue</h3>${active.map(renderRun).join('')}` : ''}
    <h3>My library</h3>
    ${ordered.map(({ id, title, profile, category, steps }) => `<section class="list-card guide-card">
      <div class="section-head"><h3>${safe(title)}</h3>
        ${action('star',lib.favorites.includes(id) ? '★' : '☆',id,`aria-label="${lib.favorites.includes(id) ? 'Unfavorite' : 'Favorite'} ${safe(title)}"`)}</div>
      <p class="task-detail">${safe(scopeLabel(profile,people))} · ${steps.length} steps ${category ? ' · ' + safe(careKinds[category]) : ''}</p>
      <div class="journal-actions">${action('open','Start now',id,'',true)}
      ${lib.editors.includes(profile) ? action('create','Edit',id) + action('duplicate','Duplicate',id) : ''}</div>
    </section>`).join('') || '<p class="field-help">No guides yet. An admin or a designated caregiver can create one.</p>'}
    ${lib.editors.length ? `<details><summary>Start with a sample</summary><div class="journal-actions">
      ${starters.map(([title], i) => action('create',title,'',`data-starter="${i}"`)).join('')}</div></details>` : ''}
    ${completed.length ? `<details><summary>Completed checklists (${completed.length})</summary>
      <div class="fields">${completed.map(renderRun).join('')}</div></details>` : ''}
  </div>`);
}

export function guideEditor(lib, people, id, duplicate, starter) {
  const original = id && lib.guides.find((doc) => doc.id === id);
  const [title,steps] = starters[starter] ?? ['',[]];
  const profile = original?.profile ?? lib.editors[0];
  if (!lib.editors.includes(profile)) throw new Error('An admin must grant editing access first.');
  const existing = original && !duplicate;
  const categories = { '':'No care shortcut', ...careKinds };
  openSheet(existing ? 'Edit guide' : 'Create guide', `<form id="guide-edit-form" data-guides class="fields"
    data-id="${existing ? safe(id) : ''}" data-base="${existing ? original.version : 0}">
    <label class="field">Guide name<input name="title" maxlength="100" required value="${safe((duplicate ? 'Copy of ' : '') + (original?.title ?? title))}"></label>
    ${existing || duplicate ? `<input type="hidden" name="profile" value="${safe(profile)}"><p>${safe(scopeLabel(profile,people))}</p>` :
      `<label class="field">Who can read this guide?<select name="profile">
        ${lib.editors.map((key) => option(key,scopeLabel(key,people),profile)).join('')}</select></label>`}
    <label class="field" data-quick-care ${profile ? '' : 'hidden'}>Pin to care log<select name="category">
        ${Object.entries(categories).map(([key,label]) => option(key,label,original?.category)).join('')}</select></label>
    <label class="field">Steps · one per line<textarea name="steps" rows="8" required maxlength="7230" placeholder="Paste a list or type each step on a new line">${safe((original?.steps ?? steps).join('\n'))}</textarea></label>
    <p class="field-help">Reorder lines to change the sequence. Edits apply to new checklists. Connect to save the guide.</p>
    ${errors}<div class="sheet-buttons">${action('library','Back to library','')}<button class="button primary-button">Save guide</button></div>
  </form>`);
}

export function checklistSheet(lib, id, instance) {
  const run = currentRun(lib,id,instance);
  if (!run) throw new Error('This checklist is unavailable.');
  const finished = checklistDone(run);
  const pending = lib.pending.some((op) => op.id === id && op.instance === instance);
  const done = run.steps.filter((_, i) => ['done','skip'].includes(run.marks[i]?.status)).length;
  openSheet(run.title, `<div class="fields" data-guides data-guide-run="${safe(id)}" data-instance="${safe(instance)}">
    <p class="field-help" role="status">${done} of ${run.steps.length} done · ${pending ? 'Waiting to sync' : 'Synced'} · ${safe(dateTime(run.started))}</p>
    <progress max="${run.steps.length}" value="${done}" aria-label="Checklist progress"></progress>
    ${run.steps.map((label,i) => {
      const mark = run.marks[i];
      const checked = ['done','skip'].includes(mark?.status);
      return `<div class="guide-line">
        <button type="button" data-act="guide-step" data-step="${i}" aria-pressed="${checked}" class="task-text">
          <span>${checked ? (mark.status === 'skip' ? '↷' : '☑') : '☐'} ${safe(label)}</span>
          ${mark ? `<span class="task-detail">${safe(mark.status === 'skip' ? 'Skipped · ' + mark.reason : mark.status === 'open' ? 'Reopened' : 'Done')} · ${safe(mark.by)} · ${safe(dateTime(mark.at))}</span>` : ''}</button>
        ${checked ? '' : action('skip','Skip',id,`data-step="${i}" aria-label="Skip step ${i+1}"`)}
      </div>`;
    }).join('')}
    <div class="sheet-buttons">${action('library','Family Guides','')}${action('sync','Sync guides','')}
      <button type="button" class="button primary-button" data-act="close">${finished ? 'Finish' : 'Continue later'}</button></div>
    </div>`);
}

export function skipSheet(run, step) {
  openSheet('Skip step', `<form class="fields" id="guide-skip-form" data-guides data-id="${safe(run.id)}" data-instance="${safe(run.instance)}" data-step="${step}">
    <p>${safe(run.steps[step])}</p><label class="field">Reason for skipping<input required name="reason" maxlength="240"></label>
    ${errors}<div class="sheet-buttons">${action('open','Cancel',run.id,`data-instance="${safe(run.instance)}"`)}
    <button class="button primary-button">Skip this step</button></div></form>`);
}

export function guidePicker(lib, row) {
  if (!row || row.private || !['task','reminder'].includes(row.kind)) return '';
  const current = lib.links.filter((link) => link.item === row.id);
  const choices = lib.guides.filter((doc) => lib.editors.includes(doc.profile) &&
    (!doc.profile || [doc.profile, 'everyone', 'anyone'].includes(row.value.person)));
  if (!choices.length && !current.length) return '';
  return `<section class="fields" data-schedule data-guide-link>
    ${current.map((link) => `<p class="field-help">${safe(lib.guides.find((g) => g.id === link.id)?.title)}
      ${link.profile ? ' · Selected caregivers' : link.required ? ' · Checklist required' : ''}</p>`).join('')}
    ${choices.length ? `<label class="field">Add guide<select name="linkedGuide"><option value="">Keep current links</option>
      ${choices.map((g) => option(g.id,g.title + (g.profile ? ' · Caregivers only' : ''),'')).join('')}
      ${current.filter((l) => lib.editors.includes(l.profile)).map((l) => option('unlink:' + l.profile,'Remove ' + lib.guides.find((g) => g.id === l.id)?.title,'')).join('')}</select></label>
      <label class="check-field" data-mandatory hidden><input name="guideRequired" type="checkbox">Require checklist before completion</label>
      <p class="field-help">One per audience. Child guides are visible only to selected caregivers. Connect to change links.</p>` : ''}
  </section>`;
}
