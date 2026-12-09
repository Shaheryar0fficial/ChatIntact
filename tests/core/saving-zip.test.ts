import { unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { CodedError } from '../../src/core/errors/codes';
import { ArchiveStore } from '../../src/core/saving/archive-store';
import { ZipBuilder, contentKey, shouldCompress } from '../../src/core/saving/zip-stream';

describe('shouldCompress', () => {
  it('stores already-compressed extensions and deflates everything else', () => {
    expect(shouldCompress('chat/files/photo.png')).toBe(false);
    expect(shouldCompress('chat/files/PHOTO.JPG')).toBe(false);
    expect(shouldCompress('audio.m4a')).toBe(false);
    expect(shouldCompress('bundle.zip')).toBe(false);
    expect(shouldCompress('doc.docx')).toBe(false);
    expect(shouldCompress('font.woff2')).toBe(false);

    expect(shouldCompress('chat/note.md')).toBe(true);
    expect(shouldCompress('data/index.json')).toBe(true);
    expect(shouldCompress('README')).toBe(true);
    expect(shouldCompress('.gitignore')).toBe(true);
    expect(shouldCompress('file.verylongextensionname')).toBe(true);
  });
});

describe('contentKey', () => {
  it('hashes blob bytes into a sha256 hex digest', async () => {
    const emptyHash = await contentKey(new Blob([]));
    expect(emptyHash).toBe(
      'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );

    const a = await contentKey(new Blob(['sample bytes']));
    const b = await contentKey(new Blob(['sample bytes']));
    const c = await contentKey(new Blob(['other bytes']));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

describe('ZipBuilder', () => {
  it('builds a valid archive in call order, handles empty archives, and survives read errors', async () => {
    const empty = new ZipBuilder();
    const emptyBlob = await empty.finish();
    expect(emptyBlob.type).toBe('application/zip');
    expect(empty.size).toBe(emptyBlob.size);
    expect(Object.keys(unzipSync(new Uint8Array(await emptyBlob.arrayBuffer())))).toEqual([]);

    const zip = new ZipBuilder();
    const badBlob = {
      arrayBuffer: () => Promise.reject(new Error('unreadable')),
    } as unknown as Blob;

    const first = zip.add('folder/hello.txt', new Blob(['hello text']));
    const failing = zip.add('folder/broken.txt', badBlob);
    const second = zip.add('folder/pic.png', new Blob([new Uint8Array([1, 2, 3, 4])]));

    await first;
    await expect(failing).rejects.toThrow('unreadable');
    await second;

    const out = await zip.finish();
    const entries = unzipSync(new Uint8Array(await out.arrayBuffer()));
    expect(Object.keys(entries)).toEqual(['folder/hello.txt', 'folder/pic.png']);
    expect(new TextDecoder().decode(entries['folder/hello.txt'])).toBe('hello text');
    expect(Array.from(entries['folder/pic.png']!)).toEqual([1, 2, 3, 4]);
    expect(zip.size).toBe(out.size);
  });

  it('tracks remembered files scoped by folder and keeps the first record', () => {
    const zip = new ZipBuilder();
    expect(zip.sameFile('chat-a/files/one.png', 'sha256:abc')).toBeNull();

    zip.remember('chat-a/files/one.png', 'sha256:abc', 120);
    zip.remember('chat-a/files/two.png', 'sha256:abc', 999);

    expect(zip.sameFile('chat-a/files/three.png', 'sha256:abc')).toEqual({
      path: 'chat-a/files/one.png',
      bytes: 120,
    });
    expect(zip.sameFile('chat-b/files/one.png', 'sha256:abc')).toBeNull();
    expect(zip.sameFile('top.png', 'sha256:abc')).toBeNull();

    zip.remember('top.png', 'sha256:top', 50);
    expect(zip.sameFile('other.png', 'sha256:top')).toEqual({ path: 'top.png', bytes: 50 });

    zip.abort();
  });
});

describe('ArchiveStore', () => {
  it('opens, gets, idempotently closes, evicts past 4 closed, and discards archives', async () => {
    let seq = 0;
    const aborted: string[] = [];
    const store = new ArchiveStore(
      () => {
        const label = `zip-${seq}`;
        return {
          finish: vi.fn(() => Promise.resolve(new Blob([label], { type: 'application/zip' }))),
          abort: vi.fn(() => {
            aborted.push(label);
          }),
        } as unknown as ZipBuilder;
      },
      () => `id-${++seq}`,
    );

    const id1 = store.openArchive();
    expect(id1).toBe('id-1');
    expect(store.get(id1)).toBeDefined();

    // Closing moves it out of open and keeps the same promise on repeat close.
    const p1 = store.close(id1);
    const p1Again = store.close(id1);
    expect(p1Again).toBe(p1);
    expect(() => store.get(id1)).toThrow(CodedError);
    try {
      store.get(id1);
    } catch (err) {
      expect(err).toBeInstanceOf(CodedError);
      expect((err as CodedError).code).toBe('archive-lost');
      expect((err as CodedError).message).toBe('No archive id-1');
    }

    // Close 4 more so id-1 is evicted from the closed shelf (KEEP_CLOSED = 4).
    const more = [
      store.openArchive(),
      store.openArchive(),
      store.openArchive(),
      store.openArchive(),
    ];
    for (const id of more) await store.close(id);
    expect(() => store.close(id1)).toThrow(CodedError);
    // The 4 newest remain retrievable.
    expect(await store.close(more[0]!)).toBeInstanceOf(Blob);

    // Discarding an open archive aborts it; discarding a closed or unknown id is safe.
    const openId = store.openArchive();
    store.discard(openId);
    expect(aborted).toContain(`zip-${seq}`);
    expect(() => store.get(openId)).toThrow(CodedError);
    store.discard(more[0]!);
    expect(() => store.close(more[0]!)).toThrow(CodedError);
    expect(() => store.discard('never-existed')).not.toThrow();
  });

  it('removes a failed close from the closed shelf so a retry reports archive-lost', async () => {
    const store = new ArchiveStore(
      () =>
        ({
          finish: () => Promise.reject(new Error('disk full')),
          abort: () => undefined,
        }) as unknown as ZipBuilder,
      () => 'fail-1',
    );
    const id = store.openArchive();
    await expect(store.close(id)).rejects.toThrow('disk full');
    await Promise.resolve();
    expect(() => store.close(id)).toThrow(CodedError);
  });
});
