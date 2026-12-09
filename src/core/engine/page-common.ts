/** Shared helpers for chat-site content scripts: liveness check, error mapping, and list handlers. */
import { ChatNotFoundError, PlatformBusyError, PlatformFormatError } from '../../adapters/errors';
import type { PlatformAdapter } from '../../adapters/types';
import { CodedError } from '../../shared/errors';
import { send, type Handlers } from '../../shared/messages';
import type { Platform } from '../../shared/platform';
import { HttpError } from '../../util/http';

/** True while this content script belongs to a live extension context. */
export function isAlive(): boolean {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

/** Converts adapter/HTTP failures into user-facing CodedErrors where applicable. */
export function toCodedError(error: unknown): unknown {
  if (error instanceof HttpError) {
    if (error.isAuth) return new CodedError('not-signed-in', error.message);
    if (error.status === 429) return new CodedError('rate-limited', error.message);
    if (error.status === 404) return new CodedError('chat-not-found', error.message);
  }
  if (error instanceof PlatformFormatError) {
    return new CodedError('format-changed', error.path);
  }
  if (error instanceof PlatformBusyError) {
    return new CodedError('platform-busy', error.message);
  }
  if (error instanceof ChatNotFoundError) {
    return new CodedError('chat-not-found', error.message);
  }
  return error;
}

/** Runs an async adapter operation and rethrows any mapped CodedError. */
export async function coded<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (err) {
    throw toCodedError(err);
  }
}

/** Builds the three list/file-link content message handlers sharing a stop flag. */
export function listHandlers(
  platform: Platform,
  adapter: PlatformAdapter,
): Pick<
  Handlers<'content'>,
  'conversations:list' | 'conversations:list-stop' | 'conversation:file-link'
> {
  let stopRequested = false;

  return {
    'conversations:list': ({ known, until }) => {
      stopRequested = false;
      const knownMap = known ? new Map<string, string | null>(known) : undefined;
      return coded(() =>
        adapter.listConversations(
          (loaded) => {
            void send('ui', 'list:progress', { platform, loaded }).catch(() => undefined);
          },
          () => stopRequested,
          knownMap,
          until,
        ),
      );
    },
    'conversations:list-stop': () => {
      stopRequested = true;
      return null;
    },
    'conversation:file-link': ({ conversationId, attachmentId }) =>
      coded(async () => {
        const url = adapter.fileLink ? await adapter.fileLink(conversationId, attachmentId) : null;
        return { url };
      }),
  };
}
