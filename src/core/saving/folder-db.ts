/**
 * The folders the user picked, kept as handles in IndexedDB (never in chrome.storage).
 * Database `chatintact` version 1 with one store, `handles`, is a contract: folder
 * choices made before an update must keep loading.
 */

const DB_NAME = 'chatintact';
const DB_VERSION = 1;
const STORE = 'handles';
const KEYS = { export: 'export-folder', search: 'search-folder' } as const;
const READWRITE = { mode: 'readwrite' } as const;

export type FolderAccess = 'granted' | 'prompt' | 'denied' | 'not-chosen';

/** Whether this browser can write into a chosen folder (Brave hides the API by default). */
export function canUseFolders(): boolean {
  const scope = globalThis as Record<string, unknown>;
  return ['showDirectoryPicker', 'FileSystemDirectoryHandle'].every(
    (name) => scope[name] !== undefined,
  );
}

/** Waits for an IndexedDB request, rejecting with its error or `lost` when it gave none. */
function outcomeOf<T>(request: IDBRequest<T>, lost: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(lost));
  });
}

/** Runs one request in its own transaction on a connection that is closed afterwards. */
async function viaStore<T>(
  mode: IDBTransactionMode,
  ask: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const opening = indexedDB.open(DB_NAME, DB_VERSION);
  opening.onupgradeneeded = () => void opening.result.createObjectStore(STORE);
  const db = await outcomeOf(opening, 'IndexedDB open failed');
  try {
    const request = ask(db.transaction(STORE, mode).objectStore(STORE));
    return await outcomeOf(request, 'IndexedDB request failed');
  } finally {
    db.close();
  }
}

async function readFolder(key: string): Promise<FileSystemDirectoryHandle | null> {
  if (!canUseFolders()) return null;
  const stored: unknown = await viaStore('readonly', (store) => store.get(key));
  return stored instanceof FileSystemDirectoryHandle ? stored : null;
}

const keepFolder = (key: string) => async (handle: FileSystemDirectoryHandle) => {
  await viaStore('readwrite', (store) => store.put(handle, key));
};

/** The folder saved chats go to, or null when none was chosen. */
export const loadFolderHandle = () => readFolder(KEYS.export);
export const saveFolderHandle = keepFolder(KEYS.export);

/** The folder the archive search reads, or null. */
export const loadSearchFolder = () => readFolder(KEYS.search);
export const saveSearchFolder = keepFolder(KEYS.search);

/** What the browser says about write access to the folder; never asks the user. */
export async function folderAccess(
  handle: FileSystemDirectoryHandle | null,
): Promise<FolderAccess> {
  return handle ? handle.queryPermission(READWRITE) : 'not-chosen';
}

/** Like `folderAccess`, but asks the user when needed; call it from a click handler. */
export async function requestFolderAccess(
  handle: FileSystemDirectoryHandle | null,
): Promise<FolderAccess> {
  const state = await folderAccess(handle);
  return handle && state === 'prompt' ? handle.requestPermission(READWRITE) : state;
}
