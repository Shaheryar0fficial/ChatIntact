/** Projects (a platform's folders of chats with shared knowledge files). */
import type { ChatFile, ChatHeader, ServiceId, Stamp } from './chat';

export interface CollectionHeader {
  id: string;
  platform: ServiceId;
  name: string;
  description: string;
  createdAt: Stamp;
  updatedAt: Stamp;
  url: string;
  knowledgeCount?: number;
}

export interface Collection extends CollectionHeader {
  instructions: string;
  knowledge: ChatFile[];
  /** Newest first. */
  conversations: ChatHeader[];
}
