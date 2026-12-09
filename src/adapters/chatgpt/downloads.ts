/** Finding the address a file of a chat can be fetched from. */
import { StatusError } from '../../core/net/fetch-json';
import { parseOrThrowFor } from '../errors';
import { log } from '../../shared/logger';
import type { ChatgptClient } from './client';
import { CHATGPT_HOST } from './urls';
import { downloadSchema } from './wire';

/** Where a file of a chat lives on the server. */
export type FileRef =
  { kind: 'file'; fileId: string } | { kind: 'sandbox'; messageId: string; path: string };

function requestPath(conversationId: string | null, ref: FileRef): string | null {
  if (ref.kind === 'file') {
    const query = new URLSearchParams();
    if (conversationId) query.set('conversation_id', conversationId);
    query.set('inline', 'false');
    return `/backend-api/files/download/${encodeURIComponent(ref.fileId)}?${query}`;
  }
  if (!conversationId) return null;
  const query = new URLSearchParams({ message_id: ref.messageId, sandbox_path: ref.path });
  return `/backend-api/conversation/${conversationId}/interpreter/download?${query}`;
}

/**
 * A fresh link to a file, or null when ChatGPT will not give one. A refusal other than
 * "sign in again" or "slow down" only costs this file its link.
 */
export async function downloadUrl(
  client: ChatgptClient,
  origin: string,
  conversationId: string | null,
  ref: FileRef,
): Promise<string | null> {
  const path = requestPath(conversationId, ref);
  if (path === null) return null;

  let body: unknown;
  try {
    body = await client.get(path);
  } catch (problem) {
    const refused =
      problem instanceof StatusError && problem.status !== 401 && problem.status !== 429;
    if (!refused) throw problem;
    log.info('ChatGPT file link not given', problem.status);
    return null;
  }

  const answer = parseOrThrowFor(CHATGPT_HOST, downloadSchema, body, 'files.download');
  if (answer.status !== 'success' || !answer.download_url) {
    log.info('ChatGPT file link not given', answer.error_code ?? answer.status);
    return null;
  }
  return new URL(answer.download_url, origin).href;
}
