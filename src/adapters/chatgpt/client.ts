/** Asking chatgpt.com for data: the session token, pacing, and one retry after a 401. */
import { getJson, StatusError, type Fetcher } from '../../core/net/fetch-json';
import { parseOrThrowFor } from '../errors';
import { RequestPacer } from './pacing';
import { CHATGPT_HOST } from './urls';
import { sessionSchema } from './wire';
import type { z } from 'zod';

export class ChatgptClient {
  private readonly pacer: RequestPacer;
  private readonly paced: Fetcher;
  private token: Promise<string> | null = null;

  constructor(
    private readonly fetcher: Fetcher,
    private readonly origin: string,
    private readonly sleep: (ms: number) => Promise<void>,
    minGapMs: number,
  ) {
    this.pacer = new RequestPacer(minGapMs, sleep);
    this.paced = this.pacer.wrap(fetcher);
  }

  /** The sign-in token, read once and shared; a failed read is not kept. */
  private bearer(): Promise<string> {
    this.token ??= this.readSession().catch((problem: unknown) => {
      this.token = null;
      throw problem;
    });
    return this.token;
  }

  private async readSession(): Promise<string> {
    const address = `${this.origin}/api/auth/session`;
    const body = await getJson(this.fetcher, address);
    const { accessToken } = parseOrThrowFor(CHATGPT_HOST, sessionSchema, body, 'session');
    if (!accessToken) throw new StatusError(401, address);
    return accessToken;
  }

  /** The JSON answer to a GET of `path`, unchecked. */
  async get(path: string): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.bearer();
      try {
        return await getJson(
          this.paced,
          this.origin + path,
          { headers: { authorization: `Bearer ${token}` } },
          { retries: 4, rateLimitDelayMs: 15_000, sleep: this.sleep },
        );
      } catch (problem) {
        const expired = problem instanceof StatusError && problem.status === 401;
        if (!expired || attempt > 0) throw problem;
        this.token = null;
      }
    }
  }

  /** `get`, checked against a schema (named `where` in a format error). */
  async read<T>(path: string, where: string, schema: z.ZodType<T>): Promise<T> {
    return parseOrThrowFor(CHATGPT_HOST, schema, await this.get(path), where);
  }
}
