import { dialog, openSheet } from './dialogs.js';
import { SHOPPING_TEMPLATE_LIMIT } from './shopping.js';
import { groceryCategoryField, safe } from './view.js';

function templateLine(state, { title = '', quantity = '', category = '' } = {}) {
  return `<fieldset class="shopping-template-line">
    <legend data-copy="Grocery item">Grocery item</legend>
    <label class="field">Item name<input name="item-title" maxlength="100" value="${safe(title)}" required></label>
    <div class="field-grid">
      <label class="field" data-copy="Quantity">Quantity<input name="item-quantity" maxlength="48" value="${safe(quantity)}"></label>
      ${groceryCategoryField(state, category, 'item-category')}
    </div>
    <button class="text-link" type="button" data-act="shopping-remove-line" data-copy="Remove item">Remove item</button>
  </fieldset>`;
}

export function templateSheet(state, row) {
  openSheet(row ? 'Edit shopping template' : 'New shopping template', `
    <form id="shopping-template-form" data-id="${safe(row?.id)}">
      <div class="fields">
        <label class="field">Template name<input name="title" value="${safe(row?.value.title)}" maxlength="100" required></label>
        <div class="shopping-template-lines">${(row?.value.templateItems || [{}]).map((entry) => templateLine(state, entry)).join('')}</div>
        <button class="button" type="button" data-act="shopping-add-line" data-copy="Add another item">Add another item</button>
        <p class="sheet-error" role="alert"></p>
      </div>
      <div class="sheet-buttons">
      ${row ? `<button class="button danger" type="button" data-act="shopping-delete-template" data-id="${safe(row.id)}">Delete template</button>` : ''}
      <button class="button" type="button" data-act="close" data-copy="Cancel">Cancel</button>
      <button class="button primary-button" type="submit" data-copy="Save template">Save template</button>
      </div>
    </form>`);
  refreshLineControls();
}

function refreshLineControls() {
  const lines = dialog.querySelectorAll('.shopping-template-line');
  dialog.querySelector('[data-act="shopping-add-line"]').hidden = lines.length >= SHOPPING_TEMPLATE_LIMIT;
  for (const [index, line] of [...lines].entries()) {
    const remove = line.querySelector('[data-act="shopping-remove-line"]');
    remove.dataset.index = index;
    remove.setAttribute('aria-label', 'Remove item ' + (index + 1));
    remove.disabled = lines.length === 1;
  }
}

export function addTemplateLine(state) {
  const container = dialog.querySelector('.shopping-template-lines');
  if (!container || container.children.length >= SHOPPING_TEMPLATE_LIMIT) return;
  container.insertAdjacentHTML('beforeend', templateLine(state));
  refreshLineControls();
  container.lastElementChild.querySelector('[name="item-title"]').focus();
}

export function removeTemplateLine(index) {
  const container = dialog.querySelector('.shopping-template-lines');
  if (!container || container.children.length <= 1 || !container.children[index]) return;
  container.children[index].remove();
  refreshLineControls();
  container.children[Math.min(index, container.children.length - 1)].querySelector('[name="item-title"]').focus();
}

export function templateItemsFromForm(form) {
  const names = form.getAll('item-title');
  const quantities = form.getAll('item-quantity');
  const categories = form.getAll('item-category');
  return names.map((title, index) => ({ title, quantity: quantities[index], category: categories[index] }));
}
