import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearIndex,
  displayPath,
  noteFolder,
  readNote,
  scanArchive,
  withFiles,
} from '../../src/core/search/storage';
import type { ScanProgress } from '../../src/core/search/types';

class FakeStore {
  readonly data = new Map<string, Record<string, unknown>>();
  constructor(readonly keyPath: string) {}
}

class FakeDb {
  readonly stores = new Map<string, FakeStore>();
  version = 0;
  closed = false;

  createObjectStore(name: string, opts: { keyPath: string }): FakeStore {
    const store = new FakeStore(opts.keyPath);
    this.stores.set(name, store);
    return store;
  }

  transaction(names: string[], _mode?: string): IDBTransaction {
    const tx: Record<string, unknown> = {
      error: null,
      oncomplete: null,
      onerror: null,
      onabort: null,
      objectStore: (name: string) => {
        const store = this.stores.get(name)!;
        const makeReq = <T>(val: T): IDBRequest<T> => {
          const req: Record<string, unknown> = { result: val, error: null, onsuccess: null };
          queueMicrotask(() => {
            if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
          });
          return req as unknown as IDBRequest<T>;
        };
        return {
          getAll: () => makeReq([...store.data.values()]),
          put: (rec: Record<string, unknown>) => {
            store.data.set(String(rec[store.keyPath]), structuredClone(rec));
            return makeReq(rec[store.keyPath]);
          },
          delete: (key: string) => {
            store.data.delete(key);
            return makeReq(undefined);
          },
          clear: () => {
            store.data.clear();
            return makeReq(undefined);
          },
        };
      },
    };
    void names;
    queueMicrotask(() => {
      if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
    });
    return tx as unknown as IDBTransaction;
  }

  close(): void {
    this.closed = true;
  }
}

