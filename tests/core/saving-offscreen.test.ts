import { afterEach, describe, expect, it, vi } from 'vitest';
import { CodedError } from '../../src/core/errors/codes';
import { attempt } from '../../src/core/saving/offscreen-folder';
import { mediaHandlers } from '../../src/core/saving/offscreen-media';
import { zipHandlers } from '../../src/core/saving/offscreen-zip';
import { DOCX_MIME, docxBlob, forWrite } from '../../src/core/saving/word-notes';

/** Minimal valid PNG signature (first 16 bytes) for sniffing tests. */
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

const SENDER = {} as chrome.runtime.MessageSender;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('word-notes', () => {
  it('keeps forNote images, embeds them via normalized relative paths, and consumes them', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(PNG_BYTES, { status: 200 }))),
    );

    const written = await forWrite('chat-1/files/pic.png', {
      kind: 'url',
      url: 'https://cdn.test/pic.png',
      forNote: true,
    });
    expect(written.kind).toBe('blob');

    // A null path takes no images from the shelf.
    const standalone = await docxBlob(null, { markdown: '# Solo', title: 'Solo' });
    expect(standalone.type).toBe(DOCX_MIME);
    expect(standalone.size).toBeGreaterThan(0);

    // A docx source in chat-1/ produces a blob and consumes chat-1/'s kept images.
    const noteSource = await forWrite('chat-1/note.docx', {
      kind: 'docx',
      markdown: '# Chat\n\n![pic](./files/../files/pic.png)',
      title: 'Chat',
    });
    expect(noteSource.kind).toBe('blob');
    if (noteSource.kind === 'blob') {
      expect(noteSource.blob.type).toBe(DOCX_MIME);
      expect(noteSource.blob.size).toBeGreaterThan(0);
    }

    // Non-forNote URLs and text sources pass through unchanged.
    const plainUrl = { kind: 'url' as const, url: 'https://cdn.test/doc.pdf' };
    expect(await forWrite('chat-1/doc.pdf', plainUrl)).toBe(plainUrl);
    const plainText = { kind: 'text' as const, text: 'hi', mime: 'text/plain' };
    expect(await forWrite('chat-1/a.txt', plainText)).toBe(plainText);
  });
});

describe('offscreen media and folder helpers', () => {
  it('sniffs image MIME with stream and keep modes, manages blob URLs, and copies via textarea', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(PNG_BYTES, { status: 200 }))),
    );

    expect(
      await mediaHandlers['file:sniff']!(
        { url: 'https://img.test/stream.png', keep: false },
        SENDER,
      ),
    ).toEqual({ mime: 'image/png' });
    expect(
      await mediaHandlers['file:sniff']!({ url: 'https://img.test/keep.png', keep: true }, SENDER),
    ).toEqual({ mime: 'image/png' });

    const created = await mediaHandlers['blob:create']!(
      { text: 'abc', mime: 'text/plain' },
      SENDER,
    );
    expect(created.url).toMatch(/^blob:/);
    expect(await mediaHandlers['blob:revoke']!({ url: created.url }, SENDER)).toBeNull();

    const docUrl = await mediaHandlers['docx:create']!({ markdown: '# Hi', title: 'Hi' }, SENDER);
    expect(docUrl.url).toMatch(/^blob:/);
    await mediaHandlers['blob:revoke']!({ url: docUrl.url }, SENDER);

    // Clipboard write uses textarea + execCommand and always removes the element.
    let removed = false;
    const fakeTextarea = {
      value: '',
      select: vi.fn(),
      remove: vi.fn(() => {
        removed = true;
      }),
    };
    const execCommand = vi.fn(() => true);
    vi.stubGlobal('document', {
      createElement: () => fakeTextarea,
      body: { append: vi.fn() },
      execCommand,
    });

    expect(await mediaHandlers['clipboard:write']!({ text: 'copied!' }, SENDER)).toBeNull();
    expect(fakeTextarea.value).toBe('copied!');
    expect(removed).toBe(true);

    execCommand.mockReturnValueOnce(false);
    expect(() => mediaHandlers['clipboard:write']!({ text: 'fail' }, SENDER)).toThrow(
      'The clipboard refused the text',
    );
  });

  it('turns file errors into reasons in attempt() while rethrowing CodedError', async () => {
    expect(await attempt(() => Promise.resolve({ bytes: 5 }))).toEqual({ ok: true, bytes: 5 });
    expect(await attempt(() => Promise.reject(new TypeError('offline')))).toEqual({
      ok: false,
      reason: 'NETWORK_FAILED',
    });
    await expect(
      attempt(() => Promise.reject(new CodedError('folder-missing', 'gone'))),
    ).rejects.toBeInstanceOf(CodedError);
  });
});

describe('offscreen zip handlers', () => {
  it('opens an archive, deduplicates by link and content, closes to URL, and discards', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response('identical-bytes', { status: 200 })),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { id } = await zipHandlers['zip:open']!(undefined as never, SENDER);
    const first = await zipHandlers['zip:add']!(
      {
        id,
        path: 'chat/files/a.txt',
        source: { kind: 'url', url: 'https://files.test/a' },
      },
      SENDER,
    );
    expect(first).toMatchObject({ ok: true, bytes: 15 });

    // Same URL in same folder: deduplicated without fetching again.
    const sameLink = await zipHandlers['zip:add']!(
      {
        id,
        path: 'chat/files/b.txt',
        source: { kind: 'url', url: 'https://files.test/a' },
      },
      SENDER,
    );
    expect(sameLink).toMatchObject({ ok: true, bytes: 15, sameAs: 'chat/files/a.txt' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Different URL with identical content: deduplicated by content hash.
    const sameContent = await zipHandlers['zip:add']!(
      {
        id,
        path: 'chat/files/c.txt',
        source: { kind: 'url', url: 'https://files.test/different-url' },
      },
      SENDER,
    );
    expect(sameContent).toMatchObject({ ok: true, bytes: 15, sameAs: 'chat/files/a.txt' });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Closing to URL produces a fresh blob URL on every call.
    const url1 = await zipHandlers['zip:close-to-url']!({ id }, SENDER);
    const url2 = await zipHandlers['zip:close-to-url']!({ id }, SENDER);
    expect(url1.url).toMatch(/^blob:/);
    expect(url2.url).toMatch(/^blob:/);
    expect(url1.url).not.toBe(url2.url);
    URL.revokeObjectURL(url1.url);
    URL.revokeObjectURL(url2.url);

    // Discarding removes the archive; adding to an unknown archive throws archive-lost.
    expect(await zipHandlers['zip:discard']!({ id }, SENDER)).toBeNull();
    await expect(
      zipHandlers['zip:add']!(
        {
          id,
          path: 'x.md',
          source: { kind: 'text', text: 'x', mime: 'text/markdown' },
        },
        SENDER,
      ),
    ).rejects.toMatchObject({ code: 'archive-lost' });
  });
});
