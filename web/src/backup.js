import { backupRelationships } from './family-tree-model.js';
import { validateItem } from './model.js';
import { moneyKinds, validateMoney } from './money.js';
import { mealKinds, validateMeal } from './meal-model.js';
import { validateRoutine } from './routines.js';
import { placeId } from './locations.js';
import { validDate, validTime, validZone, occurrenceKey } from './schedule.js';

const text = new TextEncoder();
const parameters = { name: 'AES-GCM', length: 256 };

async function derive(password, salt) {
  const material = await crypto.subtle.importKey('raw', text.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600_000, hash: 'SHA-256' },
    material, parameters, false, ['encrypt', 'decrypt']);
}

function encode(value) {
  const bytes = new Uint8Array(value);
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  const pieces = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    pieces.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return btoa(pieces.join(''));
}
const decode = (string) => Uint8Array.from(atob(string), (char) => char.charCodeAt(0));

async function seal(payload, password, kind) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const options = { name: parameters.name, iv, ...(kind ? { additionalData: text.encode('bloom/' + kind) } : {}) };
  const encrypted = await crypto.subtle.encrypt(options, await derive(password, salt),
    text.encode(JSON.stringify(payload)));
  return JSON.stringify({ bloom: kind ? 2 : 1, ...(kind ? { kind } : {}), salt: encode(salt), iv: encode(iv), encrypted: encode(encrypted) });
}

async function unseal(raw, password, kind) {
  const envelope = JSON.parse(raw);
  if (envelope.bloom !== (kind ? 2 : 1) || envelope.kind !== kind) throw new Error('Version');
  const iv = decode(envelope.iv);
  const salt = decode(envelope.salt);
  if (iv.length !== 12 || salt.length !== 16) throw new Error('Parameters');
  const options = { name: parameters.name, iv, ...(kind ? { additionalData: text.encode('bloom/' + kind) } : {}) };
  const plain = await crypto.subtle.decrypt(options, await derive(password, salt), decode(envelope.encrypted));
  return JSON.parse(new TextDecoder().decode(plain));
}

export const encryptPrivateFile = (kind, payload, password) => seal(payload, password, kind);

export async function readPrivateFile(kind, raw, password) {
  try {
    return await unseal(raw, password, kind);
  } catch {
    throw new Error('Could not open this file. Check the file and password.');
  }
}

export async function encryptBackup(state, password) {
  const payload = { name: state.name, zone: state.zone, people: state.people, places: state.places ?? [], relationships: state.relationships ?? [], exported: new Date().toISOString(),
    rows: Object.values(state.rows).filter((row) => !row.deleted).map(({ id, kind, value, private: privateItem }) => ({ id, kind, value, ...(privateItem ? { private: true } : {}) })) };
  return seal(payload, password);
}

export async function decryptBackup(raw, password) {
  try {
    const input = await unseal(raw, password);
    if (!validZone(input.zone) || typeof input.name !== 'string' || input.name.length > 80
      || !Array.isArray(input.people) || input.people.length > 50 || !Array.isArray(input.rows)
      || input.rows.length > 15_000) throw new Error('Invalid data');
    const locations = input.places ?? [];
    if (!Array.isArray(locations) || locations.length > 24) throw new Error('Invalid locations');
    const places = locations.map(({ id, name }) => {
      if (!placeId.test(id) || typeof name !== 'string' || !name.trim() || name.length > 60) throw new Error('Invalid location');
      return { id, name };
    });
    if (new Set(places.map(({ id }) => id)).size !== places.length) throw new Error('Duplicate location');
    const people = input.people.map(({ id, name, place }) => {
      if (!/^[a-zA-Z0-9-]{1,44}$/.test(id) || typeof name !== 'string' || !name.trim() || name.length > 80) throw new Error('Invalid person');
      if (place && !places.some((entry) => entry.id === place)) throw new Error('Invalid profile location');
      return { id, name, ...(place ? { place } : {}) };
    });
    const rows = Object.create(null);
    for (const { id, kind, value, private: privateItem } of input.rows) {
      if (privateItem !== undefined && (privateItem !== true || !['completion', 'task', 'reminder'].includes(kind))) {
        throw new Error('Invalid private record');
      }
      const visibility = privateItem ? { private: true } : {};
      if (!/^[a-z0-9:-]{1,220}$/i.test(id) || id === 'constructor' || Object.hasOwn(rows, id)) throw new Error('Invalid record');
      if (kind === 'completion') {
        if (!/^[a-zA-Z0-9-]{1,150}$/.test(value.item) || (value.date && !validDate(value.date))
          || (value.person !== undefined && (!value.date || !people.some((person) => person.id === value.person)))
          || (value.slot !== undefined && (!value.date || !validTime(value.slot)))
          || id !== occurrenceKey(value.item, value.date, value.person, value.slot)) throw new Error('Invalid completion');
        if (value.completedAt != null && (typeof value.completedAt !== 'string' || !Number.isFinite(Date.parse(value.completedAt))
          || new Date(value.completedAt).toISOString() !== value.completedAt)) throw new Error('Invalid completion timestamp');
        rows[id] = { id, kind, value: { item: value.item, date: value.date ?? null, done: value.done === true,
          ...(value.person ? { person: value.person } : {}), ...(value.slot ? { slot: value.slot } : {}),
          ...(typeof value.proofId === 'string' && /^[0-9a-f-]{36}$/.test(value.proofId) ? { proofId: value.proofId } : {}),
          ...(value.completedAt !== undefined ? { completedAt: value.completedAt } : {}) }, rev: 0, deleted: false, ...visibility };
      } else {
        if (id.length > 160 || id.includes(':')) throw new Error('Invalid item ID');
        const clean = moneyKinds.includes(kind) ? validateMoney(kind, value, id, people)
          : mealKinds.includes(kind) ? validateMeal(kind, id, value, people, places)
            : kind === 'routine_template' ? validateRoutine(id, value, people, places) : validateItem(kind, value, people, places);
        rows[id] = { id, kind, value: clean,
          rev: 0, deleted: false, ...visibility };
      }
    }
    return { name: input.name, zone: input.zone, people, places, relationships: backupRelationships(people, input.relationships),
      rows: Object.fromEntries(Object.entries(rows)), outbox: {}, conflicts: {}, cursor: 0 };
  } catch {
    throw new Error('Could not open this backup. Check the file and password.');
  }
}
