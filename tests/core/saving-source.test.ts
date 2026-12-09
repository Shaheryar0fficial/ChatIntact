import { afterEach, describe, expect, it, vi } from 'vitest';
import { StatusError, type Fetcher } from '../../src/core/net/fetch-json';
import {
  FileWriteError,
  IncompleteFileError,
  STALL_MS,
  SignInPageError,
  StalledError,
  failureReason,
  keepPrefetched,
  sourceBlob,
} from '../../src/core/saving/blob-fetch';
import { textMime } from '../../src/core/saving/file-source';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('textMime', () => {
  it('picks MIME type by case-sensitive file extension', () => {
    expect(textMime('notes/report.html')).toBe('text/html');
    expect(textMime('export.json')).toBe('application/json');
    expect(textMime('chat.md')).toBe('text/markdown');
    expect(textMime('ARCHIVE.HTML')).toBe('text/markdown');
    expect(textMime('page.htm')).toBe('text/markdown');
    expect(textMime('data.JSON')).toBe('text/markdown');
    expect(textMime('plain')).toBe('text/markdown');
  });
});

describe('error classes and failureReason', () => {
  it('exposes contract names, messages, and fields', () => {
    const signIn = new SignInPageError('https://files.example/doc');
    expect(signIn.name).toBe('SignInPageError');
    expect(signIn.url).toBe('https://files.example/doc');
    expect(signIn.message).toBe(
      'A web page came back instead of the file: https://files.example/doc',
    );

    const stalled = new StalledError('https://files.example/slow');
    expect(stalled.name).toBe('StalledError');
    expect(stalled.url).toBe('https://files.example/slow');
    expect(stalled.message).toBe('The download stopped for 60 s: https://files.example/slow');

    const incomplete = new IncompleteFileError(12, 48);
    expect(incomplete.name).toBe('IncompleteFileError');
    expect(incomplete.received).toBe(12);
    expect(incomplete.expected).toBe(48);
    expect(incomplete.message).toBe('Only 12 of 48 bytes arrived');

    const writeErr = new FileWriteError('FILE_QuotaExceededError');
    expect(writeErr.name).toBe('FileWriteError');
    expect(writeErr.reason).toBe('FILE_QuotaExceededError');
    expect(writeErr.message).toBe('File not saved: FILE_QuotaExceededError');

    expect(STALL_MS).toBe(60_000);
  });

  it('maps each error kind to its machine-readable reason', () => {
    expect(failureReason(new StatusError(404, 'https://a.test/x'))).toBe('HTTP_404');
    expect(failureReason(new SignInPageError('https://a.test/x'))).toBe('SIGNIN_PAGE');
    expect(failureReason(new IncompleteFileError(3, 9))).toBe('INCOMPLETE');
    expect(failureReason(new StalledError('https://a.test/x'))).toBe('NETWORK_STALLED');
    expect(failureReason(new TypeError('Failed to fetch'))).toBe('NETWORK_FAILED');
    expect(failureReason(new DOMException('full', 'QuotaExceededError'))).toBe(
      'FILE_QuotaExceededError',
    );
    expect(failureReason(new Error('unexpected failure'))).toBe('unexpected failure');
    expect(failureReason('raw-reason')).toBe('raw-reason');
    expect(failureReason(42)).toBe('42');
  });
});

