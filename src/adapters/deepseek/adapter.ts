/** The DeepSeek reader: lists chats, reads one chat's history, renews file links. */
import type { Fetcher } from '../../core/net/fetch-json';
import type { Conversation, ConversationList } from '../../model/conversation';
import { ChatNotFoundError } from '../errors';
import type { PlatformAdapter } from '../types';
import { growTree, modeOf } from './branches';
import { DeepseekClient, RefusedError } from './client';
import { ChatListWalk, MAX_PAGES } from './listing';
import { toMessage } from './turns';
import {
  chatAddress,
  DEEPSEEK_FILES_ORIGIN,
  DEEPSEEK_HOST,
  DEEPSEEK_ORIGIN,
  deepseekConversationId,
  deepseekFileUrl,
  isoFromSeconds,
} from './urls';
import { filesAnswerSchema, historySchema, type History } from './wire';

const wait = (ms: number) => new Promise<void>((resume) => setTimeout(resume, ms));

export class DeepseekAdapter implements PlatformAdapter {
  readonly platform = 'deepseek';
  private readonly client: DeepseekClient;

  constructor(
    fetchFn: Fetcher,
    private readonly currentUrl: () => string | null,
    token: () => string | null,
    private readonly origin = DEEPSEEK_ORIGIN,
    private readonly filesOrigin = DEEPSEEK_FILES_ORIGIN,
    sleep: (ms: number) => Promise<void> = wait,
  ) {
    this.client = new DeepseekClient(fetchFn, origin, token, sleep);
  }

  getCurrentConversationId(): string | null {
    return deepseekConversationId(this.currentUrl());
  }

  async listConversations(
    onProgress?: (loaded: number) => void,
    shouldStop?: () => boolean,
  ): Promise<ConversationList> {
    const walk = new ChatListWalk(this.client, this.origin);
    for (let page = 0; page < MAX_PAGES && !walk.done; page++) {
      if (page > 0 && shouldStop?.()) {
        const loaded = walk.found.length;
        return { conversations: walk.found, incomplete: { loaded, stopped: true } };
      }
      await walk.readNextPage();
      onProgress?.(walk.found.length);
    }
    return { conversations: walk.found };
  }

  async getConversation(id: string): Promise<Conversation> {
    const history = await this.readHistory(id);
    const { chat_session: session } = history;
    const tree = growTree(session, history.chat_messages);
    const mode = modeOf(session, tree.visible);
    const convert = (list: typeof tree.visible) => list.map((m) => toMessage(m, this.filesOrigin));

    return {
      id: session.id,
      platform: this.platform,
      title: session.title,
      createdAt: isoFromSeconds(session.inserted_at),
      updatedAt: isoFromSeconds(session.updated_at),
      url: chatAddress(this.origin, id),
      messages: convert(tree.visible),
      branches: tree.limbs.map((limb) => ({
        forkAfterMessageId: limb.from === null ? null : String(limb.from),
        messages: convert(limb.messages),
      })),
      ...(mode === null ? {} : { model: mode }),
    };
  }

  private async readHistory(id: string): Promise<History> {
    const path = `/api/v0/chat/history_messages?chat_session_id=${encodeURIComponent(id)}`;
    return this.client.fetch(path, 'history_messages', historySchema).catch((problem: unknown) => {
      const unknownChat = problem instanceof RefusedError && /chat session/i.test(problem.bizMsg);
      throw unknownChat ? new ChatNotFoundError(DEEPSEEK_HOST, id) : problem;
    });
  }

  async fileLink(_conversationId: string, attachmentId: string): Promise<string | null> {
    const ask = new URLSearchParams({ file_ids: attachmentId });
    const { files } = await this.client.fetch(
      `/api/v0/file/fetch_files?${ask}`,
      'fetch_files',
      filesAnswerSchema,
    );
    const wanted = files.find((file) => file.id === attachmentId);
    return wanted?.signed_path
      ? deepseekFileUrl(wanted.signed_path, wanted.is_image, this.filesOrigin)
      : null;
  }
}
