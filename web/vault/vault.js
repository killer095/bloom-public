import { createVault, generateVaultPassword, maxBackupSize, openVault, seal, validateEnvelope } from './crypto.js';
import { readVault, VaultChanged, writeVault } from './storage.js';

const byId = (id) => document.getElementById(id);
const setup = byId('setup');
const locked = byId('locked');
const unlocked = byId('unlocked');
const status = byId('status');
const error = byId('error');
const list = byId('entries');
const lockButton = byId('lock');
const shareButton = byId('share');
const entryDialog = byId('entry');
const entryForm = byId('entry-form');
const revealEdit = byId('toggle-edit');
const editPassword = entryForm.elements.password;
const changeDialog = byId('change-dialog');
const deleteDialog = byId('delete-dialog');
const forms = [...document.forms];
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('bloom-vault') : null;
const idleMs = 5 * 60_000;
let envelope;
let session;
let editing;
let deleting;
let generation = 0;
let timer;
let expires;
let busy = false;

const shareType = 'text/plain';
const shareExtension = '.bloom-vault.txt';
const canShareBackup = Boolean(navigator.share && navigator.canShare?.({
  files: [new File(['{}'], 'bloom' + shareExtension, { type: shareType })],
}));
shareButton.hidden = byId('share-help').hidden = !canShareBackup;
byId('download-help').hidden = canShareBackup;

function render() {
  setup.hidden = envelope !== null || Boolean(session);
  locked.hidden = !envelope || Boolean(session);
  unlocked.hidden = lockButton.hidden = !session;
  if (session) {
    list.replaceChildren(...session.entries.map(entryRow));
    byId('empty').hidden = Boolean(session.entries.length);
  }
}

function clearEditor() {
  editing = undefined;
  entryForm.reset();
  editPassword.type = 'password';
  revealEdit.textContent = 'Show password';
}

function lock(message = '') {
  generation++;
  session = undefined;
  clearTimeout(timer);
  list.replaceChildren();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  for (const form of forms) form.reset();
  clearEditor();
  deleting = undefined;
  byId('delete-label').textContent = '';
  byId('settings').open = false;
  setup.querySelector('details').open = false;
  error.textContent = '';
  status.textContent = message;
  render();
}

function active() {
  if (session && (document.hidden || Date.now() >= expires)) lock('Vault locked.');
  return session;
}

function renew() {
  if (!active()) return;
  expires = Date.now() + idleMs;
  clearTimeout(timer);
  timer = setTimeout(() => lock('Vault locked.'), idleMs);
}

function enter(key, entries, generationAtStart) {
  if (generationAtStart !== generation || document.hidden) {
    render();
    return;
  }
  expires = Date.now() + idleMs;
  session = { key, entries };
  renew();
  render();
}

async function withAction(form, action) {
  if (busy) return;
  busy = true;
  const start = generation;
  const submit = form.querySelector('[type=submit]');
  const target = form.closest('dialog')?.querySelector('.dialog-message') ?? error;
  target.textContent = '';
  status.textContent = '';
  submit.disabled = true;
  try {
    await action(start);
  } catch (problem) {
    if (problem instanceof VaultChanged) {
      await refresh('The vault changed in another tab. Unlock again.');
    } else if (start === generation) {
      target.textContent = problem instanceof UserError ? problem.message : 'Bloom could not save or open the vault. Try again.';
    }
  } finally {
    submit.disabled = false;
    busy = false;
  }
}

class UserError extends Error {}

async function refresh(message = '') {
  lock(message);
  try {
    envelope = await readVault();
    if (envelope) validateEnvelope(envelope);
    render();
  } catch {
    envelope = undefined;
    render();
    error.textContent = 'The saved vault could not be opened in this browser. Keep any encrypted backups safe.';
  }
}

function bindForm(id, action) {
  const form = byId(id);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void withAction(form, (start) => action(form, start));
  });
}

function passwordFields(form) {
  const password = form.elements.passphrase.value;
  const confirm = form.elements.confirm?.value;
  form.elements.passphrase.value = '';
  if (form.elements.confirm) {
    showPassphrase(form, false);
    form.elements.confirm.value = '';
    if (password !== confirm) throw new UserError('The vault passwords must match.');
    if (password.length < 16 || !password.trim()) throw new UserError('Enter a vault password of at least 16 characters.');
  }
  return password;
}

