import { read, update } from './db.js';
import { emptyCareSync } from './care-sync-model.js';

export const careCacheKey = (workspace) => 'care-sync:' + workspace;
const keySlot = (workspace) => 'care-sync-key:' + workspace;
const encoder = new TextEncoder();

async function unpack(workspace, envelope) {
  if (!envelope) return emptyCareSync();
  const key = await read(keySlot(workspace));
  const result = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: envelope.iv, additionalData: encoder.encode(workspace),
  }, key, envelope.data);
  return JSON.parse(new TextDecoder().decode(result));
}

export async function readCareSync(workspace) {
  return unpack(workspace, await read(careCacheKey(workspace)));
}

export async function updateCareSync(workspace, change, active) {
  const slot = careCacheKey(workspace);
  let key = await read(keySlot(workspace));
  if (!key) {
    const generated = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    key = await update(keySlot(workspace), (current) => active() ? current ?? generated : current);
  }
  for (let attempt = 0; attempt < 8 && active(); attempt++) {
    const old = await read(slot);
    const next = change(await unpack(workspace, old));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({
      name: 'AES-GCM', iv, additionalData: encoder.encode(workspace),
    }, key, encoder.encode(JSON.stringify(next)));
    const stamp = crypto.randomUUID();
    const saved = await update(slot, (current) =>
      active() && current?.stamp === old?.stamp ? { stamp, iv, data } : current);
    if (saved?.stamp === stamp) return next;
  }
  if (active()) throw new Error('The care log changed on this device. Please try again.');
}

export async function clearCareSync(workspace) {
  await update(careCacheKey(workspace), () => undefined);
  await update(keySlot(workspace), () => undefined);
}
