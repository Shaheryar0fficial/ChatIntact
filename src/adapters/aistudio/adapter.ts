import type { Conversation, ConversationList, ConversationSummary } from '../../model/conversation';
import { CodedError } from '../../shared/errors';
import { ChatNotFoundError } from '../errors';
import type { PlatformAdapter } from '../types';
import { promptIdOf, toConversation } from './normalize';

export const AISTUDIO_ORIGIN = 'https://aistudio.google.com';

/** `/u/1/prompts/<id>` → the prompt id; null for a new chat or another page. */
export function aiStudioPromptId(url: string): string | null {
  try {
    const { pathname } = new URL(url);
    const id = /^(?:\/u\/\d+)?\/prompts\/([A-Za-z0-9_-]{10,})\/?$/.exec(pathname)?.[1];
    return id && id !== 'new_chat' ? id : null;
  } catch {
    return null;
  }
}

/** The Google account of the page: 1 for `/u/1/…`, else 0. */
export function aiStudioAuthUser(url: string): number {
  try {
    return Number(/^\/u\/(\d+)\//.exec(new URL(url).pathname)?.[1] ?? 0);
  } catch {
    return 0;
  }
}

/**
 * Reads Google AI Studio. The chat is the one the page itself loaded: a small
 * script in the page (public/aistudio-hook.js) keeps AI Studio's own answer, and
 * `load` asks it for a chat by id. The extension makes no request to Google for
 * the chat, so it needs no sign-in data. Files kept in Google Drive are
 * downloaded later with the user's cookies, like Gemini's.
 */
export class AiStudioAdapter implements PlatformAdapter {
  readonly platform = 'aistudio' as const;

  constructor(
    private readonly currentUrl: () => string,
    private readonly load: (id: string) => Promise<string | null>,
  ) {}

  getCurrentConversationId(): string | null {
    return aiStudioPromptId(this.currentUrl());
  }

  /** AI Studio has no list ChatIntact can read without asking Google: only the open chat. */
  async listConversations(): Promise<ConversationList> {
    const id = this.getCurrentConversationId();
    if (!id) return { conversations: [] };
    try {
      const chat = await this.getConversation(id);
      const summary: ConversationSummary = {
        id: chat.id,
        platform: chat.platform,
        title: chat.title,
        createdAt: chat.createdAt,
        updatedAt: chat.updatedAt,
        url: chat.url,
      };
      return { conversations: [summary] };
    } catch {
      return { conversations: [] };
    }
  }

  async getConversation(id: string): Promise<Conversation> {
    const text = await this.load(id);
    if (!text) {
      if (this.getCurrentConversationId() !== id) throw new ChatNotFoundError('AI Studio', id);
      throw new CodedError(
        'reload-page',
        'The page loaded the chat before ChatIntact could read it',
      );
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new CodedError('format-changed', 'AI Studio sent a chat ChatIntact cannot read');
    }
    if (promptIdOf(data) !== id) throw new ChatNotFoundError('AI Studio', id);
    const url = this.currentUrl();
    const prefix = /^\/u\/\d+/.exec(new URL(url).pathname)?.[0] ?? '';
    return toConversation(data, {
      id,
      url: `${AISTUDIO_ORIGIN}${prefix}/prompts/${id}`,
      authUser: aiStudioAuthUser(url),
    });
  }
}
