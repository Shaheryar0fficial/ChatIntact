import { describe, expect, it, vi } from 'vitest';
import { DownloadInterruptedError } from '../../src/background/downloader';
import { CodedError } from '../../src/core/errors/codes';
import type { WriteReply } from '../../src/core/messaging/shapes';
import { FileWriteError } from '../../src/core/saving/blob-fetch';
import { DownloadsSink, type DownloadsSinkDeps } from '../../src/core/saving/downloads';
import { FolderSink } from '../../src/core/saving/folder-sink';
import {
  check,
  infoOf,
  transferable,
  type OffscreenFiles,
} from '../../src/core/saving/offscreen-api';
import { ZipArchive } from '../../src/core/saving/zip-archive';
import { ZipSink } from '../../src/core/saving/zip-sink';

function makeOffscreenMocks() {
  const prepareFolder = vi.fn((folderPath: string, _overwrite: boolean) =>
    Promise.resolve({ folder: 'Picked', folderPath }),
  );
  const writeToFolder = vi.fn((): Promise<WriteReply> => Promise.resolve({ ok: true, bytes: 10 }));
  const removeFromFolder = vi.fn((): Promise<WriteReply> => Promise.resolve({ ok: true }));
  const readFromFolder = vi.fn((): Promise<string | null> => Promise.resolve('existing'));
  const openZip = vi.fn(() => Promise.resolve('zip-1'));
  const addToZip = vi.fn((): Promise<WriteReply> =>
    Promise.resolve({ ok: true, size: 128, bytes: 20 }),
  );
  const closeZipToUrl = vi.fn(() => Promise.resolve('blob:zip-url'));
  const closeZipToFolder = vi.fn((_id: string, path: string, _overwrite: boolean) =>
    Promise.resolve({ folder: 'Picked', path }),
  );
  const discardZip = vi.fn(() => Promise.resolve());
  const revokeBlobUrl = vi.fn(() => Promise.resolve());

  const api: OffscreenFiles = {
    prepareFolder,
    writeToFolder,
    removeFromFolder,
    readFromFolder,
    openZip,
    addToZip,
    closeZipToUrl,
    closeZipToFolder,
    discardZip,
    revokeBlobUrl,
  };
  return {
    api,
    prepareFolder,
    writeToFolder,
    removeFromFolder,
    readFromFolder,
    openZip,
    addToZip,
    closeZipToUrl,
    closeZipToFolder,
    discardZip,
    revokeBlobUrl,
  };
}

