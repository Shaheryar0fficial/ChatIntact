/** IndexedDB persistence layer for the `chatintact-search` (v2) archive index. */
import type { ParsedNote } from './types';

const INDEX_DB_NAME = 'chatintact-search';
const INDEX_DB_VERSION = 2;

const STORE = {
  notes: 'notes',
  files: 'files',
  sources: 'sources',
} as const;

const ALL_STORES = [STORE.notes, STORE.files, STORE.sources] as const;

export interface StoredNoteRecord extends ParsedNote {
  key: string;
  source: string;
}

export interface StoredFileRecord {
  key: string;
  owner: string;
  name: string;
  text: string;
  source: string;
}

export interface SourceStampRecord {
  source: string;
  stamp: string;
  keys: string[];
  files?: string[];
}

function migrateSchema(
  db: IDBDatabase,
  upgradeTx: IDBTransaction | null,
  fromVersion: number,
): void {
  if (fromVersion < 1) {
    db.createObjectStore(STORE.notes, { keyPath: 'key' });
    db.createObjectStore(STORE.sources, { keyPath: 'source' });
  }
  if (fromVersion < 2) {
    db.createObjectStore(STORE.files, { keyPath: 'key' });
    upgradeTx?.objectStore(STORE.sources).clear();
  }
}

function settleRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    Object.assign(request, {
      onsuccess: () => resolve(request.result),
      onerror: () => reject(request.error ?? new Error('IndexedDB request failed')),
    });
  });
}

function settleTransaction(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const fail = (): void => {
      reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    };
    Object.assign(transaction, {
      oncomplete: () => resolve(),
      onerror: fail,
      onabort: fail,
    });
  });
}

/** Encapsulated handle around an open `chatintact-search` IndexedDB connection. */
export class SearchIndexDb {
  private readonly handle: IDBDatabase;

  private constructor(handle: IDBDatabase) {
    this.handle = handle;
  }

  static open(): Promise<SearchIndexDb> {
    return new Promise<SearchIndexDb>((resolve, reject) => {
      const request = indexedDB.open(INDEX_DB_NAME, INDEX_DB_VERSION);
      Object.assign(request, {
        onupgradeneeded: (ev: IDBVersionChangeEvent) => {
          migrateSchema(request.result, request.transaction, ev.oldVersion);
        },
        onsuccess: () => resolve(new SearchIndexDb(request.result)),
        onerror: () => reject(request.error ?? new Error('IndexedDB open failed')),
      });
    });
  }

  /** Run an async callback with a fresh connection, closing it regardless of outcome. */
  static async run<T>(work: (db: SearchIndexDb) => Promise<T>): Promise<T> {
    const session = await SearchIndexDb.open();
    try {
      return await work(session);
    } finally {
      session.close();
    }
  }

  close(): void {
    this.handle.close();
  }

  async readSourcesAndNoteCount(): Promise<{ sources: SourceStampRecord[]; noteCount: number }> {
    const tx = this.handle.transaction([STORE.sources, STORE.notes], 'readonly');
    const sourcesReq = tx.objectStore(STORE.sources).getAll() as IDBRequest<SourceStampRecord[]>;
    const notesReq = tx.objectStore(STORE.notes).getAll() as IDBRequest<StoredNoteRecord[]>;
    const [sources, notes] = await Promise.all([
      settleRequest(sourcesReq),
      settleRequest(notesReq),
    ]);
    return { sources, noteCount: notes.length };
  }

  async replaceSource(params: {
    previous: SourceStampRecord | undefined;
    nextSource: SourceStampRecord;
    notes: readonly StoredNoteRecord[];
    files: readonly StoredFileRecord[];
  }): Promise<void> {
    const tx = this.handle.transaction([...ALL_STORES], 'readwrite');
    const noteStore = tx.objectStore(STORE.notes);
    const fileStore = tx.objectStore(STORE.files);
    const sourceStore = tx.objectStore(STORE.sources);

    if (params.previous !== undefined) {
      this.purgeSourceItems(noteStore, fileStore, params.previous);
    }
    for (const record of params.notes) {
      noteStore.put(record);
    }
    for (const record of params.files) {
      fileStore.put(record);
    }
    sourceStore.put(params.nextSource);

    await settleTransaction(tx);
  }

  async pruneSources(records: readonly SourceStampRecord[]): Promise<void> {
    if (records.length === 0) return;
    const tx = this.handle.transaction([...ALL_STORES], 'readwrite');
    const noteStore = tx.objectStore(STORE.notes);
    const fileStore = tx.objectStore(STORE.files);
    const sourceStore = tx.objectStore(STORE.sources);

    for (const record of records) {
      this.purgeSourceItems(noteStore, fileStore, record);
      sourceStore.delete(record.source);
    }
    await settleTransaction(tx);
  }

  async readAllNotesAndFiles(): Promise<{
    notes: StoredNoteRecord[];
    files: StoredFileRecord[];
  }> {
    const tx = this.handle.transaction([STORE.notes, STORE.files], 'readonly');
    const notesReq = tx.objectStore(STORE.notes).getAll() as IDBRequest<StoredNoteRecord[]>;
    const filesReq = tx.objectStore(STORE.files).getAll() as IDBRequest<StoredFileRecord[]>;
    const [notes, files] = await Promise.all([settleRequest(notesReq), settleRequest(filesReq)]);
    return { notes, files };
  }

  async wipeAll(): Promise<void> {
    const tx = this.handle.transaction([...ALL_STORES], 'readwrite');
    for (const storeName of ALL_STORES) {
      tx.objectStore(storeName).clear();
    }
    await settleTransaction(tx);
  }

  private purgeSourceItems(
    noteStore: IDBObjectStore,
    fileStore: IDBObjectStore,
    record: SourceStampRecord,
  ): void {
    for (const noteKey of record.keys) {
      noteStore.delete(noteKey);
    }
    for (const fileKey of record.files ?? []) {
      fileStore.delete(fileKey);
    }
  }
}