function showPassphrase(form, visible) {
  form.elements.passphrase.type = visible ? 'text' : 'password';
  form.querySelector('[data-show-passphrase]').textContent = visible ? 'Hide vault password' : 'Show vault password';
}

for (const form of [byId('create-form'), byId('change-form')]) {
  form.querySelector('[data-generate]').addEventListener('click', () => {
    if (busy) return;
    const password = generateVaultPassword();
    form.elements.passphrase.value = password;
    form.elements.confirm.value = password;
    showPassphrase(form, true);
    form.elements.passphrase.focus();
    form.elements.passphrase.select();
  });
  form.querySelector('[data-show-passphrase]').addEventListener('click', () => {
    showPassphrase(form, form.elements.passphrase.type === 'password');
  });
  form.addEventListener('reset', () => showPassphrase(form, false));
}

async function open(encrypted, password) {
  try {
    return await openVault(encrypted, password);
  } catch {
    throw new UserError('The password is incorrect or the vault file is damaged.');
  }
}

async function persist(next, previous) {
  await writeVault(next, previous);
  envelope = next;
  channel?.postMessage('updated');
}

bindForm('create-form', async (form, start) => {
  const next = await createVault(passwordFields(form));
  if (start !== generation) return;
  await persist(next.envelope, null);
  enter(next.key, [], start);
});

bindForm('unlock-form', async (form, start) => {
  const password = passwordFields(form);
  const current = await readVault();
  if (!current) throw new VaultChanged();
  const result = await open(current, password);
  const latest = await readVault();
  if (start !== generation) return;
  if (latest?.iv !== current.iv) throw new VaultChanged();
  envelope = current;
  enter(result.key, result.entries, start);
});

bindForm('restore-form', async (form, start) => {
  const password = passwordFields(form);
  const file = form.elements.backup.files[0];
  form.reset();
  if (!file || file.size > maxBackupSize) throw new UserError('Choose a valid Bloom Vault backup file.');
  let backup;
  try { backup = validateEnvelope(JSON.parse(await file.text())); }
  catch { throw new UserError('This file is not a supported Bloom Vault backup.'); }
  const result = await open(backup, password);
  if (start !== generation) return;
  // Restore with a fresh salt and key before this copy starts writing its own history.
  const next = await createVault(password, result.entries);
  if (start !== generation) return;
  await persist(next.envelope, null);
  enter(next.key, result.entries, start);
});

async function saveEntries(entries, start) {
  const current = active();
  if (!current) return false;
  const previous = envelope;
  const next = await seal(entries, current.key, previous.salt);
  if (start !== generation || !active()) return false;
  await persist(next, previous);
  if (start !== generation || !active()) return false;
  current.entries = entries;
  return true;
}

function entryRow(item) {
  const row = byId('entry-template').content.firstElementChild.cloneNode(true);
  const select = (part) => row.querySelector('[data-' + part + ']');
  const reveal = select('reveal');
  const password = select('password');
  function show(value) {
    password.textContent = value ? item.password : '';
    password.hidden = !value;
    reveal.textContent = value ? 'Hide password' : 'Show password';
    reveal.setAttribute('aria-pressed', String(value));
  }
  select('label').textContent = item.label;
  select('username').textContent = item.username;
  select('username').hidden = !item.username;
  select('note').textContent = item.note;
  select('note').hidden = !item.note;
  const details = row.querySelector('details');
  details.addEventListener('toggle', () => { if (!details.open) show(false); });
  reveal.addEventListener('click', () => { if (active()) show(password.hidden); });
  select('copy').addEventListener('click', async () => {
    if (!active()) return;
    const start = generation;
    error.textContent = '';
    try {
      await navigator.clipboard.writeText(item.password);
      if (start === generation) status.textContent = 'Password copied. Your device may retain it in clipboard history.';
    } catch {
      if (start === generation) error.textContent = 'Copy is unavailable. Use Show password to view it.';
    }
  });
  select('edit').addEventListener('click', () => edit(item));
  select('delete').addEventListener('click', () => {
    if (!active() || busy) return;
    deleting = item.id;
    byId('delete-label').textContent = item.label;
    deleteDialog.showModal();
  });
  return row;
}

