/**
 * The device database (IndexedDB "nexus-offline") and the word rules used by on-device search.
 * Kept free of React and app state so background workers can use it too.
 */

export const DB = 'nexus-offline';
/** Copy of the library's extracted text. */
export const DB_STORE = 'docs';
/** Version 2: saved web pages and local AI conversations (nothing is dropped). */
export const PAGES_STORE = 'pages';
export const CHATS_STORE = 'chats';
/** Version 3: offline Wikipedia articles and documents added while offline. */
export const WIKI = 'wiki';
export const LOCAL_DOCS = 'localdocs';
/** Version 4: meaning-search vectors for stored articles and documents. */
export const VECTORS = 'vectors';
/**
 * Version 5: the opening section of every English Wikipedia article (millions of records), kept apart
 * from WIKI so nothing ever loads all of it into memory. Searched through the "tw" index (title words).
 */
export const ENCYCLOPEDIA = 'encyclopedia';
export const ENCYCLOPEDIA_TITLE_INDEX = 'tw';

export function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
    const req = indexedDB.open(DB, 5);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(VECTORS)) db.createObjectStore(VECTORS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(WIKI)) db.createObjectStore(WIKI, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(LOCAL_DOCS)) db.createObjectStore(LOCAL_DOCS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(PAGES_STORE)) db.createObjectStore(PAGES_STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(CHATS_STORE)) db.createObjectStore(CHATS_STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(ENCYCLOPEDIA)) {
        const s = db.createObjectStore(ENCYCLOPEDIA, { keyPath: 'id' });
        s.createIndex(ENCYCLOPEDIA_TITLE_INDEX, ENCYCLOPEDIA_TITLE_INDEX, { multiEntry: true });
      }
    };
    // Another tab still has the older version open: it closes its connection after each step, so wait.
    req.onblocked = () => undefined;
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function withStore<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Storage write was cancelled (the device may be out of space).'));
    });
  } finally {
    db.close();
  }
}

/* ------------------------------------------------------------------ words */

const STOP = new Set(
  'a an and are as at be but by for from has have he her his i if in into is it its of on or our she so than that the their them there these they this to was we were what when where which who will with you your how do does did why can could would should tell me about please explain describe'.split(' '),
);

export function stem(w: string): string {
  // Light suffix stripping so "searching", "searched" and "searches" meet.
  return w.replace(/(ingly|edly|ing|ed|es|s)$/, (m, _g, off: number) => (off >= 3 ? '' : m));
}

export function terms(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => !STOP.has(t)).map(stem);
}
