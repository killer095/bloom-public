import { validateEnvelope } from './crypto.js';

const name = 'bloom-vault';
let connection;

function database() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('encrypted');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return connection;
}

export async function readVault() {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = db.transaction('encrypted').objectStore('encrypted').get('vault');
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
}

export class VaultChanged extends Error {}

export async function writeVault(envelope, previous) {
  validateEnvelope(envelope);
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('encrypted', 'readwrite');
    const store = transaction.objectStore('encrypted');
    const request = store.get('vault');
    let stale = false;
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(stale ? new VaultChanged() : transaction.error);
    request.onsuccess = () => {
      if (request.result?.iv !== previous?.iv) {
        stale = true;
        transaction.abort();
        return;
      }
      store.put(envelope, 'vault');
    };
  });
}
