/**
 * Gemini's `batchexecute` transport: page tokens, one request per RPC, and the
 * positional answer format. Failures become the shared adapter errors.
 */
import { PlatformBusyError, PlatformFormatError } from '../errors';
import { HttpError, type FetchLike } from '../../util/http';

const PLATFORM = 'gemini.google.com';
const RETRYABLE = new Set([8, 13, 14]);
const SIGNED_OUT = new Set([7, 16]);

/** The three values Google embeds in every page for the batchexecute call. */
export interface PageTokens {
  at: string;
  bl: string;
  sid: string;
}

export interface BatchOptions {
  accountPrefix?: string;
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** An RPC answer that carries a failure status instead of a payload. */
export class RpcStatusError extends Error {
  override readonly name = 'RpcStatusError';

  constructor(
    readonly rpcId: string,
    readonly status: number,
  ) {
    super(`${rpcId} failed with status ${status}`);
  }
}

/** An answer with no result line for the RPC asked. */
export class NoResultError extends Error {
  override readonly name = 'NoResultError';

  constructor(
    readonly rpcId: string,
    readonly shape: string,
  ) {
    super(`${rpcId}: no result in the answer (${shape})`);
  }
}

function firstValue(html: string, key: string): string | null {
  const found = new RegExp(`"${key}":"([^"]*)"`).exec(html);
  return found ? found[1]! : null;
}

/** The page tokens, or null when the page is the sign-in screen. */
export function parsePageTokens(html: string): PageTokens | null {
  const at = firstValue(html, 'SNlM0e');
  if (at === null || at === '') return null;
  return { at, bl: firstValue(html, 'cfb2h') ?? '', sid: firstValue(html, 'FdrFJe') ?? '' };
}

function envelopeShape(text: string): string {
  const entries: string[] = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('[')) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      entries.push('unparsed line');
      continue;
    }
    if (!Array.isArray(parsed)) continue;
    for (const item of parsed as unknown[]) {
      if (!Array.isArray(item)) continue;
      const entry = item as unknown[];
      const tag = entry[0];
      if (typeof tag !== 'string') continue;
      if (tag === 'wrb.fr') {
        entries.push(`wrb.fr:${String(entry[1])}`);
      } else {
        const json = JSON.stringify(entry);
        entries.push(json.length <= 120 ? json : tag);
      }
    }
  }
  return `${text.length} chars; ${entries.length ? entries.join(', ') : 'no envelope'}`;
}

function decidingItem(line: unknown, rpcId: string): unknown[] | null {
  if (!Array.isArray(line)) return null;
  for (const item of line as unknown[]) {
    if (!Array.isArray(item)) continue;
    const entry = item as unknown[];
    if (entry[0] === 'wrb.fr' && entry[1] === rpcId) return entry;
  }
  return null;
}

/** The payload of an RPC answer, or a `RpcStatusError` / `NoResultError`. */
export function parseBatchResponse(text: string, rpcId: string): unknown {
  for (const line of text.split('\n')) {
    if (!line.startsWith('[[')) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const item = decidingItem(parsed, rpcId);
    if (!item) continue;
    if (typeof item[2] === 'string') return JSON.parse(item[2]) as unknown;
    const status = item[5];
    if (Array.isArray(status) && typeof status[0] === 'number') {
      throw new RpcStatusError(rpcId, status[0]);
    }
    return null;
  }
  throw new NoResultError(rpcId, envelopeShape(text));
}

/** One RPC at a time over the batchexecute endpoint. */
export class BatchExecute {
  private readonly prefix: string;
  private readonly retries: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private tokens: PageTokens | null = null;
  private counter = 100000 + Math.floor(Math.random() * 800000);

  constructor(
    private readonly fetch: FetchLike,
    private readonly origin: string,
    options: BatchOptions = {},
  ) {
    this.prefix = options.accountPrefix ?? '';
    this.retries = options.retries ?? 3;
    this.sleep = options.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  }

  private appUrl(): string {
    return `${this.origin}${this.prefix}/app`;
  }

  private async readTokens(fresh: boolean): Promise<PageTokens> {
    if (this.tokens !== null && !fresh) return this.tokens;
    const url = this.appUrl();
    const response = await this.fetch(url, { credentials: 'include' });
    if (!response.ok) throw new HttpError(response.status, url);
    const tokens = parsePageTokens(await response.text());
    if (tokens === null) throw new HttpError(401, url);
    this.tokens = tokens;
    return tokens;
  }

  private endpoint(rpcId: string, sourcePath: string, tokens: PageTokens): string {
    this.counter += 1000;
    const query = new URLSearchParams();
    query.set('rpcids', rpcId);
    query.set('source-path', `${this.prefix}${sourcePath}`);
    query.set('bl', tokens.bl);
    query.set('f.sid', tokens.sid);
    query.set('hl', 'en');
    query.set('_reqid', String(this.counter));
    query.set('rt', 'c');
    return `${this.origin}${this.prefix}/_/BardChatUi/data/batchexecute?${query.toString()}`;
  }

  private bodyOf(rpcId: string, args: unknown, tokens: PageTokens): string {
    const form = new URLSearchParams();
    form.set('f.req', JSON.stringify([[[rpcId, JSON.stringify(args), null, 'generic']]]));
    form.set('at', tokens.at);
    return form.toString();
  }

  private settle(error: unknown, rpcId: string, attempt: number, retries: number): Promise<void> {
    if (!(error instanceof TypeError)) throw error;
    if (attempt >= retries) {
      throw new PlatformBusyError(PLATFORM, `${rpcId}: network error`);
    }
    return this.sleep(1000 * 2 ** attempt);
  }

  private payloadError(error: unknown, rpcId: string): never {
    if (error instanceof NoResultError) {
      console.info('[chatintact] Gemini answer without a result:', error.shape);
      throw new PlatformBusyError(PLATFORM, error.message);
    }
    if (error instanceof RpcStatusError) {
      if (SIGNED_OUT.has(error.status)) throw new HttpError(401, this.appUrl());
      throw new PlatformFormatError(PLATFORM, `${rpcId} (status ${error.status})`, error.message);
    }
    throw error;
  }

  async call(
    rpcId: string,
    args: unknown,
    sourcePath = '/app',
    options: { retries?: number } = {},
  ): Promise<unknown> {
    const retries = options.retries ?? this.retries;
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      let text: string;
      try {
        const tokens = await this.readTokens(refreshed && attempt !== 0);
        const url = this.endpoint(rpcId, sourcePath, tokens);
        const response = await this.fetch(url, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'x-same-domain': '1',
          },
          body: this.bodyOf(rpcId, args, tokens),
        });
        if (!response.ok) {
          if ((response.status === 400 || response.status === 401) && !refreshed) {
            refreshed = true;
            continue;
          }
          if ((response.status === 429 || response.status >= 500) && attempt < retries) {
            await this.sleep(1000 * 2 ** attempt);
            continue;
          }
          const base = url.split('?')[0] ?? url;
          throw new HttpError(response.status, base);
        }
        text = await response.text();
      } catch (error) {
        await this.settle(error, rpcId, attempt, retries);
        continue;
      }

      let payload: unknown;
      try {
        payload = parseBatchResponse(text, rpcId);
      } catch (error) {
        if (error instanceof NoResultError && attempt < retries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        if (error instanceof RpcStatusError && RETRYABLE.has(error.status) && attempt < retries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        if (error instanceof RpcStatusError && RETRYABLE.has(error.status)) {
          throw new PlatformBusyError(PLATFORM, `${rpcId} status ${error.status}`);
        }
        this.payloadError(error, rpcId);
      }
      return payload;
    }
  }
}
