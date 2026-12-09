/** Asking chat.deepseek.com for data: the bearer token, the envelope, the busy answers. */
import type { z } from 'zod';
import { getJson, StatusError, type Fetcher } from '../../core/net/fetch-json';
import { parseOrThrowFor } from '../errors';
import { DEEPSEEK_HOST } from './urls';
import { envelopeSchema } from './wire';

/** DeepSeek said no: its own code and message, not an HTTP status. */
export class RefusedError extends Error {
  override readonly name = 'RefusedError';

  constructor(
    where: string,
    readonly bizCode: number,
    readonly bizMsg: string,
  ) {
    super(`${DEEPSEEK_HOST} refused ${where}: ${bizCode} ${bizMsg}`);
  }
}

const CODE_TOKEN_REJECTED = 40003;
const CODE_TOO_OFTEN = 40029;
/** The busy answer is waited out this many times before the request gives up. */
const BUSY_WAITS = 4;

export class DeepseekClient {
  constructor(
    private readonly fetcher: Fetcher,
    private readonly origin: string,
    private readonly token: () => string | null,
    private readonly sleep: (ms: number) => Promise<void>,
  ) {}

  /** The `biz_data` of an answer to a GET of `path`, not yet checked. */
  fetchData(path: string, where: string): Promise<unknown> {
    return this.attempt(`${this.origin}${path}`, where, 0);
  }

  /** `fetchData`, checked against a schema (named `where` in a format error). */
  async fetch<T>(path: string, where: string, schema: z.ZodType<T>): Promise<T> {
    return parseOrThrowFor(DEEPSEEK_HOST, schema, await this.fetchData(path, where), where);
  }

  private async attempt(address: string, where: string, tried: number): Promise<unknown> {
    const token = this.token();
    if (!token) throw new StatusError(401, address);

    const answer = await getJson(this.fetcher, address, {
      headers: { authorization: `Bearer ${token}` },
    });
    const envelope = parseOrThrowFor(DEEPSEEK_HOST, envelopeSchema, answer, where);

    switch (envelope.code) {
      case CODE_TOKEN_REJECTED:
        throw new StatusError(401, address);
      case CODE_TOO_OFTEN:
        if (tried >= BUSY_WAITS) throw new StatusError(429, address);
        await this.sleep(2000 * 2 ** tried);
        return this.attempt(address, where, tried + 1);
      case 0:
        break;
      default:
        throw new RefusedError(where, envelope.code, envelope.msg);
    }

    const inner = envelope.data?.biz_code ?? 0;
    if (inner !== 0) throw new RefusedError(where, inner, envelope.data?.biz_msg ?? '');
    return envelope.data?.biz_data;
  }
}
