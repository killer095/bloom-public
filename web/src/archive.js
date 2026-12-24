import { rpc } from './api.js';
import { encryptPrivateFile, readPrivateFile } from './backup.js';
import { dialog, openSheet } from './dialogs.js';
import { downloadFile, privateFileSheet } from './private-files.js';
import { safe } from './view.js';

let sections = [];
let requestId = 0;
let fileContents;

function ready(id) {
  return dialog.open && id === requestId && dialog.querySelector('[data-archive-loading]');
}

function loading(title) {
  const id = ++requestId;
  openSheet(title, '<p class="sheet-copy" data-archive-loading role="status">Loading archive…</p>');
  return id;
}

function card(record) {
  const title = record.title || record.name || record.date || record.scheduled_for || record.start_time || record.created_at || 'Saved record';
  const fields = Object.entries(record).filter(([, value]) => value !== null && value !== '')
    .map(([key, value]) => `<div><dt>${safe(key.replaceAll('_', ' '))}</dt><dd>${safe(typeof value === 'object' ? JSON.stringify(value) : value)}</dd></div>`).join('');
  return `<details class="archive-record"><summary>${safe(title)}</summary><dl>${fields}</dl></details>`;
}

export async function openArchive() {
  const id = loading('Android history');
  try {
    const available = await rpc('bloom_archive_index', {});
    if (!ready(id)) return;
    sections = available;
    const body = sections.filter(({ count }) => count > 0).map(({ key, title, count }) =>
      `<li><button type="button" data-act="archive-page" data-key="${safe(key)}"><strong>${safe(title)}</strong><span>${count} records</span></button></li>`).join('');
    openSheet('Android history', `<p class="sheet-copy">Browse the original records for your family.</p>
      ${body ? `<ul class="preview-list archive-index">${body}</ul><div class="sheet-buttons"><button class="button" data-act="archive-export">Export Android history</button></div>`
      : '<p class="sheet-copy">There are no archived records available.</p>'}`);
  } catch {
    if (ready(id)) openSheet('Android history', '<p class="sheet-copy">The archive is available online to the approved owner after the existing household is linked.</p>');
  }
}

export async function openArchivePage(key, after) {
  const section = sections.find((candidate) => candidate.key === key);
  if (!section) return;
  const id = loading(section.title);
  try {
    const page = await rpc('bloom_archive_page', { p_section: key, p_after: after || null });
    if (!ready(id)) return;
    openSheet(section.title, `
      <button class="text-link" data-act="archive">All history</button>
      <div class="archive-records">${page.rows.map(card).join('') || '<p class="sheet-copy">No records on this page.</p>'}</div>
      ${page.next ? `<button class="button" data-act="archive-page" data-key="${safe(key)}" data-after="${safe(page.next)}">Next page</button>` : ''}`);
  } catch {
    if (ready(id)) openSheet(section.title, '<p class="sheet-copy">This history is unavailable.</p><button class="text-link" data-act="archive">All history</button>');
  }
}

export function archiveFileSheet(reading) {
  privateFileSheet(reading ? 'archive-import-form' : 'archive-export-form', reading ? 'Open Android archive' : 'Export Android history',
    reading ? 'Open an encrypted archive in this browser. It stays separate from the planner.'
      : 'Make a portable copy of the online history. Export after the old app has finished syncing. Save your file password separately.', reading);
}

const fileFormActive = (form) => dialog.open && dialog.contains(form);

export async function exportArchive(form, password, date) {
  const index = await rpc('bloom_archive_index', {});
  const data = [];
  const progress = form.querySelector('[data-file-progress]');
  for (const section of index) {
    if (!fileFormActive(form)) return false;
    if (section.count === null) {
      data.push({ ...section, rows: null });
      continue;
    }
    progress.textContent = 'Reading ' + section.title + '…';
    const rows = [];
    const cursors = new Set();
    let after = null;
    if (section.count) {
      do {
        if (!fileFormActive(form)) return false;
        const page = await rpc('bloom_archive_page', { p_section: section.key, p_after: after });
        rows.push(...page.rows);
        after = page.next;
        if (after && cursors.has(after)) throw new Error('History paging did not advance. Try the export again.');
        if (after) cursors.add(after);
      } while (after);
    }
    if (rows.length !== section.count) throw new Error('History changed during export. Finish syncing and try again.');
    data.push({ ...section, rows });
  }
  progress.textContent = 'Encrypting the archive…';
  const content = await encryptPrivateFile('archive', { exportedAt: new Date().toISOString(), sections: data }, password);
  if (!fileFormActive(form)) return false;
  downloadFile('Bloom-Android-history-' + date + '.bloom-archive', content);
  return true;
}

export async function readArchiveFile(form, file, password) {
  const content = await readPrivateFile('archive', await file.text(), password);
  if (!Array.isArray(content?.sections) || content.sections.some((group) => !group || typeof group.title !== 'string'
    || (group.rows !== null && (!Array.isArray(group.rows) || group.rows.some((row) => !row || typeof row !== 'object'))))) {
    throw new Error('This file does not contain a supported Bloom archive.');
  }
  if (!fileFormActive(form)) return;
  fileContents = content.sections;
  archiveFileIndex();
}

export function archiveFileIndex() {
  if (!fileContents) return;
  const groups = fileContents.map(({ title, rows }, position) => rows?.length
    ? `<li><button data-act="archive-file-section" data-index="${position}"><strong>${safe(title)}</strong><span>${rows.length} records</span></button></li>` : '').join('');
  openSheet('Android archive file', '<p class="sheet-copy">Read-only view of this encrypted backup.</p>'
    + (groups ? '<ul class="preview-list archive-index">' + groups + '</ul>' : '<p class="empty">No records in this file.</p>'));
}

export function archiveFilePage(index, offset) {
  const section = fileContents?.[index];
  const start = Number(offset || 0);
  if (!section?.rows || !Number.isSafeInteger(start) || start < 0 || start >= section.rows.length) return;
  const next = start + 25;
  openSheet(section.title, `<button class="text-link" data-act="archive-file-index">All sections</button>
    <div class="archive-records">${section.rows.slice(start, next).map(card).join('')}</div>
    ${next < section.rows.length ? `<button class="button" data-act="archive-file-section" data-index="${safe(index)}" data-offset="${next}">Next page</button>` : ''}`);
}

export function clearArchiveFile() { fileContents = null; }
