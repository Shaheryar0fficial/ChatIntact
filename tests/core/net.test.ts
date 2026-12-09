import { describe, expect, it } from 'vitest';
import {
  getJson,
  isConnectionFailure,
  StatusError,
  type Fetcher,
} from '../../src/core/net/fetch-json';

type Step = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

function scripted(...steps: Step[]) {
  const calls: RequestInit[] = [];
  const fetcher: Fetcher = (_url, init) => {
    calls.push(init ?? {});
    const step = steps.shift();
    if (!step) throw new Error('no more steps');
    if (step instanceof Error) return Promise.reject(step);
    return Promise.resolve(
      new Response(step.body === undefined ? null : JSON.stringify(step.body), {
        status: step.status,
        ...(step.headers ? { headers: step.headers } : {}),
      }),
    );
  };
  return { fetcher, calls };
}

function recorder() {
  const waits: number[] = [];
  return { waits, sleep: (ms: number) => (waits.push(ms), Promise.resolve()) };
}

describe('StatusError', () => {
  it('describes the failure', () => {
    const e = new StatusError(403, 'https://svc.example/x');
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('HttpError');
    expect(e.message).toBe('HTTP 403 for https://svc.example/x');
    expect(e.isAuth).toBe(true);
    expect(new StatusError(404, 'u').isAuth).toBe(false);
    expect(new StatusError(401, 'u').isAuth).toBe(true);
  });
});

describe('isConnectionFailure', () => {
  it('is true only for TypeError', () => {
    expect(isConnectionFailure(new TypeError('Failed to fetch'))).toBe(true);
    expect(isConnectionFailure(new Error('x'))).toBe(false);
    expect(isConnectionFailure('x')).toBe(false);
  });
});

describe('getJson', () => {
  it('returns the body and sends cookies unless told otherwise', async () => {
    const { fetcher, calls } = scripted(
      { status: 200, body: { pages: 3 } },
      { status: 200, body: 1 },
    );
    expect(await getJson(fetcher, 'u')).toEqual({ pages: 3 });
    await getJson(fetcher, 'u', { credentials: 'omit', method: 'POST' });
    expect(calls[0]?.credentials).toBe('include');
    expect(calls[1]).toMatchObject({ credentials: 'omit', method: 'POST' });
  });

  it('backs off on 5xx and 429, honouring Retry-After', async () => {
    const { fetcher } = scripted(
      { status: 502 },
      { status: 429 },
      { status: 503, headers: { 'Retry-After': '7' } },
      { status: 200, body: 'done' },
    );
    const { waits, sleep } = recorder();
    const answer = await getJson(
      fetcher,
      'u',
      {},
      { baseDelayMs: 10, rateLimitDelayMs: 50, sleep },
    );
    expect(answer).toBe('done');
    expect(waits).toEqual([10, 100, 7000]);
  });

  it('gives up after the retries with the status', async () => {
    const { fetcher } = scripted({ status: 500 }, { status: 500 }, { status: 500 });
    const { waits, sleep } = recorder();
    const run = getJson(
      fetcher,
      'https://svc.example/y',
      {},
      { retries: 2, baseDelayMs: 3, sleep },
    );
    await expect(run).rejects.toMatchObject({ name: 'HttpError', status: 500 });
    expect(waits).toEqual([3, 6]);
  });

  it('does not retry other failing statuses', async () => {
    const { fetcher, calls } = scripted({ status: 404 });
    await expect(getJson(fetcher, 'u', {}, { sleep: recorder().sleep })).rejects.toBeInstanceOf(
      StatusError,
    );
    expect(calls).toHaveLength(1);
  });

  it('retries connection failures but not other errors', async () => {
    const { waits, sleep } = recorder();
    const flaky = scripted(new TypeError('offline'), { status: 200, body: [1] });
    expect(await getJson(flaky.fetcher, 'u', {}, { baseDelayMs: 5, sleep })).toEqual([1]);
    expect(waits).toEqual([5]);

    const broken = scripted(new RangeError('odd'));
    await expect(getJson(broken.fetcher, 'u', {}, { sleep })).rejects.toThrow('odd');
  });

  it('rethrows a connection failure on the last attempt', async () => {
    const { sleep } = recorder();
    const { fetcher } = scripted(new TypeError('a'), new TypeError('b'));
    await expect(getJson(fetcher, 'u', {}, { retries: 1, sleep })).rejects.toThrow('b');
  });
});
