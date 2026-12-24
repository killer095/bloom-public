import { encryptPrivateFile, readPrivateFile } from './backup.js';

const cleanName = (value) => String(value).normalize('NFKC').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[-.]+/, '').slice(0, 120) || 'attachment';

export async function encryptAttachment(file, title, password, date) {
  if (!file?.size || file.size > 8_000_000) throw new Error('Choose a photo or file up to 8 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const data = typeof bytes.toBase64 === 'function' ? bytes.toBase64() : btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
  const encrypted = await encryptPrivateFile('family-attachment', { name: cleanName(file.name), data }, password);
  return new File([encrypted], date + '-' + cleanName(title || 'attachment') + '.bloom-attachment', { type: 'application/octet-stream' });
}

export async function decryptAttachment(file, password) {
  if (!file?.size || file.size > 15_000_000) throw new Error('Choose an encrypted Bloom attachment.');
  const payload = await readPrivateFile('family-attachment', await file.text(), password);
  if (typeof payload.name !== 'string' || typeof payload.data !== 'string' || payload.data.length > 10_700_000) {
    throw new Error('The encrypted attachment is invalid.');
  }
  return new File([Uint8Array.from(atob(payload.data), (char) => char.charCodeAt(0))], cleanName(payload.name),
    { type: 'application/octet-stream' });
}
