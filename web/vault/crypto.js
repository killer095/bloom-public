const format = 'bloom-password-vault';
const version = 1;
const rounds = 600_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const maxCiphertext = 2 * 1024 * 1024;
export const maxBackupSize = Math.ceil(maxCiphertext / 3) * 4 + 1024;

function encode(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

export function generateVaultPassword() {
  return encode(crypto.getRandomValues(new Uint8Array(18))).replaceAll('+', '-').replaceAll('/', '_');
}

function decode(value, min, max = min) {
  if (typeof value !== 'string' || value.length > Math.ceil(max / 3) * 4) {
    throw new Error('Invalid encrypted vault');
  }
  const bytes = Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  if (bytes.length < min || bytes.length > max || encode(bytes) !== value) {
    throw new Error('Invalid encrypted vault');
  }
  return bytes;
}

export function validateEnvelope(value) {
  if (value?.format !== format || value.version !== version || value.rounds !== rounds ||
      Object.keys(value).length !== 6) throw new Error('Unsupported vault file');
  decode(value.salt, 32);
  decode(value.iv, 12);
  decode(value.ciphertext, 16, maxCiphertext);
  return value;
}

function validateEntries(entries) {
  if (!Array.isArray(entries) || entries.length > 500) throw new Error('Invalid vault entries');
  const ids = new Set();
  for (const entry of entries) {
    if (!entry || Object.keys(entry).length !== 5 || typeof entry.id !== 'string' ||
      !/^[\da-f-]{36}$/.test(entry.id) || ids.has(entry.id) ||
      typeof entry.label !== 'string' || !entry.label.trim() || entry.label.length > 120 ||
      typeof entry.username !== 'string' || entry.username.length > 320 ||
      typeof entry.password !== 'string' || !entry.password || entry.password.length > 1024 ||
      typeof entry.note !== 'string' || entry.note.length > 1200) throw new Error('Invalid vault entry');
    ids.add(entry.id);
  }
  return entries;
}

async function derive(password, salt) {
  if (typeof password !== 'string' || !password || password.length > 256) throw new Error('Invalid vault password');
  const bytes = encoder.encode(password);
  try {
    const material = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
    return await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: rounds, salt },
      material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  } finally {
    bytes.fill(0);
  }
}

function params(salt, iv) {
  return { name: 'AES-GCM', iv, tagLength: 128,
    additionalData: encoder.encode(JSON.stringify([format, version, rounds, salt])) };
}

export async function seal(entries, key, salt) {
  const plaintext = encoder.encode(JSON.stringify(validateEntries(entries)));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    if (plaintext.length > maxCiphertext - 16) throw new Error('Vault is too large');
    const encrypted = await crypto.subtle.encrypt(params(salt, iv), key, plaintext);
    return { format, version, rounds, salt, iv: encode(iv), ciphertext: encode(new Uint8Array(encrypted)) };
  } finally {
    plaintext.fill(0);
  }
}

export async function createVault(password, entries = []) {
  if (typeof password !== 'string' || password.length < 16 || !password.trim()) {
    throw new Error('Use a unique vault password of at least 16 characters');
  }
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const key = await derive(password, salt);
  return { key, envelope: await seal(entries, key, encode(salt)) };
}

export async function openVault(input, password) {
  const { salt, iv, ciphertext } = validateEnvelope(input);
  const key = await derive(password, decode(salt, 32));
  const plaintext = new Uint8Array(await crypto.subtle.decrypt(params(salt, decode(iv, 12)), key,
    decode(ciphertext, 16, maxCiphertext)));
  try {
    return { key, entries: validateEntries(JSON.parse(decoder.decode(plaintext))) };
  } finally {
    plaintext.fill(0);
  }
}
