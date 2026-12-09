/** The interface every site adapter offers to the rest of the extension. */
import type { Conversation, ConversationList, ConversationOptions } from '../model/conversation';
import type { Platform } from '../shared/platform';

export interface PlatformAdapter {
  readonly platform: Platform;

  /** The chat the open page shows, or null when it shows none. */
  getCurrentConversationId(): string | null;

  /**
   * Reads the site's chat list. `onProgress` hears how many chats are read so far;
   * `shouldStop` ends the walk after the current page; `known` (id to update time)
   * and `until` (ISO 8601) let it stop once it reaches chats the caller already has.
   */
  listConversations(
    onProgress?: (loaded: number) => void,
    shouldStop?: () => boolean,
    known?: ReadonlyMap<string, string | null>,
    until?: string,
  ): Promise<ConversationList>;

  /** Reads one chat in full. */
  getConversation(id: string, options?: ConversationOptions): Promise<Conversation>;

  /** A fresh link for one attachment, when the site offers one. */
  fileLink?(conversationId: string, attachmentId: string): Promise<string | null>;
}
