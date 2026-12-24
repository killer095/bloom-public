import { openSheet } from './dialogs.js';
import { safe } from './view.js';
import { read, update } from './db.js';
import { proofTypes } from './evidence-model.js';
export { preparePhoto, proofEntry } from './evidence-model.js';
import { t } from './i18n.js';
const queueKey = (key) => 'task-proof:' + key;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function proofKey(workspace, create = false) {
  const id = 'task-proof-key:' + workspace;
  const existing = await read(id);
  if (existing || !create) return existing;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return update(id, (previous) => previous ?? key);
}

function proofCipher(workspace, occurrence, id, iv) {
  return { name: 'AES-GCM', iv, additionalData: encoder.encode(JSON.stringify([workspace, occurrence, id])) };
}

async function sealProof(workspace, entry) {
  const { file, ...metadata } = entry;
  const description = encoder.encode(JSON.stringify({ ...metadata,
    ...(file ? { fileName: file.name, fileType: file.type } : {}) }));
  const media = file ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array();
  const bytes = new Uint8Array(4 + description.length + media.length);
  new DataView(bytes.buffer).setUint32(0, description.length);
  bytes.set(description, 4);
  bytes.set(media, 4 + description.length);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const data = await crypto.subtle.encrypt(proofCipher(workspace, entry.occurrence, entry.id, iv), await proofKey(workspace, true), bytes);
    return { id: entry.id, iv, data };
  } finally {
    bytes.fill(0);
    description.fill(0);
    media.fill(0);
  }
}

async function openProof(workspace, occurrence, record, key) {
  const bytes = new Uint8Array(await crypto.subtle.decrypt(proofCipher(workspace, occurrence, record.id, record.iv), key, record.data));
  try {
    const length = new DataView(bytes.buffer).getUint32(0);
    if (length > bytes.length - 4) throw new Error('Invalid queued evidence.');
    const { fileName, fileType, ...entry } = JSON.parse(decoder.decode(bytes.subarray(4, 4 + length)));
    if (entry.id !== record.id || entry.occurrence !== occurrence) throw new Error('Invalid queued evidence.');
    return { ...entry, ...(fileType ? { file: new File([bytes.subarray(4 + length)], fileName, { type: fileType }) } : {}) };
  } finally { bytes.fill(0); }
}

export async function proofQueue(key) {
  const queued = (await read(queueKey(key))) ?? {};
  if (!Object.keys(queued).length) return {};
  const keyMaterial = await proofKey(key);
  if (!keyMaterial) throw new Error('The pending evidence key is unavailable.');
  return Object.fromEntries(await Promise.all(Object.entries(queued).map(async ([id, value]) =>
    [id, await openProof(key, id, value, keyMaterial)])));
}

export async function enqueueProof(key, entry) {
  const sealed = await sealProof(key, entry);
  await update(queueKey(key), (previous) => {
    const queue = previous ?? {};
    if (Object.hasOwn(queue, entry.occurrence)) throw new Error('Evidence is already queued for this task.');
    if (Object.keys(queue).length >= 20 || Object.values(queue).reduce((sum,item) => sum + item.data.byteLength, 0)
        + sealed.data.byteLength > 36_000_000) {
      throw new Error('Sync pending evidence to free space on this phone.');
    }
    return { ...queue, [entry.occurrence]: sealed };
  });
}

export async function removeProof(key, occurrence, id) {
  await update(queueKey(key), (previous) => {
    const queue = previous ?? {};
    if (queue[occurrence]?.id === id) delete queue[occurrence];
    return Object.keys(queue).length ? queue : undefined;
  });
}

export function evidenceSheet(row, date, person, slot, occurrence, queued) {
  const { evidence, evidenceGps } = row.value;
  const gps = evidence === 'gps' || evidenceGps;
  if (queued) {
    openSheet('Completion evidence', `<p class="sheet-copy">Evidence is saved on this phone and waiting to upload. Bloom will mark the task done after it is linked.</p>
      <div class="sheet-buttons"><button class="button danger" data-act="proof-cancel" data-occurrence="${safe(occurrence)}" data-id="${safe(queued.id)}">Discard pending evidence</button>
      <button class="button primary-button" data-act="proof-retry">Retry upload</button></div>`);
    return;
  }
  openSheet('Complete ' + row.value.title, `
    <form id="task-proof-form" class="fields" data-id="${safe(row.id)}" data-date="${safe(date)}" data-person="${safe(person)}"
      data-slot="${safe(slot)}" data-occurrence="${safe(occurrence)}">
      ${evidence !== 'gps' ? `<label class="field">Required ${proofTypes[evidence].toLowerCase()}
        <input type="file" name="file" accept="${evidence === 'photo' ? 'image/*' : 'video/*'}" capture="environment" required></label>
        <p class="field-help">${evidence === 'photo' ? 'Choose a photo up to 5 MB.' : 'Choose a short video up to 12 MB.'}</p>` : ''}
      ${gps ? '<button class="button" type="button" data-act="proof-location">Capture current location</button><p class="field-help" data-proof-location role="status">Permission is needed to save the capture location and accuracy.</p>' : ''}
      <p class="field-help">${t('Bloom records when you submit this evidence, not when a chosen photo was taken. Photo location and camera details are removed before upload.')}</p>
      <p class="sheet-error" role="alert"></p><div class="sheet-buttons"><button class="button primary-button" type="submit">Save evidence</button></div>
    </form>`);
}

export function currentProofLocation() {
  return new Promise((resolve,reject) => {
    if (!navigator.geolocation) return reject(new Error('Location is unavailable on this device.'));
    navigator.geolocation.getCurrentPosition(resolve, () => reject(new Error('Allow location access and try again.')), {
      enableHighAccuracy: true, timeout: 15_000, maximumAge: 0,
    });
  });
}

export function evidenceListSheet(task, records) {
  openSheet('Completion evidence', `<p class="sheet-copy">${safe(task.value.title)}</p>
    ${records.length ? `<ul class="feed-list">${records.map((proof) => `<li>
      <div><strong>${safe(t('Submitted'))} ${safe(new Date(proof.capturedAt).toLocaleString())}</strong>
      ${proof.latitude != null ? `<p>GPS ${safe(proof.latitude)}, ${safe(proof.longitude)} · accuracy ${safe(proof.accuracy)} m</p>` : ''}
      <p>Received ${safe(new Date(proof.receivedAt).toLocaleString())}</p></div>
      ${proof.mediaType ? `<button class="button" data-act="proof-preview" data-id="${safe(proof.id)}" data-task="${safe(task.id)}">View file</button>` : ''}</li>`).join('')}</ul>` :
      '<p class="sheet-copy">No shared evidence has been recorded for this task.</p>'}`);
}

export function showProofFile(file, title = 'Evidence preview') {
  const url = URL.createObjectURL(file);
  openSheet(title, '<div id="proof-preview"></div>');
  const media = document.createElement(file.type.startsWith('video/') ? 'video' : 'img');
  media.src = url;
  media.alt = title === 'Evidence preview' ? 'Task completion photo' : title;
  if (media instanceof HTMLVideoElement) media.controls = true;
  media.className = 'evidence-preview';
  document.querySelector('#proof-preview').append(media);
  const watch = new MutationObserver(() => {
    if (media.isConnected && media.closest('dialog')?.open) return;
    URL.revokeObjectURL(url);
    watch.disconnect();
  });
  watch.observe(document.querySelector('#sheet'), { attributes: true, childList: true, subtree: true });
}
