// Tiny IndexedDB wrapper. Stores: tests, attempts, pdfs.
const DB_NAME = "examinator";
const DB_VERSION = 1;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("tests")) db.createObjectStore("tests", { keyPath: "id" });
        if (!db.objectStoreNames.contains("attempts")) {
          const s = db.createObjectStore("attempts", { keyPath: "id" });
          s.createIndex("testId", "testId");
        }
        if (!db.objectStoreNames.contains("pdfs")) db.createObjectStore("pdfs", { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const r = fn(s);
    t.oncomplete = () => resolve(r && "result" in r ? r.result : r);
    t.onerror = () => reject(t.error);
  });
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const db = {
  get: (store, id) => tx(store, "readonly", (s) => s.get(id)),
  put: (store, value) => tx(store, "readwrite", (s) => s.put(value)),
  del: (store, id) => tx(store, "readwrite", (s) => s.delete(id)),
  all: (store) => tx(store, "readonly", (s) => s.getAll()),
  byIndex: (store, index, value) => tx(store, "readonly", (s) => s.index(index).getAll(value)),
};

export async function deleteTest(id) {
  const test = await db.get("tests", id);
  const attempts = await db.byIndex("attempts", "testId", id);
  for (const a of attempts) await db.del("attempts", a.id);
  if (test?.pdfId) await db.del("pdfs", test.pdfId);
  await db.del("tests", id);
}
