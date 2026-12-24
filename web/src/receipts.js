import { encryptPrivateFile, readPrivateFile } from './backup.js';
import { receiptExtensions as extensions, receiptFileLimit as fileLimit } from './drive.js';
import { dialog, openSheet } from './dialogs.js';
import { t } from './i18n.js';
import { safe } from './view.js';

const type = 'money-receipt';
const formFooter = (button) => `<p class="sheet-error" role="alert"></p><div class="sheet-buttons">
  <button class="button primary-button" type="submit">${button}</button></div>`;
const password = '<label class="field">File password<input type="password" name="password" minlength="12" required></label>';

const pickReceipt = `<label class="field">Take a photo<input name="photo" type="file" accept="image/*" capture="environment"></label>
  <label class="field">Or choose a photo or PDF<input name="file" type="file" accept="${Object.keys(extensions).join(',')}"></label>`;

export function linkedReceiptSheet(row, files, { legacy, canConnect, error } = {}) {
  openSheet('Receipt for ' + row.value.title, `<section class="sheet-section">
    ${files?.length ? `<ul class="feed-list">${files.map(({ id, name, url }) =>
      `<li><p>${safe(name)}</p>${url ? `<button class="button primary-button" data-act="receipt-preview" data-id="${safe(id)}">${t('Preview receipt')}</button>`
        : `<p class="field-help">${t('Bloom could not verify that this receipt is private in Drive.')}</p>`}
      <button class="button" data-act="receipt-unlink" data-id="${safe(id)}">${t('Unlink')}</button></li>`).join('')}</ul>`
      : files ? `<p class="sheet-copy">${t('No receipts linked yet.')}</p>` : ''}
    ${error ? `<p class="sheet-error" role="alert">${safe(error)}</p>` : ''}
    <div class="sheet-buttons">
      <button class="button" data-act="receipt-show-links">${t(legacy && !files ? 'View linked receipts' : 'Refresh receipts')}</button>
      ${canConnect && (legacy || error) ? '<button class="button" data-act="family-drive">Google Drive settings</button>' : ''}
    </div>
    <details class="disclosure receipt-attach" ${files?.length || error ? '' : 'open'}>
    <summary>${t('Attach a receipt')}</summary>
    <form id="receipt-drive-form" class="fields" data-id="${safe(row.id)}">
      <p class="sheet-copy">${t('Your receipt is stored in your private Google Drive.')}</p>
      ${pickReceipt}${formFooter(t('Upload to Drive'))}</form>
    <button class="text-link" data-act="receipt-use-encryption">${t('Make a password-protected copy')}</button>
    </details>
  </section>`);
}

function requireReceiptFile(file) {
  if (!file?.size || file.size > fileLimit || !Object.hasOwn(extensions, file.type)) {
    throw new Error('Choose a receipt photo or PDF up to 8 MB.');
  }
}

function receiptFilename(row) {
  const slug = row.value.title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32);
  return row.value.date + '-' + (slug || 'purchase') + '-receipt-' + crypto.randomUUID().slice(0, 8);
}

export function prepareDriveReceipt(row, file) {
  requireReceiptFile(file);
  return new File([file], receiptFilename(row) + '.' + extensions[file.type], { type: file.type });
}

export function receiptSheet(row) {
  openSheet(row ? 'Receipt for ' + row.value.title : 'Open encrypted receipt', row ?
    `<form id="receipt-export-form" class="fields" data-id="${safe(row.id)}">
      <p class="sheet-copy">Pick a receipt, encrypt it on this device, then download or share the encrypted file to Drive.</p>
      ${pickReceipt}
      ${password}${formFooter('Encrypt receipt')}</form>` :
    `<form id="receipt-open-form" class="fields"><label class="field">Encrypted receipt file
      <input name="file" type="file" accept=".json,.bloom-receipt" required></label>${password}${formFooter('Open receipt')}</form>`);
}

export async function encryptReceipt(row, file, passphrase) {
  requireReceiptFile(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pieces = [];
  for (let i = 0; i < bytes.length; i += 8192) pieces.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  const payload = { record: row.id, vendor: row.value.title, date: row.value.date, mime: file.type, bytes: btoa(pieces.join('')) };
  const name = receiptFilename(row) + '.bloom-receipt.json';
  return new File([await encryptPrivateFile(type, payload, passphrase)], name, { type: 'application/json' });
}

export async function decryptReceipt(file, passphrase) {
  if (!file?.size || file.size > 15_000_000) throw new Error('Choose a Bloom receipt file.');
  const item = await readPrivateFile(type, await file.text(), passphrase);
  if (!Object.hasOwn(extensions, item?.mime) || typeof item.bytes !== 'string' || item.bytes.length > 11_000_000
    || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || typeof item.vendor !== 'string') throw new Error('This file is not a valid Bloom receipt.');
  return { title: item.vendor, file: new File([Uint8Array.from(atob(item.bytes), (value) => value.charCodeAt(0))],
    item.date + '-receipt.' + extensions[item.mime], { type: item.mime }) };
}

export function receiptPreviewSheet(name, back) {
  openSheet('Receipt preview', `<div class="receipt-preview" data-receipt-preview>
    <p class="receipt-filename">${safe(name)}</p>
    <div class="receipt-preview-content" aria-label="Receipt document"></div>
    <p class="field-help receipt-preview-status" role="status">Loading receipt…</p>
    <div class="sheet-buttons">${back ? '<button class="button" data-act="receipt-preview-back">Back to receipts</button>' : ''}
      <button class="button" data-act="receipt-download" disabled>Download</button></div>
  </div>`);
  return dialog.querySelector('[data-receipt-preview]');
}

export async function renderReceiptPreview(preview, file) {
  const content = preview.querySelector('.receipt-preview-content');
  const status = preview.querySelector('.receipt-preview-status');
  const controller = new AbortController();
  const close = () => {
    observer.disconnect();
    controller.abort();
    dialog.removeEventListener('close', close);
  };
  const observer = new MutationObserver(() => { if (!preview.isConnected) close(); });
  observer.observe(dialog, { childList: true });
  dialog.addEventListener('close', close, { once: true });
  preview.querySelector('[data-act="receipt-download"]').disabled = false;
  try {
    if (file.type === 'application/pdf') {
      const { renderReceiptPdf } = await import('./receipt-pdf.js');
      if (!controller.signal.aborted) await renderReceiptPdf(content, file, status, controller.signal);
    } else {
      const url = URL.createObjectURL(file);
      controller.signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
      const image = new Image();
      image.alt = 'Receipt image';
      image.src = url;
      await image.decode();
      if (controller.signal.aborted) return;
      content.append(image);
      status.textContent = '';
    }
  } catch {
    if (!controller.signal.aborted) status.textContent = 'This file could not be displayed here. Use Download to open it on your phone.';
  }
}

export function receiptDownloadSheet(file, encrypted, title = '', drive = false) {
  const canShare = encrypted && navigator.canShare?.({ files: [file] });
  openSheet(encrypted ? 'Encrypted receipt ready' : 'Receipt for ' + title, `<p class="sheet-copy">${safe(file.name)}</p>
    ${encrypted ? '<p class="field-help">The file contents are encrypted. The filename includes the date and vendor.</p>' : ''}
    <div class="sheet-buttons"><button class="button" data-act="receipt-download">Download</button>
    ${drive && encrypted ? '<button class="button primary-button" data-act="save-receipt-drive" data-copy="Save to Drive">Save to Drive</button>' : ''}
    ${canShare ? '<button class="button" data-act="receipt-share">Share encrypted file</button>' : ''}</div>`);
}