describe('DownloadsSink', () => {
  it('resolves paths, reserves folders, downloads via neutral blob URLs, and revokes on error', async () => {
    const revoked: string[] = [];
    const download = vi.fn(({ filename }: { filename: string }) =>
      Promise.resolve({
        finalPath: `/Users/me/Downloads/${filename}`,
        saveDialogSuspected: false,
      }),
    );
    const createBlobUrl = vi.fn(() => Promise.resolve('blob:text-1'));
    const createDocxUrl = vi.fn(() => Promise.resolve('blob:docx-1'));
    const revokeBlobUrl = vi.fn((url: string) => {
      revoked.push(url);
      return Promise.resolve();
    });
    const reserveFolder = vi.fn((path: string) => Promise.resolve(`${path} (2)`));
    const removeDownloaded = vi.fn(() => Promise.resolve());

    const deps: DownloadsSinkDeps = {
      download,
      createBlobUrl,
      createDocxUrl,
      revokeBlobUrl,
      reserveFolder,
      removeDownloaded,
    };

    const sink = new DownloadsSink(deps, {
      root: ['ChatIntact', 'Claude'],
      conflictAction: 'uniquify',
    });

    expect(sink.id).toBe('downloads');
    expect(sink.fileConcurrency).toBe(1);
    expect(sink.resolve('chat/note.md')).toBe('ChatIntact/Claude/chat/note.md');

    expect(await sink.prepareFolder('My Chat')).toBe('My Chat (2)');
    expect(reserveFolder).toHaveBeenCalledWith('ChatIntact/Claude/My Chat', false);

    await sink.writeText('My Chat (2)/note.md', '# Hello');
    expect(createBlobUrl).toHaveBeenCalledWith('# Hello', 'application/octet-stream');
    expect(revoked).toContain('blob:text-1');

    await sink.writeFile('My Chat (2)/note.docx', {
      kind: 'docx',
      markdown: '# Doc',
      title: 'Doc',
    });
    expect(createDocxUrl).toHaveBeenCalledWith('# Doc', 'Doc');
    expect(revoked).toContain('blob:docx-1');

    await sink.writeFile('My Chat (2)/pic.png', { kind: 'url', url: 'https://img.test/a.png' });
    await sink.removeFile('My Chat (2)/pic.png');
    expect(removeDownloaded).toHaveBeenCalledWith('ChatIntact/Claude/My Chat (2)/pic.png');

    await expect(sink.writeFile('x.bin', { kind: 'blob', blob: new Blob(['a']) })).rejects.toThrow(
      'DownloadsSink cannot write a Blob: pass a URL or text instead',
    );

    expect(await sink.finish('My Chat (2)/note.md')).toEqual({
      kind: 'downloads',
      path: 'ChatIntact/Claude/My Chat (2)/note.md',
    });
  });

  it('tracks saveDialogSuspected and latest movedTo location, and rejects docx when unsupported', async () => {
    let step = 0;
    const deps: DownloadsSinkDeps = {
      download: vi.fn(() => {
        step += 1;
        if (step === 1) {
          return Promise.resolve({
            finalPath: '/Custom/place/chat.md',
            saveDialogSuspected: true,
          });
        }
        return Promise.resolve({
          finalPath: '/Downloads/second.md',
          saveDialogSuspected: false,
        });
      }),
      createBlobUrl: vi.fn(() => Promise.resolve('blob:u')),
      revokeBlobUrl: vi.fn(() => Promise.resolve()),
    };
    const sink = new DownloadsSink(deps, { root: [], conflictAction: 'overwrite' });

    await expect(
      sink.writeFile('doc.docx', { kind: 'docx', markdown: 'x', title: 'x' }),
    ).rejects.toThrow('DownloadsSink cannot make a Word note');

    await sink.writeText('chat.md', 'one');
    expect(sink.saveDialogSuspected).toBe(true);
    expect(await sink.finish('chat.md')).toEqual({
      kind: 'absolute',
      path: '/Custom/place/chat.md',
    });

    // A later normal download clears movedTo but keeps saveDialogSuspected true.
    await sink.writeText('second.md', 'two');
    expect(sink.saveDialogSuspected).toBe(true);
    expect(await sink.finish('second.md')).toEqual({ kind: 'downloads', path: 'second.md' });
  });
});

describe('offscreen helpers and FolderSink', () => {
  it('validates transferable sources, write replies, and SavedFileInfo extraction', () => {
    expect(() => transferable({ kind: 'blob', blob: new Blob() })).toThrow(
      'A Blob cannot be sent to the offscreen document',
    );
    const textSrc = { kind: 'text' as const, text: 'a', mime: 'text/plain' };
    expect(transferable(textSrc)).toBe(textSrc);

    expect(() => check({ ok: false, reason: 'HTTP_500' })).toThrow(FileWriteError);
    expect(infoOf({ ok: false, reason: 'X' })).toBeNull();
    expect(infoOf({ ok: true })).toBeNull();
    expect(infoOf({ ok: true, bytes: 0, readable: 'a.md', sameAs: 'b.bin' })).toEqual({
      bytes: 0,
      readable: 'a.md',
      sameAs: 'b.bin',
    });
  });

  it('forwards folder operations and preserves saved file info', async () => {
    const mocks = makeOffscreenMocks();
    const sink = new FolderSink(mocks.api, false);

    expect(sink.id).toBe('folder');
    expect(await sink.finish('note.md')).toEqual({ kind: 'folder', folder: '', path: 'note.md' });

    mocks.prepareFolder.mockResolvedValueOnce({ folder: 'Archive', folderPath: 'Chat (2)' });
    expect(await sink.prepareFolder('Chat')).toBe('Chat (2)');

    mocks.writeToFolder.mockResolvedValueOnce({
      ok: true,
      bytes: 44,
      readable: 'Chat (2)/doc.md',
    });
    await sink.writeText('Chat (2)/note.html', '<p>ok</p>');
    expect(mocks.writeToFolder).toHaveBeenCalledWith('Chat (2)/note.html', {
      kind: 'text',
      text: '<p>ok</p>',
      mime: 'text/html',
    });
    expect(sink.savedFile('Chat (2)/note.html')).toEqual({
      bytes: 44,
      readable: 'Chat (2)/doc.md',
    });

    // A later reply without info leaves the previous record intact.
    mocks.writeToFolder.mockResolvedValueOnce({ ok: true });
    await sink.writeText('Chat (2)/note.html', '<p>again</p>');
    expect(sink.savedFile('Chat (2)/note.html')).toEqual({
      bytes: 44,
      readable: 'Chat (2)/doc.md',
    });

    expect(await sink.readText('Chat (2)/note.html')).toBe('existing');
    await sink.removeFile('Chat (2)/note.html');
    expect(await sink.finish('Chat (2)/note.html')).toEqual({
      kind: 'folder',
      folder: 'Archive',
      path: 'Chat (2)/note.html',
    });
  });
});