function installFakeIndexedDb(): Map<string, FakeDb> {
  const dbs = new Map<string, FakeDb>();
  const fake = {
    open(name: string, version: number) {
      const req: Record<string, unknown> = {
        result: null,
        error: null,
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        let db = dbs.get(name);
        if (!db) {
          db = new FakeDb();
          dbs.set(name, db);
        }
        db.closed = false;
        req.result = db;
        const oldVersion = db.version;
        if (oldVersion < version) {
          db.version = version;
          req.transaction = db.transaction([...db.stores.keys()], 'versionchange');
          if (typeof req.onupgradeneeded === 'function') {
            (req.onupgradeneeded as (ev: { oldVersion: number }) => void)({ oldVersion });
          }
        }
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };
  Object.defineProperty(globalThis, 'indexedDB', { value: fake, configurable: true });
  return dbs;
}

interface MemFileSpec {
  bytes: Uint8Array;
  mtime: number;
}

class MemDirHandle {
  readonly kind = 'directory' as const;
  private readonly entries = new Map<string, MemDirHandle | MemFileSpec>();

  constructor(readonly name: string) {}

  addFile(path: string, content: string | Uint8Array, mtime = 100): void {
    const parts = path.split('/');
    this.insertSegments(parts, typeof content === 'string' ? strToU8(content) : content, mtime);
  }

  private insertSegments(parts: string[], bytes: Uint8Array, mtime: number): void {
    const [head, ...rest] = parts;
    if (!head) return;
    if (rest.length === 0) {
      this.entries.set(head, { bytes, mtime });
      return;
    }
    let next = this.entries.get(head);
    if (!(next instanceof MemDirHandle)) {
      next = new MemDirHandle(head);
      this.entries.set(head, next);
    }
    next.insertSegments(rest, bytes, mtime);
  }

  remove(name: string): void {
    this.entries.delete(name);
  }

  async *values(): AsyncIterableIterator<FileSystemDirectoryHandle | FileSystemFileHandle> {
    await Promise.resolve();
    for (const [name, entry] of this.entries) {
      if (entry instanceof MemDirHandle) {
        yield entry as unknown as FileSystemDirectoryHandle;
      } else {
        yield this.wrapFile(name, entry);
      }
    }
  }

  getDirectoryHandle(name: string): Promise<FileSystemDirectoryHandle> {
    const entry = this.entries.get(name);
    if (entry instanceof MemDirHandle) {
      return Promise.resolve(entry as unknown as FileSystemDirectoryHandle);
    }
    return Promise.reject(new Error(`Missing dir ${name}`));
  }

  getFileHandle(name: string): Promise<FileSystemFileHandle> {
    const entry = this.entries.get(name);
    if (entry && !(entry instanceof MemDirHandle)) {
      return Promise.resolve(this.wrapFile(name, entry));
    }
    return Promise.reject(new Error(`Missing file ${name}`));
  }

  private wrapFile(name: string, spec: MemFileSpec): FileSystemFileHandle {
    return {
      kind: 'file',
      name,
      getFile: () =>
        Promise.resolve({
          size: spec.bytes.byteLength,
          lastModified: spec.mtime,
          arrayBuffer: () =>
            Promise.resolve(
              spec.bytes.buffer.slice(
                spec.bytes.byteOffset,
                spec.bytes.byteOffset + spec.bytes.byteLength,
              ),
            ),
        } as File),
    } as unknown as FileSystemFileHandle;
  }
}

const SAMPLE_MD = [
  '---',
  'title: "Sprint Notes"',
  'platform: claude',
  'tags: [ai-chat]',
  '---',
  '',
  '## User · 2026-07-01 10:00',
  'Plan the release',
].join('\n');

describe('archive helpers and incremental scanner', () => {
  const originalIndexedDb = globalThis.indexedDB;
  let dbs: Map<string, FakeDb>;

  beforeEach(() => {
    dbs = installFakeIndexedDb();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: originalIndexedDb,
      configurable: true,
    });
  });

  it('computes folder prefixes, display paths, and attaches grouped files', () => {
    expect(noteFolder('Chats/A/note.md')).toBe('Chats/A/');
    expect(noteFolder('note.md')).toBe('');
    expect(noteFolder('bundle.zip::Chat.md')).toBe('bundle.zip::');
    expect(noteFolder('bundle.zip::sub/Chat.md')).toBe('bundle.zip::sub/');
    expect(displayPath('bundle.zip::sub/Chat.md')).toBe('bundle.zip › sub/Chat.md');

    const attached = withFiles(
      [
        {
          key: 'Chats/A/chat.md',
          title: 'A',
          platform: 'claude',
          url: null,
          project: null,
          created: null,
          messages: [],
        },
      ],
      [
        {
          key: 'Chats/A/files/spec.txt',
          owner: 'Chats/A/',
          name: 'spec.txt',
          text: 'hello',
        },
      ],
    );
    expect(attached[0]?.files).toEqual([
      { key: 'Chats/A/files/spec.txt', name: 'spec.txt', text: 'hello' },
    ]);
  });

  it('scans folder and zip entries incrementally, cleans deleted sources, and reads raw notes', async () => {
    const root = new MemDirHandle('root');
    root.addFile('Chats/Sprint/Sprint.md', SAMPLE_MD, 100);
    root.addFile('Chats/Sprint/files/todo.txt', 'ship v2', 100);
    root.addFile('.hidden/secret.md', SAMPLE_MD, 100);
    root.addFile('_reports/report.md', SAMPLE_MD, 100);
    root.addFile(
      'backup.zip',
      zipSync({
        'Archived/Chat.md': strToU8(SAMPLE_MD),
        'Archived/files/extra.txt': strToU8('zip attachment'),
      }),
      200,
    );

    const progress: ScanProgress[] = [];
    const first = await scanArchive(root as unknown as FileSystemDirectoryHandle, (p) =>
      progress.push(p),
    );

    expect(first).toHaveLength(2);
    expect(progress[0]).toEqual({ total: 3, done: 0, notes: 0 });
    expect(progress[progress.length - 1]).toEqual({ total: 3, done: 3, notes: 2 });

    const zipNote = first.find((n) => n.key === 'backup.zip::Archived/Chat.md');
    expect(zipNote?.files).toEqual([
      { key: 'backup.zip::Archived/files/extra.txt', name: 'extra.txt', text: 'zip attachment' },
    ]);

    // readNote works for both direct files and zip members
    const rawZipNote = await readNote(
      root as unknown as FileSystemDirectoryHandle,
      'backup.zip::Archived/Chat.md',
    );
    expect(new TextDecoder().decode(rawZipNote)).toBe(SAMPLE_MD);
    await expect(
      readNote(root as unknown as FileSystemDirectoryHandle, 'backup.zip::missing.md'),
    ).rejects.toThrow('missing.md is not in backup.zip');

    // Remove backup.zip and rescan: stale source is pruned
    root.remove('backup.zip');
    const second = await scanArchive(root as unknown as FileSystemDirectoryHandle);
    expect(second.map((n) => n.key)).toEqual(['Chats/Sprint/Sprint.md']);

    // clearIndex wipes all stores and closes the db
    await clearIndex();
    const db = dbs.get('chatintact-search')!;
    expect(db.closed).toBe(true);
    expect(db.stores.get('notes')?.data.size).toBe(0);
    expect(db.stores.get('files')?.data.size).toBe(0);
    expect(db.stores.get('sources')?.data.size).toBe(0);
  });
});
