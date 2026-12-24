// Reference links, photos and short videos attached to tasks, reminders and meals.
// Links are stored on the item; photo and video bytes live in the family's private Drive folder.
import { safe } from './view.js';
import { t } from './i18n.js';
import { normalizeLink, validateRefs } from './reference-model.js';
export { MAX_REFS, referenceKinds, normalizeLink, validateRefs, mediaKind } from './reference-model.js';

const linkName = (ref) => ref.label || new URL(ref.url).hostname.replace(/^www\./, '');
export const refName = (ref) => ref.type === 'link' ? linkName(ref) : ref.name || t(ref.type === 'photo' ? 'Photo' : 'Video');
const icon = (ref) => ({ link: '🔗', photo: '📷', video: '🎬' })[ref.type];

export function referenceList(refs, editable) {
  if (!refs?.length) return `<p class="field-help">${t('No references yet.')}</p>`;
  return `<ul class="reference-list">${refs.map((ref, index) => `<li>
    <span aria-hidden="true">${icon(ref)}</span><span class="reference-name">${safe(refName(ref))}</span>
    ${editable ? `<button type="button" class="button" data-act="ref-remove" data-index="${index}" aria-label="${safe(t('Remove reference') + ': ' + refName(ref))}">${t('Remove')}</button>` : ''}
  </li>`).join('')}</ul>`;
}

// Form fields shared by the task/reminder and meal sheets. `canUpload` is false until the item is saved and synced.
export function referenceFields(refs, canUpload) {
  return `<fieldset class="reference-fields" data-refs><legend>${t('References · optional')}</legend>
    <p class="field-help">${t('Add a recipe, how-to video, photo or any link the family should look at.')}</p>
    <input type="hidden" name="refs" value="${safe(JSON.stringify(refs ?? []))}">
    <div data-ref-list>${referenceList(refs, true)}</div>
    <div class="field-grid">
      <label class="field">${t('Link')}<input name="refUrl" inputmode="url" autocomplete="off" placeholder="https://" maxlength="500"></label>
      <label class="field">${t('Label · optional')}<input name="refLabel" autocomplete="off" maxlength="60"></label>
    </div>
    <div class="sheet-buttons">
      <button type="button" class="button" data-act="ref-add-link">${t('Add link')}</button>
      ${canUpload ? `<label class="button">${t('Add photo or video')}<input type="file" data-ref-file accept="image/*,video/mp4,video/webm,video/quicktime" hidden></label>` : ''}
    </div>
    ${canUpload ? '' : `<p class="field-help">${t('Save this item first, then edit it to add photos or videos.')}</p>`}
  </fieldset>`;
}

export function readFormRefs(form) {
  return validateRefs(form.elements.refs?.value || '[]') ?? [];
}

// The saved list plus a link still sitting in the box, so "type a link, press Save" keeps it.
export function pendingFormRefs(form) {
  const refs = readFormRefs(form);
  const typed = form.elements.refUrl?.value.trim();
  if (!typed) return refs;
  const label = form.elements.refLabel.value.trim();
  return validateRefs([...refs, { type: 'link', url: normalizeLink(typed), ...(label ? { label } : {}) }]);
}

export function writeFormRefs(form, refs) {
  const clean = validateRefs(refs) ?? [];
  form.elements.refs.value = JSON.stringify(clean);
  form.querySelector('[data-ref-list]').innerHTML = referenceList(clean, true);
}

export function referenceSheetBody(id, refs) {
  return `<ul class="reference-list">${refs.map((ref) => `<li><span aria-hidden="true">${icon(ref)}</span>
    ${ref.type === 'link'
      ? `<a class="reference-name" href="${safe(ref.url)}" target="_blank" rel="noopener noreferrer">${safe(refName(ref))}</a>`
      : `<button type="button" class="button" data-act="ref-open" data-id="${safe(id)}" data-ref="${safe(ref.id)}">${safe(refName(ref))}</button>`}
  </li>`).join('')}</ul>`;
}
