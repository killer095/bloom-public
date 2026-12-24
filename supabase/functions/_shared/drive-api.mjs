export const driveScope = 'https://www.googleapis.com/auth/drive.file';
const folderMime = 'application/vnd.google-apps.folder';
const fileId = /^[A-Za-z0-9_-]{8,150}$/;
export const receiptExtensions = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'image/heic': 'heic', 'image/heif': 'heif' };
export const receiptFileLimit = 8_000_000;
const encryptedName = /\.bloom-(?:attachment|review|receipt|report)(?:\.json)?$/;
const folderNames = { receipts: 'Receipts', attachments: 'Attachments', reports: 'Reports' };
async function request(token, url, options = {}) {
  const response = await fetch(url, { ...options, headers: { ...options.headers, Authorization: 'Bearer ' + token } });
  if (response.status === 401) throw new Error('Google Drive access expired. Reconnect and try again.');
  if (response.status === 403 || response.status === 404) throw new Error('Open Drive using the Google account that connected this family folder.');
  if (!response.ok) throw new Error('Google Drive could not finish the request.');
  return response;
}

const endpoint = 'https://www.googleapis.com/drive/v3/files';
const apiId = (id) => {
  if (!fileId.test(id ?? '')) throw new Error('Invalid Drive file.');
  return id;
};
const readMeta = async (token, id) => (await request(token, endpoint + '/' + apiId(id) +
  '?fields=id,name,parents,mimeType,trashed,appProperties,ownedByMe,size')).json();

export async function verifyDriveRoot(token, root, family) {
  const file = await readMeta(token, root);
  if (file.trashed || file.mimeType !== folderMime || !file.ownedByMe || file.appProperties?.bloomFamily !== family) {
    throw new Error('Use the Google account that owns this family’s Bloom folder.');
  }
  if (!await hasPrivatePermissions(token, root)) throw new Error('Use a Drive folder shared only with specific people.');
}

async function createFolder(token, name, parent, family) {
  return (await request(token, endpoint + '?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: folderMime, ...(parent ? { parents: [apiId(parent)] } : { appProperties: { bloomFamily: family } }) })
  })).json();
}

async function list(token, filters) {
  const query = new URLSearchParams({ q: "trashed = false and " + filters, pageSize: '100', orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,size,modifiedTime)' });
  return (await (await request(token, endpoint + '?' + query)).json()).files ?? [];
}

export async function ensureDriveRoot(token, family, dev = false) {
  if (!fileId.test(family ?? '')) throw new Error('A family workspace is required.');
  const matching = await list(token, "mimeType = '" + folderMime + "' and appProperties has { key='bloomFamily' and value='" + family + "' }");
  return matching[0]?.id ?? (await createFolder(token, dev ? 'Bloom (Dev)' : 'Bloom', null, family)).id;
}

async function getSubfolder(token, root, category, create = false) {
  apiId(root);
  if (!Object.hasOwn(folderNames, category)) throw new Error('Choose a Bloom folder.');
  const metadata = await readMeta(token, root);
  if (metadata.trashed || metadata.mimeType !== folderMime) throw new Error('The Bloom folder is unavailable.');
  const name = folderNames[category];
  const folders = await list(token, "'" + root + "' in parents and mimeType = '" + folderMime + "' and name = '" + name + "'");
  return folders[0]?.id ?? (create ? (await createFolder(token, name, root)).id : null);
}

const uploadEndpoint = 'https://www.googleapis.com/upload/drive/v3/files';
const uploadFields = '&fields=id,name,mimeType,size';

async function uploadFile(token, parent, file, mimeType, appProperties) {
  const metadata = JSON.stringify({ name: file.name, parents: [parent], mimeType, ...(appProperties ? { appProperties } : {}) });
  if (file.size > 5_000_000) {
    const session = await request(token, uploadEndpoint + '?uploadType=resumable' + uploadFields, {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(file.size) }, body: metadata,
    });
    const location = session.headers.get('Location') ?? '';
    const url = URL.canParse(location) ? new URL(location) : null;
    if (!url || url.origin + url.pathname !== uploadEndpoint || !url.searchParams.has('upload_id')) {
      throw new Error('Google Drive could not start the upload.');
    }
    return (await request(token, url.href, {
      method: 'PUT', redirect: 'error', headers: { 'Content-Type': mimeType }, body: file,
    })).json();
  }
  const boundary = 'bloom-' + crypto.randomUUID();
  const body = new Blob(['--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + metadata + '\r\n',
    '--' + boundary + '\r\nContent-Type: ' + mimeType + '\r\n\r\n', file, '\r\n--' + boundary + '--\r\n']);
  return (await request(token, uploadEndpoint + '?uploadType=multipart' + uploadFields,
    { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body })).json();
}

