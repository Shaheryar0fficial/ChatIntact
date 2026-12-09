/**
 * Sending typed messages between the parts of the extension and answering them.
 * A message goes out as `{ target, type, payload }`; the answer comes back as
 * `{ ok: true, value }` or `{ ok: false, error, code? }`, and is unwrapped here so
 * callers get the value or an Error.
 */
import { errorCode, isUserOutcome } from '../../shared/errors';
import { errorMessage, log } from '../../shared/logger';
import type { AnswerOf, AskOf, Handlers, Target, TypeOf } from './routes';

type Reply = { ok: true; value: unknown } | { ok: false; error: string; code?: string };

function envelope(target: Target, type: string, payload: unknown) {
  return { target, type, payload };
}

/** The value of a reply, or the error it carries; `what` names the message for a missing reply. */
function unwrap<Value>(reply: unknown, what: string): Value {
  if (reply === undefined || reply === null) throw new Error(`No handler for ${what}`);
  const answer = reply as Reply;
  if (!answer.ok) {
    const failure = new Error(answer.error);
    if (answer.code) Object.assign(failure, { code: answer.code });
    throw failure;
  }
  return answer.value as Value;
}

/** Sends to the background, offscreen document or an extension page. */
export async function send<T extends Exclude<Target, 'content'>, K extends TypeOf<T>>(
  target: T,
  type: K,
  payload: AskOf<T, K>,
): Promise<AnswerOf<T, K>> {
  const reply: unknown = await chrome.runtime.sendMessage(envelope(target, type, payload));
  return unwrap<AnswerOf<T, K>>(reply, `${target}:${type}`);
}

/** Sends to the content script in one tab. */
export async function sendToTab<K extends TypeOf<'content'>>(
  tabId: number,
  type: K,
  payload: AskOf<'content', K>,
): Promise<AnswerOf<'content', K>> {
  const reply: unknown = await chrome.tabs.sendMessage(tabId, envelope('content', type, payload));
  return unwrap<AnswerOf<'content', K>>(reply, `content:${type} in tab ${tabId}`);
}

type AnyHandler = (payload: unknown, sender: chrome.runtime.MessageSender) => unknown;

/** Whether `message` looks like an envelope: an object with a target and a text type. */
function isEnvelope(
  message: unknown,
): message is { target: unknown; type: string; payload?: unknown } {
  if (typeof message !== 'object' || message === null) return false;
  if (!('target' in message) || !('type' in message)) return false;
  return typeof message.type === 'string';
}

async function answer(
  label: string,
  run: AnyHandler,
  payload: unknown,
  sender: chrome.runtime.MessageSender,
  respond: (reply: Reply) => void,
): Promise<void> {
  // Let the listener return first, so even a handler that throws at once answers later.
  await Promise.resolve();
  try {
    const value = await run(payload, sender);
    respond({ ok: true, value });
  } catch (error) {
    const code = errorCode(error);
    if (isUserOutcome(code)) log.info(`${label} failed`, error);
    else log.error(`${label} failed`, error);
    respond(
      code === 'failed'
        ? { ok: false, error: errorMessage(error) }
        : { ok: false, error: errorMessage(error), code },
    );
  }
}

/** Answers the messages sent to `target` with the given handlers. */
export function handle<T extends Target>(target: T, handlers: Handlers<T>): void {
  const table = handlers as Record<string, AnyHandler | undefined>;
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (!isEnvelope(message) || message.target !== target) return false;
    const run = table[message.type];
    if (!run) return false;
    void answer(`${target}:${message.type}`, run, message.payload, sender, sendResponse);
    return true;
  });
}
