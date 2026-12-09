/** The `fetch` signature, so tests and adapters can pass their own. */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export interface Backoff {
  /** Extra attempts after the first (default 3). */
  retries?: number;
  /** First wait, doubled each attempt (default 1000 ms). */
  baseDelayMs?: number;
  /** First wait after status 429 (default: baseDelayMs). */
  rateLimitDelayMs?: number;
  /** How to wait; the default uses setTimeout. */
  sleep?: (ms: number) => Promise<void>;
}

/** A response that came back with a failing status. */
export class StatusError extends Error {
  readonly status: number;
  readonly url: string;
  override readonly name = 'HttpError';

  constructor(status: number, url: string) {
    super(`HTTP ${status} for ${url}`);
    this.status = status;
    this.url = url;
  }

  /** The service refused because the user isn't signed in or allowed. */
  get isAuth(): boolean {
    return this.status === 401 || this.status === 403;
  }
}

/** `fetch` rejects with a TypeError when the request never got an answer. */
export function isConnectionFailure(problem: unknown): boolean {
  return problem instanceof TypeError;
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Seconds from a numeric Retry-After header, or null when it gives none. */
function serverWait(headers: Headers): number | null {
  const seconds = Number(headers.get('Retry-After'));
  return seconds > 0 ? seconds : null;
}

/**
 * GETs (or whatever `init` says) a JSON document with the user's cookies, retrying
 * connection failures, 429 and 5xx answers with doubling waits.
 */
export async function getJson<T = unknown>(
  fetcher: Fetcher,
  url: string,
  init: RequestInit = {},
  backoff: Backoff = {},
): Promise<T> {
  const retries = backoff.retries ?? 3;
  const base = backoff.baseDelayMs ?? 1000;
  const throttled = backoff.rateLimitDelayMs ?? base;
  const sleep = backoff.sleep ?? pause;
  const request: RequestInit = { ...init, credentials: init.credentials ?? 'include' };

  for (let attempt = 0; ; attempt++) {
    const factor = 2 ** attempt;
    let response: Response;
    let body: unknown;
    try {
      response = await fetcher(url, request);
      if (response.ok) body = await response.json();
    } catch (problem) {
      if (!isConnectionFailure(problem) || attempt === retries) throw problem;
      await sleep(base * factor);
      continue;
    }
    if (response.ok) return body as T;

    const { status } = response;
    const worthRetrying = status === 429 || status >= 500;
    if (!worthRetrying || attempt >= retries) throw new StatusError(status, url);
    const fromServer = serverWait(response.headers);
    await sleep(
      fromServer !== null ? fromServer * 1000 : (status === 429 ? throttled : base) * factor,
    );
  }
}