export async function uploadDriveFile(token, folder, category, file) {
  if (!file?.name || file.size > 15_000_000 || !encryptedName.test(file.name)) {
    throw new Error('Choose an encrypted Bloom file up to 15 MB.');
  }
  const parent = await getSubfolder(token, folder, category, true);
  await uploadFile(token, parent, file, 'application/octet-stream');
}

async function hasPrivatePermissions(token, id) {
  const { permissions, nextPageToken } = await (await request(token,
    endpoint + '/' + apiId(id) + '/permissions?fields=permissions(type),nextPageToken&pageSize=100&supportsAllDrives=true')).json();
  return !nextPageToken && Array.isArray(permissions) && permissions.length > 0 && permissions.every(({ type }) => type === 'user');
}

async function privateReceiptFolder(token, root, create = false) {
  if (!await hasPrivatePermissions(token, root)) throw new Error('Use a Drive folder shared only with specific people.');
  const parent = await getSubfolder(token, root, 'receipts', create);
  if (parent && !await hasPrivatePermissions(token, parent)) {
    throw new Error('Use a Receipts folder shared only with specific people.');
  }
  return parent;
}

function receiptRecordFilter(id) {
  if (!/^[a-zA-Z0-9-]{1,112}$/.test(id ?? '')) throw new Error('Choose a valid expense.');
  return "appProperties has { key='bloomReceipt' and value='" + id + "' }";
}

async function linkedReceipts(token, parent, record) {
  const files = await list(token, "'" + apiId(parent) + "' in parents and " + receiptRecordFilter(record));
  return files.filter(({ mimeType, size }) => Object.hasOwn(receiptExtensions, mimeType)
    && Number(size) > 0 && Number(size) <= receiptFileLimit);
}

function receiptLink(id) {
  return 'https://drive.google.com/file/d/' + apiId(id) + '/view';
}

export async function uploadDriveReceipt(token, folder, record, file) {
  receiptRecordFilter(record);
  if (!file?.name || !file.size || file.size > receiptFileLimit || !Object.hasOwn(receiptExtensions, file.type)) {
    throw new Error('Choose a receipt photo or PDF up to 8 MB.');
  }
  const parent = await privateReceiptFolder(token, folder, true);
  const saved = await uploadFile(token, parent, file, file.type, { bloomReceipt: record });
  apiId(saved.id);
  const verified = await hasPrivatePermissions(token, saved.id).catch(() => false);
  return { id: saved.id, name: saved.name ?? file.name, url: verified ? receiptLink(saved.id) : '' };
}

export async function driveReceipts(token, folder, record) {
  receiptRecordFilter(record);
  const parent = await privateReceiptFolder(token, folder);
  if (!parent) return [];
  const files = await linkedReceipts(token, parent, record);
  const result = [];
  for (const { id, name } of files) {
    const url = await hasPrivatePermissions(token, id) ? receiptLink(id) : '';
    result.push({ id, name, url });
  }
  return result;
}

export async function unlinkDriveReceipt(token, folder, record, id) {
  apiId(id);
  const parent = await privateReceiptFolder(token, folder);
  if (!parent || !(await linkedReceipts(token, parent, record)).some((file) => file.id === id)) {
    throw new Error('This receipt is unavailable for this expense.');
  }
  await request(token, endpoint + '/' + id + '?fields=id', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appProperties: { bloomReceipt: null } }),
  });
}

export async function readDriveReceipt(token, folder, record, id) {
  const parent = await privateReceiptFolder(token, folder);
  const metadata = parent && (await linkedReceipts(token, parent, record)).find((file) => file.id === apiId(id));
  if (!metadata || !await hasPrivatePermissions(token, id)) throw new Error('This private receipt is unavailable for this expense.');
  const response = await request(token, endpoint + '/' + apiId(id) + '?alt=media&supportsAllDrives=true', { cache: 'no-store' });
  const blob = await response.blob();
  if (!blob.size || blob.size > receiptFileLimit || blob.size !== Number(metadata.size)) {
    throw new Error('The receipt changed while it was loading. Refresh the receipt list and try again.');
  }
  return new File([blob], metadata.name, { type: metadata.mimeType });
}

