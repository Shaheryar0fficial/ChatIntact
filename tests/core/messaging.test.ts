import { afterEach, describe, expect, it, vi } from 'vitest';
import { handle, send, sendToTab } from '../../src/core/messaging/bus';
import { MAX_LISTED_FAILURES } from '../../src/core/messaging/shapes';

type Listener = (message: unknown, sender: unknown, respond: (reply: unknown) => void) => unknown;

function fakeRuntime(reply?: unknown) {
  const listeners: Listener[] = [];
  const runtimeSend = vi.fn(() => Promise.resolve(reply));
  const tabSend = vi.fn(() => Promise.resolve(reply));
  vi.stubGlobal('chrome', {
    runtime: {
      sendMessage: runtimeSend,
      onMessage: { addListener: (l: Listener) => listeners.push(l) },
    },
    tabs: { sendMessage: tabSend },
  });
  return { listeners, runtimeSend, tabSend };
}

/** Lets queued promise work finish. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sending', () => {
  it('lists at most 50 failures', () => {
    expect(MAX_LISTED_FAILURES).toBe(50);
  });

  it('wraps the payload in an envelope and returns the value', async () => {
    const fake = fakeRuntime({ ok: true, value: { count: 3 } });
    await expect(send('background', 'registry:count', {})).resolves.toEqual({ count: 3 });
    expect(fake.runtimeSend).toHaveBeenCalledWith({
      target: 'background',
      type: 'registry:count',
      payload: {},
    });
  });

  it('says which message had no handler', async () => {
    fakeRuntime(undefined);
    await expect(send('offscreen', 'zip:open', {})).rejects.toThrow(
      'No handler for offscreen:zip:open',
    );
    fakeRuntime(null);
    await expect(sendToTab(12, 'ping', {})).rejects.toThrow(
      'No handler for content:ping in tab 12',
    );
  });

  it('turns a failure reply into an Error, with a code only when there is one', async () => {
    fakeRuntime({ ok: false, error: 'went wrong', code: 'rate-limited' });
    const coded = await send('background', 'job:cancel', {}).catch((e: unknown) => e);
    expect(coded).toBeInstanceOf(Error);
    expect(coded).toMatchObject({ message: 'went wrong', code: 'rate-limited' });

    fakeRuntime({ ok: false, error: 'plain', code: '' });
    const plain = await send('background', 'job:cancel', {}).catch((e: unknown) => e);
    expect((plain as Error).message).toBe('plain');
    expect('code' in (plain as object)).toBe(false);
  });

  it('sends to a tab with the content target', async () => {
    const fake = fakeRuntime({ ok: true, value: { platform: 'claude' } });
    await expect(sendToTab(7, 'ping', {})).resolves.toEqual({ platform: 'claude' });
    expect(fake.tabSend).toHaveBeenCalledWith(7, { target: 'content', type: 'ping', payload: {} });
  });
});

describe('handling', () => {
  function deliver(listener: Listener, message: unknown) {
    const replies: unknown[] = [];
    const returned = listener(message, { id: 'tester' }, (r) => replies.push(r));
    return { returned, replies };
  }

  it('ignores messages that are not for it or not envelopes', () => {
    const fake = fakeRuntime();
    handle('offscreen', { 'zip:open': () => ({ id: 'z' }) });
    const [listener] = fake.listeners;
    for (const message of [
      null,
      'zip:open',
      { type: 'zip:open' },
      { target: 'offscreen' },
      { target: 'offscreen', type: 5 },
      { target: 'background', type: 'zip:open' },
      { target: 'offscreen', type: 'zip:discard' },
    ]) {
      expect(deliver(listener!, message).returned).toBe(false);
    }
  });

  it('answers later with the handler value', async () => {
    const fake = fakeRuntime();
    const seen: unknown[] = [];
    handle('offscreen', {
      'blob:revoke': (payload, sender) => {
        seen.push([payload, sender]);
        return null;
      },
    });
    const { returned, replies } = deliver(fake.listeners[0]!, {
      target: 'offscreen',
      type: 'blob:revoke',
      payload: { url: 'blob:1' },
    });
    expect(returned).toBe(true);
    expect(replies).toEqual([]);
    expect(seen).toEqual([]);
    await settle();
    expect(seen).toEqual([[{ url: 'blob:1' }, { id: 'tester' }]]);
    expect(replies).toEqual([{ ok: true, value: null }]);
  });

  it('reports a handler that throws at once, without the default code', async () => {
    const fake = fakeRuntime();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    handle('background', {
      'job:cancel': () => {
        throw new Error('broke');
      },
    });
    const { returned, replies } = deliver(fake.listeners[0]!, {
      target: 'background',
      type: 'job:cancel',
      payload: {},
    });
    expect(returned).toBe(true);
    await settle();
    expect(replies).toEqual([{ ok: false, error: 'broke' }]);
    expect(errors).toHaveBeenCalled();
  });

  it('passes a code along and logs a user outcome quietly', async () => {
    const fake = fakeRuntime();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    handle('background', {
      'job:cancel': () =>
        Promise.reject(Object.assign(new Error('nope'), { code: 'save-cancelled' })),
    });
    const { replies } = deliver(fake.listeners[0]!, {
      target: 'background',
      type: 'job:cancel',
      payload: {},
    });
    await settle();
    expect(replies).toEqual([{ ok: false, error: 'nope', code: 'save-cancelled' }]);
    expect(errors).not.toHaveBeenCalled();
  });
});