describe('ZipArchive and ZipSink', () => {
  it('manages archive lifecycle, case-insensitive folder reservation, snapshots, and cancellation', async () => {
    const mocks = makeOffscreenMocks();
    const download = vi.fn(() =>
      Promise.resolve({
        finalPath: 'C:\\Users\\me\\Downloads\\Chats (1).zip',
        saveDialogSuspected: false,
      }),
    );

    const archive = new ZipArchive(
      mocks.api,
      { kind: 'downloads', root: ['Exports'], conflictAction: 'uniquify', download },
      'Chats.zip',
    );

    expect(archive.isOpen).toBe(false);
    await expect(
      archive.add('a.md', { kind: 'text', text: 'x', mime: 'text/markdown' }),
    ).rejects.toThrow('The archive is not open');

    await archive.open();
    await archive.open();
    expect(mocks.openZip).toHaveBeenCalledTimes(1);
    expect(archive.isOpen).toBe(true);

    expect(archive.reserveFolder('Alpha')).toBe('Alpha');
    expect(archive.reserveFolder('alpha')).toBe('alpha (2)');
    expect(archive.takeReserved()).toEqual(['alpha', 'alpha (2)']);
    expect(archive.takeReserved()).toEqual([]);

    archive.release(['alpha (2)']);
    expect(archive.reserveFolder('Alpha')).toBe('Alpha (2)');

    await archive.add('Alpha/note.md', { kind: 'text', text: 'hi', mime: 'text/markdown' });
    expect(archive.size).toBe(128);
    expect(archive.savedFile('Alpha/note.md')).toEqual({ bytes: 20 });

    const snap = archive.snapshot();
    expect(snap).toEqual({ zipId: 'zip-1', name: 'Chats.zip', folders: ['alpha', 'alpha (2)'] });

    const loc = await archive.close();
    expect(loc).toEqual({ kind: 'downloads', path: 'Exports/Chats (1).zip' });
    expect(mocks.revokeBlobUrl).toHaveBeenCalledWith('blob:zip-url');
    expect(archive.isOpen).toBe(false);
    expect(archive.size).toBe(0);

    // Restoring from snapshot + USER_CANCELED becomes save-cancelled CodedError.
    const cancelDownload = vi.fn(() =>
      Promise.reject(new DownloadInterruptedError('USER_CANCELED')),
    );
    const restored = new ZipArchive(
      mocks.api,
      { kind: 'downloads', root: [], conflictAction: 'uniquify', download: cancelDownload },
      '',
      snap,
    );
    expect(restored.isOpen).toBe(true);
    await expect(restored.close()).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CodedError &&
        err.code === 'save-cancelled' &&
        err.message === 'The user cancelled saving the archive',
    );
    expect(mocks.revokeBlobUrl).toHaveBeenCalledTimes(2);
  });

  it('distinguishes own and shared ZipSink behavior', async () => {
    const mocks = makeOffscreenMocks();

    // Own archive: names zip after last path segment, closes on finish, discards on abort.
    const own = new ZipSink(mocks.api, { kind: 'folder', overwrite: true });
    expect(own.id).toBe('zip');
    expect(await own.prepareFolder('Claude/My Chat')).toBe('Claude/My Chat');
    await own.writeText('Claude/My Chat/note.md', 'hello');
    expect(await own.finish('Claude/My Chat/note.md')).toEqual({
      kind: 'folder',
      folder: 'Picked',
      path: 'My Chat.zip',
    });

    const ownAbort = new ZipSink(mocks.api, { kind: 'folder', overwrite: false });
    await ownAbort.prepareFolder('Temp');
    await ownAbort.abort();
    expect(mocks.discardZip).toHaveBeenCalledWith('zip-1');

    // Shared archive: reserves unique folders, does not close or discard on finish/abort.
    const sharedArchive = new ZipArchive(
      mocks.api,
      { kind: 'folder', overwrite: true },
      'Bulk.zip',
    );
    const shared = new ZipSink(sharedArchive);
    expect(await shared.prepareFolder('Topic')).toBe('Topic');
    expect(await shared.prepareFolder('topic')).toBe('topic (2)');
    expect(await shared.finish('Topic/note.md')).toEqual({
      kind: 'archive',
      archive: 'Bulk.zip',
      path: 'Topic/note.md',
    });
    await shared.abort();
    expect(sharedArchive.isOpen).toBe(true);
  });
});
