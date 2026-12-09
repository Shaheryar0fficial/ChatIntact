/**
 * Turning a FileSource into a Blob: downloads with retries, fallbacks, a stall
 * watch, and a small memory of files fetched ahead of time.
 */
import { StatusError, isConnectionFailure, type Backoff, type Fetcher } from '../net/fetch-json';
import type { FileSource, SendableSource } from './file-source';

export type { SendableSource as TransferableSource };

/** A download that sends nothing new for this long is given up. */
export const STALL_MS = 60_000;

const PREFETCH_LIMIT = 20;

/* ------------------------------------------------------------------ errors */

/** A web page came back where a file was expected (usually: not signed in). */
export class SignInPageError extends Error {
  override readonly name = 'SignInPageError';
  constructor(readonly url: string) {
    super(`A web page came back instead of the file: ${url}`);
  }
}

/** The download went quiet and was aborted. */
export class StalledError extends Error {
  override readonly name = 'StalledError';
  constructor(readonly url: string) {
    super(`The download stopped for 60 s: ${url}`);
  }
}

/** Fewer bytes arrived than the service said the file has. */
export class IncompleteFileError extends Error {
  override readonly name = 'IncompleteFileError';
  constructor(
    readonly received: number,
    readonly expected: number,
  ) {
    super(`Only ${received} of ${expected} bytes arrived`);
  }
}

/** A file could not be written; `reason` is the short word the user sees explained. */
export class FileWriteError extends Error {
  override readonly name = 'FileWriteError';
  constructor(readonly reason: string) {
    super(`File not saved: ${reason}`);
  }
}

/** The short machine-readable word for why a file failed. */
export function failureReason(problem: unknown): string {
  if (problem instanceof StatusError) return `HTTP_${problem.status}`;
  if (problem instanceof SignInPageError) return 'SIGNIN_PAGE';
  if (problem instanceof IncompleteFileError) return 'INCOMPLETE';
  if (problem instanceof StalledError) return 'NETWORK_STALLED';
  if (problem instanceof TypeError) return 'NETWORK_FAILED';
  if (problem instanceof DOMException) return `FILE_${problem.name}`;
  if (problem instanceof Error) return problem.message;
  return String(problem);
}

/* --------------------------------------------------------------- prefetched */

/** Files downloaded ahead of the write that needs them, oldest first. */
const prefetched = new Map<string, Blob>();

/** Keeps `blob` for the next `sourceBlob` of `url`; only the 20 newest are kept. */
export function keepPrefetched(url: string, blob: Blob): void {
  prefetched.delete(url);
  prefetched.set(url, blob);
  for (const oldest of prefetched.keys()) {
    if (prefetched.size <= PREFETCH_LIMIT) break;
    prefetched.delete(oldest);
  }
}

/* ----------------------------------------------------------------- download */

export interface ReadOptions extends Backoff {
  stallMs?: number;
}

type Link = Extract<FileSource, { kind: 'url' }>;

/** Reads the whole body, calling `alive` whenever a chunk shows the download is moving. */
async function drain(response: Response, alive: () => void): Promise<Blob> {
  const type = response.headers.get('content-type') ?? '';
  if (!response.body) return response.blob();
  const reader = response.body.getReader();
  const pieces: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    pieces.push(value);
    alive();
  }
  return new Blob(pieces as BlobPart[], { type });
}

/** One try at one link, aborted if it goes quiet for `stallMs`. */
async function tryOnce(
  address: string,
  rejectHtml: boolean,
  fetcher: Fetcher,
  stallMs: number,
): Promise<Blob> {
  const abort = new AbortController();
  let quiet = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      quiet = true;
      abort.abort();
    }, stallMs);
  };
  watch();
  try {
    const response = await fetcher(address, { credentials: 'include', signal: abort.signal });
    if (!response.ok) throw new StatusError(response.status, address);
    const type = (response.headers.get('content-type') ?? '').toLowerCase();
    if (rejectHtml && type.startsWith('text/html')) throw new SignInPageError(address);
    return await drain(response, watch);
  } catch (problem) {
    throw quiet ? new StalledError(address) : problem;
  } finally {
    clearTimeout(timer);
  }
}

function worthRetrying(problem: unknown): boolean {
  if (isConnectionFailure(problem) || problem instanceof StalledError) return true;
  return problem instanceof StatusError && (problem.status === 429 || problem.status >= 500);
}

const waitFor = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** One link, retried with doubling pauses while the failure is worth another go. */
async function downloadLink(
  address: string,
  rejectHtml: boolean,
  fetcher: Fetcher,
  options: ReadOptions,
): Promise<Blob> {
  const { retries = 3, baseDelayMs = 1000, sleep = waitFor, stallMs = STALL_MS } = options;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await tryOnce(address, rejectHtml, fetcher, stallMs);
    } catch (problem) {
      if (!worthRetrying(problem) || attempt >= retries) throw problem;
      await sleep(baseDelayMs * 2 ** attempt);
    }
  }
}

async function readUrl(source: Link, fetcher: Fetcher, options: ReadOptions): Promise<Blob> {
  const ahead = prefetched.get(source.url);
  if (ahead) {
    prefetched.delete(source.url);
    return ahead;
  }
  const links = [source.url, ...(source.fallbacks ?? [])];
  const failures: unknown[] = [];
  for (const link of links) {
    try {
      const blob = await downloadLink(link, source.rejectHtml === true, fetcher, options);
      const wanted = source.expectedSize;
      if (wanted && blob.size < wanted) throw new IncompleteFileError(blob.size, wanted);
      return blob;
    } catch (problem) {
      failures.push(problem);
    }
  }
  // The first link's error is the one reported: it says why the best copy is missing.
  throw failures[0];
}

const globalFetch: Fetcher = (address, init) => fetch(address, init);

/** The bytes of a file source, as a Blob. */
export async function sourceBlob(
  source: FileSource,
  fetcher: Fetcher = globalFetch,
  options: ReadOptions = {},
): Promise<Blob> {
  switch (source.kind) {
    case 'blob':
      return source.blob;
    case 'text':
      return new Blob([source.text], { type: source.mime });
    case 'docx':
      throw new Error('A Word note is made by the offscreen document (offscreen/word-notes.ts)');
    case 'url':
      return readUrl(source, fetcher, options);
  }
}
