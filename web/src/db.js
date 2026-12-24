const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('bloom-planner', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('workspaces');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export async function read(key) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const request = db.transaction('workspaces').objectStore('workspaces').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function update(key, change) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('workspaces', 'readwrite');
    const store = transaction.objectStore('workspaces');
    let next;
    let failure;
    const request = store.get(key);
    request.onsuccess = () => {
      try {
        next = change(request.result);
        if (next === undefined) store.delete(key);
        else store.put(next, key);
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => resolve(next);
    transaction.onabort = () => reject(failure ?? transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}
