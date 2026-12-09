import { afterEach, describe, expect, it, vi } from 'vitest';
import { CodedError } from '../../src/core/errors/codes';
import {
  canUseFolders,
  folderAccess,
  loadFolderHandle,
  loadSearchFolder,
  requestFolderAccess,
  saveFolderHandle,
  saveSearchFolder,
} from '../../src/core/saving/folder-db';
import { FolderWriter, checkFolder } from '../../src/core/saving/folder-files';

/** Minimal in-memory directory handle for testing FolderWriter and checkFolder. */
class FakeDir {
  readonly files = new Map<string, Blob>();
  readonly dirs = new Map<string, FakeDir>();
  permission: PermissionState = 'granted';
  permissionRequests = 0;
  keysError: Error | null = null;
  writeError: Error | null = null;
  abortedCount = 0;

  constructor(readonly name: string) {}

  queryPermission(): Promise<PermissionState> {
    return Promise.resolve(this.permission);
  }

  requestPermission(): Promise<PermissionState> {
    this.permissionRequests += 1;
    return Promise.resolve(this.permission);
  }

  async *keys(): AsyncIterableIterator<string> {
    await Promise.resolve();
    if (this.keysError) throw this.keysError;
    for (const k of this.dirs.keys()) yield k;
    for (const k of this.files.keys()) yield k;
  }

  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<FakeDir> {
    if (this.files.has(name)) {
      return Promise.reject(new DOMException('is a file', 'TypeMismatchError'));
    }
    let dir = this.dirs.get(name);
    if (!dir) {
      if (!opts?.create) return Promise.reject(new DOMException('missing dir', 'NotFoundError'));
      dir = new FakeDir(name);
      this.dirs.set(name, dir);
    }
    return Promise.resolve(dir);
  }

  getFileHandle(name: string, opts?: { create?: boolean }) {
    if (this.dirs.has(name)) {
      return Promise.reject(new DOMException('is a dir', 'TypeMismatchError'));
    }
    if (!this.files.has(name)) {
      if (!opts?.create) return Promise.reject(new DOMException('missing file', 'NotFoundError'));
      this.files.set(name, new Blob([]));
    }
    return Promise.resolve({
      getFile: () => Promise.resolve(this.files.get(name)!),
      createWritable: () => {
        let written: Blob | null = null;
        return Promise.resolve({
          write: (blob: Blob) => {
            if (this.writeError) return Promise.reject(this.writeError);
            written = blob;
            return Promise.resolve();
          },
          close: () => {
            if (written) this.files.set(name, written);
            return Promise.resolve();
          },
          abort: () => {
            this.abortedCount += 1;
            return Promise.resolve();
          },
        });
      },
    });
  }

  removeEntry(name: string): Promise<void> {
    if (this.files.delete(name)) return Promise.resolve();
    const sub = this.dirs.get(name);
    if (!sub) return Promise.reject(new DOMException('missing', 'NotFoundError'));
    if (sub.files.size > 0 || sub.dirs.size > 0) {
      return Promise.reject(new DOMException('not empty', 'InvalidModificationError'));
    }
    this.dirs.delete(name);
    return Promise.resolve();
  }
}

