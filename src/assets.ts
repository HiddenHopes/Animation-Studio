/** Imported files (e.g. VRM models) kept in the browser's IndexedDB on this PC. Projects refer to them by id. */

const DB_NAME = 'animation-studio-assets';
const STORE = 'files';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = op(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

let askedToKeep = false;
/**
 * Asks the browser to keep the stored files even when the disk runs low (otherwise it may delete
 * them without asking). Asked once, when the first file is stored or the app opens with some.
 */
export function keepAssets() {
  if (askedToKeep || typeof navigator === 'undefined') return;
  askedToKeep = true;
  void navigator.storage?.persist?.().catch(() => false);
}

export async function putAsset(file: Blob): Promise<string> {
  const id = crypto.randomUUID();
  keepAssets();
  await run('readwrite', (store) => store.put(file, id));
  return id;
}

/** Stores a file under a known id, e.g. one that came inside a saved project file. */
export async function putAssetAs(id: string, file: Blob): Promise<void> {
  keepAssets();
  await run('readwrite', (store) => store.put(file, id));
}

/** The ids of every stored file. */
export function assetIdsStored(): Promise<string[]> {
  return run('readonly', (store) => store.getAllKeys()).then((keys) => keys.map(String));
}

export async function deleteAsset(id: string): Promise<void> {
  await run('readwrite', (store) => store.delete(id));
}

export function getAsset(id: string): Promise<Blob | undefined> {
  return run('readonly', (store) => store.get(id) as IDBRequest<Blob | undefined>);
}