function edit(item) {
  if (!active() || busy) return;
  editing = item?.id;
  byId('entry-heading').textContent = editing ? 'Edit password' : 'Add password';
  for (const field of ['label', 'username', 'password', 'note']) {
    entryForm.elements[field].value = item?.[field] ?? '';
  }
  entryDialog.showModal();
}

bindForm('entry-form', async (form, start) => {
  const current = active();
  if (!current) return;
  const field = (name) => form.elements[name].value;
  const item = { id: editing ?? crypto.randomUUID(), label: field('label').trim(),
    username: field('username'), password: field('password'), note: field('note') };
  if (!item.label) throw new UserError('Enter a label for the password.');
  if (!editing && current.entries.length >= 500) throw new UserError('The vault can hold up to 500 passwords.');
  const entries = editing ? current.entries.map((entry) => entry.id === editing ? item : entry) : [...current.entries, item];
  if (await saveEntries(entries, start)) {
    entryDialog.close();
    clearEditor();
    render();
    status.textContent = 'Password saved.';
    byId('add').focus();
  }
});

bindForm('delete-form', async (form, start) => {
  const current = active();
  if (current && await saveEntries(current.entries.filter((item) => item.id !== deleting), start)) {
    deleteDialog.close();
    render();
    status.textContent = 'Password deleted.';
    byId('add').focus();
  }
});

bindForm('change-form', async (form, start) => {
  const current = active();
  if (!current) return;
  const previous = envelope;
  const oldPassword = form.elements.current.value;
  form.elements.current.value = '';
  const newPassword = passwordFields(form);
  if (oldPassword === newPassword) throw new UserError('Choose a different vault password.');
  await open(previous, oldPassword);
  if (start !== generation || !active()) return;
  const next = await createVault(newPassword, current.entries);
  if (start !== generation || !active()) return;
  await persist(next.envelope, previous);
  lock('Vault password changed. Unlock with the new password and save a fresh backup.');
});

function backupFile(shareable = false) {
  const date = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
  const extension = shareable ? shareExtension : '.bloom-vault';
  const type = shareable ? shareType : 'application/octet-stream';
  return new File([JSON.stringify(envelope)], 'bloom-' + date + 'Z' + extension, { type });
}

byId('export').addEventListener('click', () => {
  if (!active() || busy) return;
  const file = backupFile();
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
shareButton.addEventListener('click', async () => {
  if (!active() || busy) return;
  const start = generation;
  try {
    await navigator.share({ files: [backupFile(true)] });
    if (start === generation) status.textContent = 'Check that the encrypted backup is in your private Drive folder.';
  } catch (problem) {
    if (start === generation && problem.name !== 'AbortError') {
      error.textContent = 'Use Download encrypted backup, then upload the file in Google Drive.';
    }
  }
});
byId('change').addEventListener('click', () => { if (active() && !busy) changeDialog.showModal(); });
byId('add').addEventListener('click', () => edit());
revealEdit.addEventListener('click', () => {
  if (!active()) return;
  editPassword.type = editPassword.type === 'password' ? 'text' : 'password';
  revealEdit.textContent = editPassword.type === 'password' ? 'Show password' : 'Hide password';
});

for (const dialog of [entryDialog, changeDialog, deleteDialog]) {
  const message = document.createElement('p');
  message.role = 'alert';
  message.className = 'error dialog-message';
  dialog.append(message);
  dialog.querySelector('[data-close]').addEventListener('click', () => { if (!busy) dialog.close(); });
  dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    dialog.querySelector('form').reset();
    message.textContent = '';
    if (dialog === entryDialog) clearEditor();
    if (dialog === deleteDialog) {
      deleting = undefined;
      byId('delete-label').textContent = '';
    }
  });
}
lockButton.addEventListener('click', () => {
  lock('Vault locked.');
  byId('unlock-form').closest('section').querySelector('h2').focus();
});
for (const event of ['pointerdown', 'keydown']) document.addEventListener(event, renew);
document.addEventListener('visibilitychange', () => { if (document.hidden) lock(); });
document.addEventListener('freeze', () => lock());
window.addEventListener('pagehide', () => lock());
channel?.addEventListener('message', () => { void refresh('The vault changed in another tab.'); });

if (globalThis.isSecureContext && globalThis.crypto?.subtle && globalThis.indexedDB) {
  void refresh();
} else {
  error.textContent = 'Open the vault in a current browser over a secure connection.';
}