/** Minimal IndexedDB mock storing values per store name. */
function makeFakeIndexedDb() {
  const stores = new Map<string, Map<string, unknown>>();
  let closed = 0;

  const fakeIdb = {
    open(_name: string, _version: number) {
      const req = {
        result: null as unknown,
        error: null as unknown,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
      };
      const db = {
        createObjectStore(storeName: string) {
          if (!stores.has(storeName)) stores.set(storeName, new Map());
        },
        transaction(storeName: string) {
          return {
            objectStore() {
              const map = stores.get(storeName) ?? new Map<string, unknown>();
              stores.set(storeName, map);
              return {
                get(key: string) {
                  const r = {
                    result: map.get(key),
                    error: null,
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  queueMicrotask(() => r.onsuccess?.());
                  return r;
                },
                put(val: unknown, key: string) {
                  map.set(key, val);
                  const r = {
                    result: key,
                    error: null,
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  queueMicrotask(() => r.onsuccess?.());
                  return r;
                },
              };
            },
          };
        },
        close() {
          closed += 1;
        },
      };
      req.result = db;
      queueMicrotask(() => {
        if (!stores.has('handles')) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };

  return { fakeIdb, stores, closedCount: () => closed };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('folder-db', () => {
  it('detects File System Access support and loads/saves handles in IndexedDB', async () => {
    vi.stubGlobal('showDirectoryPicker', undefined);
    vi.stubGlobal('FileSystemDirectoryHandle', undefined);
    expect(canUseFolders()).toBe(false);
    expect(await loadFolderHandle()).toBeNull();
    expect(await loadSearchFolder()).toBeNull();

    const { fakeIdb, stores, closedCount } = makeFakeIndexedDb();
    vi.stubGlobal('showDirectoryPicker', () => Promise.resolve());
    vi.stubGlobal('FileSystemDirectoryHandle', FakeDir);
    vi.stubGlobal('indexedDB', fakeIdb);

    expect(canUseFolders()).toBe(true);
    expect(await loadFolderHandle()).toBeNull();

    const exportDir = new FakeDir('Exports');
    const searchDir = new FakeDir('Archive');
    await saveFolderHandle(exportDir as unknown as FileSystemDirectoryHandle);
    await saveSearchFolder(searchDir as unknown as FileSystemDirectoryHandle);

    expect(await loadFolderHandle()).toBe(exportDir);
    expect(await loadSearchFolder()).toBe(searchDir);

    // A non-handle value stored in IndexedDB yields null.
    stores.get('handles')!.set('export-folder', { bogus: true });
    expect(await loadFolderHandle()).toBeNull();
    expect(closedCount()).toBe(6);
  });

  it('checks and requests folder access only when prompted', async () => {
    expect(await folderAccess(null)).toBe('not-chosen');
    expect(await requestFolderAccess(null)).toBe('not-chosen');

    const granted = new FakeDir('Ok');
    granted.permission = 'granted';
    expect(await folderAccess(granted as unknown as FileSystemDirectoryHandle)).toBe('granted');
    expect(await requestFolderAccess(granted as unknown as FileSystemDirectoryHandle)).toBe(
      'granted',
    );
    expect(granted.permissionRequests).toBe(0);

    const promptDir = new FakeDir('Ask');
    promptDir.permission = 'prompt';
    expect(await requestFolderAccess(promptDir as unknown as FileSystemDirectoryHandle)).toBe(
      'prompt',
    );
    expect(promptDir.permissionRequests).toBe(1);
  });
});

describe('FolderWriter and checkFolder', () => {
  it('writes, reads, checks existence, finds free paths, and removes files', async () => {
    const root = new FakeDir('Vault');
    const writer = new FolderWriter(root as unknown as FileSystemDirectoryHandle);
    expect(writer.name).toBe('Vault');

    expect(await writer.exists('a/b/note.md')).toBe(false);
    await writer.write('a//b/note.md', { kind: 'text', text: 'first', mime: 'text/markdown' });
    expect(await writer.exists('a/b/note.md')).toBe(true);
    expect(await writer.exists('a/b')).toBe(true);
    expect(await writer.readText('a/b/note.md')).toBe('first');
    expect(await writer.readText('missing/dir/note.md')).toBeNull();

    expect(await writer.freePath('a/b/note.md', 'file')).toBe('a/b/note (2).md');
    expect(await writer.freePath('a/b', 'folder')).toBe('a/b (2)');

    await writer.write('v1.2/x.txt', { kind: 'text', text: 'x', mime: 'text/plain' });
    expect(await writer.freePath('v1.2', 'folder')).toBe('v1.2 (2)');

    // Replacing existing file overwrites contents.
    await writer.write('a/b/note.md', { kind: 'text', text: 'second', mime: 'text/markdown' });
    expect(await writer.readText('a/b/note.md')).toBe('second');

    await writer.remove('a/b/note.md');
    expect(await writer.exists('a/b/note.md')).toBe(false);
    // Removing a missing file is fine.
    await expect(writer.remove('never/existed.md')).resolves.toBeUndefined();
  });

  it('does not touch the folder when fetching fails and aborts writable on write failure', async () => {
    const root = new FakeDir('Root');
    const writer = new FolderWriter(root as unknown as FileSystemDirectoryHandle, () =>
      Promise.resolve(new Response('nope', { status: 404 })),
    );

    await expect(
      writer.write('untouched/file.bin', { kind: 'url', url: 'https://fail.test/x' }),
    ).rejects.toThrow();
    expect(root.dirs.size).toBe(0);

    root.writeError = new DOMException('no space', 'QuotaExceededError');
    await expect(
      writer.write('bad.txt', { kind: 'text', text: 'hi', mime: 'text/plain' }),
    ).rejects.toThrow('no space');
    expect(root.abortedCount).toBe(1);
  });

  it('reports permission and missing-folder errors in checkFolder', async () => {
    const dir = new FakeDir('MyExports');
    await expect(checkFolder(dir as unknown as FileSystemDirectoryHandle)).resolves.toBeUndefined();

    dir.permission = 'denied';
    await expect(checkFolder(dir as unknown as FileSystemDirectoryHandle)).rejects.toMatchObject({
      code: 'folder-permission',
      message: 'No write access to MyExports: denied',
    });

    dir.permission = 'granted';
    dir.keysError = new DOMException('deleted', 'NotFoundError');
    await expect(checkFolder(dir as unknown as FileSystemDirectoryHandle)).rejects.toMatchObject({
      code: 'folder-missing',
      message: 'Folder MyExports is not available',
    });

    dir.keysError = new Error('other failure');
    await expect(checkFolder(dir as unknown as FileSystemDirectoryHandle)).rejects.toThrow(
      'other failure',
    );
    expect(new CodedError('folder-missing', 'x').code).toBe('folder-missing');
  });
});