export const evidenceExtensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'image/heic': 'heic', 'image/heif': 'heif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };
const proofPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function validateEvidenceMedia(requirement, file) {
  if (!file?.size || !Object.hasOwn(evidenceExtensions, file.type) ||
    !['photo', 'video'].includes(requirement) || !file.type.startsWith(requirement === 'photo' ? 'image/' : 'video/') ||
    file.size > (requirement === 'photo' ? 5_000_000 : 12_000_000)) {
    throw new Error('Choose a supported photo up to 5 MB or video up to 12 MB.');
  }
  const b = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const ascii = (start, end) => String.fromCharCode(...b.slice(start, end));
  const iso = ascii(4, 8) === 'ftyp';
  const heif = iso && /heic|heix|hevc|hevx|mif1|msf1/.test(ascii(8, b.length));
  const valid = ({
    'image/jpeg': b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    'image/png': [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => b[i] === v),
    'image/webp': ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP',
    'image/heic': heif, 'image/heif': heif,
    'video/mp4': iso && !heif, 'video/quicktime': iso && !heif,
    'video/webm': [0x1a, 0x45, 0xdf, 0xa3].every((v, i) => b[i] === v),
  })[file.type];
  if (!valid) throw new Error('Choose a valid photo or video file.');
  if (requirement === 'photo') {
    if (file.type === 'image/heic' || file.type === 'image/heif') {
      throw new Error('Update Bloom and choose the photo again. Bloom converts photos to JPEG before upload.');
    }
    if (embeddedImageMetadata(new Uint8Array(await file.arrayBuffer()), file.type)) {
      throw new Error('This photo still carries location or device details. Update Bloom and choose the photo again.');
    }
  }
}

// True when a JPEG, PNG or WebP carries EXIF, XMP, IPTC or text metadata (where GPS and device details live).
export function embeddedImageMetadata(bytes, type) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (start) => String.fromCharCode(...bytes.subarray(start, start + 4));
  if (type === 'image/jpeg') {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) return true;
      const marker = bytes[offset + 1];
      if (marker === 0xff) { offset++; continue; }
      if (marker === 0xd9 || marker === 0xda) return false;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
      if (marker === 0xe1 || marker === 0xed) return true;
      const length = view.getUint16(offset + 2);
      if (length < 2) return true;
      offset += 2 + length;
    }
    return false;
  }
  if (type === 'image/png') {
    let offset = 8;
    while (offset + 8 <= bytes.length) {
      const length = view.getUint32(offset);
      const chunk = tag(offset + 4);
      if (['eXIf', 'iTXt', 'tEXt', 'zTXt'].includes(chunk)) return true;
      if (chunk === 'IEND') return false;
      offset += 12 + length;
    }
    return false;
  }
  if (type === 'image/webp') {
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const chunk = tag(offset);
      if (chunk === 'EXIF' || chunk === 'XMP ') return true;
      const size = view.getUint32(offset + 4, true);
      offset += 8 + size + (size % 2);
    }
    return false;
  }
  return true;
}

async function ownerOnly(token, id) {
  const { permissions, nextPageToken } = await (await request(token, endpoint + '/' + apiId(id) +
    '/permissions?fields=permissions(type,role),nextPageToken&pageSize=100&supportsAllDrives=true')).json();
  return !nextPageToken && Array.isArray(permissions) && permissions.length === 1 &&
    permissions[0].type === 'user' && permissions[0].role === 'owner';
}

// Task evidence and item references share one private-upload path; each keeps its own folder and Drive tags.
const mediaStores = {
  evidence: { folder: 'Task evidence', key: 'bloomProof', hash: 'bloomProofHash', prefix: 'evidence-', label: 'evidence' },
  reference: { folder: 'Item references', key: 'bloomRef', hash: 'bloomRefHash', prefix: 'reference-', label: 'reference' },
};

