// A copy of each opened video/text kept on this phone (IndexedDB), so it opens at once.
// The page then refreshes it from the server in the background. Keys hold the learner's id,
// so one learner's copy is never shown to another on the same device. Every call fails quietly.
const DB = 'lexitube-cache';
const STORE = 'sources';

function open() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no indexedDB'));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function readSourceCache(key) {
  try {
    const db = await open();
    return await new Promise((resolve, reject) => {
      const r = db.transaction(STORE).objectStore(STORE).get(String(key));
      r.onsuccess = () => resolve(r.result?.data || null);
      r.onerror = () => reject(r.error);
    });
  } catch {
    return null;
  }
}

export async function writeSourceCache(key, data) {
  try {
    const db = await open();
    db.transaction(STORE, 'readwrite').objectStore(STORE).put({ data, at: Date.now() }, String(key));
  } catch { /* no copy this time: the page still works */ }
}