describe('sourceBlob', () => {
  it('handles blob, text, and docx sources directly', async () => {
    const original = new Blob(['abc'], { type: 'application/octet-stream' });
    expect(await sourceBlob({ kind: 'blob', blob: original })).toBe(original);

    const textBlob = await sourceBlob({
      kind: 'text',
      text: 'hello world',
      mime: 'text/plain',
    });
    expect(await textBlob.text()).toBe('hello world');
    expect(textBlob.type).toBe('text/plain');

    await expect(sourceBlob({ kind: 'docx', markdown: '# Hi', title: 'Hi' })).rejects.toThrow(
      'A Word note is made by the offscreen document (offscreen/word-notes.ts)',
    );
  });

  it('consumes prefetched blobs once and evicts the oldest past 20 entries', async () => {
    const fetchSpy = vi.fn<Fetcher>();
    const kept = new Blob(['cached-bytes']);
    keepPrefetched('https://cache.test/one', kept);

    const first = await sourceBlob(
      {
        kind: 'url',
        url: 'https://cache.test/one',
        expectedSize: 9999,
        fallbacks: ['https://cache.test/unused'],
      },
      fetchSpy,
    );
    expect(first).toBe(kept);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Eviction: storing 21 URLs drops the oldest unless promoted by re-storing.
    keepPrefetched('https://evict.test/0', new Blob(['zero']));
    for (let i = 1; i <= 19; i += 1) {
      keepPrefetched(`https://evict.test/${i}`, new Blob([`item-${i}`]));
    }
    // Promote entry 0 to newest, then add entry 20 so entry 1 is evicted instead of 0.
    keepPrefetched('https://evict.test/0', new Blob(['zero-promoted']));
    keepPrefetched('https://evict.test/20', new Blob(['twenty']));

    const promoted = await sourceBlob({ kind: 'url', url: 'https://evict.test/0' }, fetchSpy);
    expect(await promoted.text()).toBe('zero-promoted');
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockResolvedValueOnce(new Response('fresh-one'));
    const evicted = await sourceBlob({ kind: 'url', url: 'https://evict.test/1' }, fetchSpy);
    expect(await evicted.text()).toBe('fresh-one');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('sends credentials include and signal, rejects HTML when requested, and falls back', async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fetcher: Fetcher = (url, init) => {
      calls.push({ url, init });
      if (url === 'https://cdn.test/primary') {
        return Promise.resolve(
          new Response('<html>login</html>', {
            status: 200,
            headers: { 'content-type': 'TEXT/HTML; charset=utf-8' },
          }),
        );
      }
      if (url === 'https://cdn.test/short') {
        return Promise.resolve(new Response('tiny', { status: 200 }));
      }
      return Promise.resolve(
        new Response('complete-payload', {
          status: 200,
          headers: { 'content-type': 'image/png' },
        }),
      );
    };

    const blob = await sourceBlob(
      {
        kind: 'url',
        url: 'https://cdn.test/primary',
        fallbacks: ['https://cdn.test/short', 'https://cdn.test/good'],
        rejectHtml: true,
        expectedSize: 10,
      },
      fetcher,
      { retries: 0 },
    );

    expect(await blob.text()).toBe('complete-payload');
    expect(blob.type).toBe('image/png');
    expect(calls.map((c) => c.url)).toEqual([
      'https://cdn.test/primary',
      'https://cdn.test/short',
      'https://cdn.test/good',
    ]);
    for (const call of calls) {
      expect(Object.keys(call.init ?? {}).sort()).toEqual(['credentials', 'signal']);
      expect(call.init?.credentials).toBe('include');
      expect(call.init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('reports the first link error when all links fail', async () => {
    const fetcher: Fetcher = (url) => {
      if (url.endsWith('/first')) return Promise.resolve(new Response('missing', { status: 404 }));
      return Promise.resolve(new Response('forbidden', { status: 403 }));
    };

    await expect(
      sourceBlob(
        {
          kind: 'url',
          url: 'https://cdn.test/first',
          fallbacks: ['https://cdn.test/second'],
        },
        fetcher,
        { retries: 0 },
      ),
    ).rejects.toMatchObject({ status: 404, url: 'https://cdn.test/first' });
  });

  it('retries 429, 5xx, and network TypeErrors with exponential backoff, but not 404', async () => {
    const sleeps: number[] = [];
    let attempt = 0;
    const fetcher: Fetcher = () => {
      attempt += 1;
      if (attempt === 1) return Promise.reject(new TypeError('socket dropped'));
      if (attempt === 2) return Promise.resolve(new Response('busy', { status: 429 }));
      if (attempt === 3) return Promise.resolve(new Response('err', { status: 503 }));
      return Promise.resolve(new Response('finally-ok'));
    };

    const blob = await sourceBlob({ kind: 'url', url: 'https://retry.test/file' }, fetcher, {
      retries: 3,
      baseDelayMs: 50,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    });
    expect(await blob.text()).toBe('finally-ok');
    expect(sleeps).toEqual([50, 100, 200]);

    const noRetry = vi.fn<Fetcher>(() => Promise.resolve(new Response('gone', { status: 404 })));
    await expect(
      sourceBlob({ kind: 'url', url: 'https://retry.test/404' }, noRetry, {
        retries: 3,
        sleep: () => Promise.resolve(),
      }),
    ).rejects.toBeInstanceOf(StatusError);
    expect(noRetry).toHaveBeenCalledTimes(1);
  });

  it('restarts the stall timer on chunks and raises StalledError when quiet', async () => {
    vi.useFakeTimers();

    // Streaming response that stalls before completing
    const stalledFetcher: Fetcher = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      });

    const pending = sourceBlob({ kind: 'url', url: 'https://slow.test/hang' }, stalledFetcher, {
      retries: 0,
      stallMs: 100,
    });
    const assertion = expect(pending).rejects.toBeInstanceOf(StalledError);
    await vi.advanceTimersByTimeAsync(120);
    await assertion;

    // Response without a body stream falls back to response.blob()
    const bodyless = {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/plain' }),
      body: null,
      blob: () => Promise.resolve(new Blob(['no-stream'], { type: 'text/plain' })),
    } as unknown as Response;
    const got = await sourceBlob({ kind: 'url', url: 'https://slow.test/bodyless' }, () =>
      Promise.resolve(bodyless),
    );
    expect(await got.text()).toBe('no-stream');
  });
});