async function mediaFolder(token, root, store, create = false) {
  apiId(root);
  const message = 'Use a Drive folder that only its Google account owner can access for task ' + store.label + '.';
  if (!await ownerOnly(token, root)) throw new Error(message);
  const folders = await list(token, "'" + root + "' in parents and mimeType = '" + folderMime + "' and name = '" + store.folder + "'");
  const id = folders[0]?.id ?? (create ? (await createFolder(token, store.folder, root)).id : null);
  if (id && !await ownerOnly(token, id)) throw new Error(message);
  return id;
}

async function uploadPrivateMedia(store, token, root, proof, requirement, file) {
  if (!proofPattern.test(proof ?? '')) throw new Error('Choose a valid ' + store.label + ' reference.');
  await validateEvidenceMedia(requirement, file);
  const folder = await mediaFolder(token, root, store, true);
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), b => b.toString(16).padStart(2, '0')).join('');
  const matching = await list(token, "'" + apiId(folder) + "' in parents and appProperties has { key='" + store.key + "' and value='" + proof + "' }");
  if (matching.length) {
    const candidate = matching[0];
    const metadata = await readMeta(token, candidate.id);
    if (candidate.mimeType !== file.type || Number(candidate.size) !== file.size || metadata.appProperties?.[store.hash] !== digest || !await ownerOnly(token, candidate.id)) {
      throw new Error('This ' + store.label + ' reference already has a different file.');
    }
    return candidate.id;
  }
  const renamed = new File([file], store.prefix + proof + '.' + evidenceExtensions[file.type], { type: file.type });
  const result = await uploadFile(token, folder, renamed, renamed.type, { [store.key]: proof, [store.hash]: digest });
  if (!await ownerOnly(token, result.id)) throw new Error('Use a private, owner-only Drive folder for ' + store.label + '.');
  return result.id;
}

async function readPrivateMedia(store, token, root, proof, id, mediaType, size) {
  if (!proofPattern.test(proof ?? '') || !Object.hasOwn(evidenceExtensions, mediaType)) throw new Error('This ' + store.label + ' is unavailable.');
  const folder = await mediaFolder(token, root, store);
  const metadata = folder && await readMeta(token, id);
  if (!metadata || metadata.trashed || !metadata.parents?.includes(folder) || metadata.appProperties?.[store.key] !== proof ||
    metadata.mimeType !== mediaType || Number(metadata.size) !== size || !await ownerOnly(token, id)) {
    throw new Error('This private task ' + store.label + ' is unavailable.');
  }
  const response = await request(token, endpoint + '/' + apiId(id) + '?alt=media', { cache: 'no-store' });
  const blob = await response.blob();
  if (blob.size !== size) throw new Error('This ' + store.label + ' changed. Try again.');
  const file = new File([blob], store.prefix + proof + '.' + evidenceExtensions[mediaType], { type: mediaType });
  await validateEvidenceMedia(mediaType.startsWith('image/') ? 'photo' : 'video', file);
  return file;
}

export const uploadTaskEvidence = (...args) => uploadPrivateMedia(mediaStores.evidence, ...args);
export const readTaskEvidence = (...args) => readPrivateMedia(mediaStores.evidence, ...args);
export const uploadItemReference = (...args) => uploadPrivateMedia(mediaStores.reference, ...args);
export const readItemReference = (...args) => readPrivateMedia(mediaStores.reference, ...args);

export async function driveFiles(token, folder, category) {
  const parent = await getSubfolder(token, folder, category);
  if (!parent) return [];
  return (await list(token, "'" + apiId(parent) + "' in parents")).filter(({ name, size }) =>
    encryptedName.test(name) && Number(size) > 0 && Number(size) <= 15_000_000);
}

export async function openDriveFile(token, folder, category, id) {
  const parent = await getSubfolder(token, folder, category);
  if (!parent) throw new Error('This file is outside the Bloom folder.');
  const metadata = (await list(token, "'" + apiId(parent) + "' in parents")).find((file) => file.id === id);
  if (!metadata || !encryptedName.test(metadata.name) || !(Number(metadata.size) > 0 && Number(metadata.size) <= 15_000_000)) {
    throw new Error('The encrypted file is unavailable.');
  }
  const blob = await (await request(token, endpoint + '/' + apiId(id) + '?alt=media')).blob();
  return new File([blob], metadata.name, { type: 'application/octet-stream' });
}
