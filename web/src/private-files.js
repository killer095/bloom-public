import { openSheet } from './dialogs.js';
import { safe } from './view.js';

export function downloadFile(filename, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function privateFileSheet(id, heading, copy, isReading, submitLabel = isReading ? 'Open file' : 'Download') {
  openSheet(heading, `<form id="${safe(id)}" class="fields">
    <p class="sheet-copy">${safe(copy)}</p>
    ${isReading ? '<label class="field">Encrypted file<input type="file" name="file" accept=".bloom-journal,.bloom-archive,.bloom-report,.bloom-review,application/json" required></label>' : ''}
    <label class="field">File password<input name="password" type="password" minlength="12"
      autocomplete="${isReading ? 'current-password' : 'new-password'}" required></label>
    <p class="field-help file-progress" data-file-progress role="status"></p>
    <p class="sheet-error" role="alert"></p>
    <div class="sheet-buttons"><button class="button primary-button" type="submit">${safe(submitLabel)}</button></div>
  </form>`);
}
