/** Walking DeepSeek's chat list, a page at a time, as the sidebar shows it. */
import type { ConversationSummary } from '../../model/conversation';
import type { DeepseekClient } from './client';
import { chatAddress, isoFromSeconds } from './urls';
import { sessionPageSchema, type Session } from './wire';

export const MAX_PAGES = 200;
const PAGE_SIZE = 100;

export function summaryOf(session: Session, origin: string): ConversationSummary {
  return {
    id: session.id,
    platform: 'deepseek',
    title: session.title,
    createdAt: isoFromSeconds(session.inserted_at),
    updatedAt: isoFromSeconds(session.updated_at),
    url: chatAddress(origin, session.id),
  };
}

/** Reads pages until the list runs out, nothing new turns up, or the caller stops. */
export class ChatListWalk {
  readonly found: ConversationSummary[] = [];
  private readonly ids = new Set<string>();
  private cursor = 'lte_cursor.pinned=false';
  private more = true;

  constructor(
    private readonly client: DeepseekClient,
    private readonly origin: string,
  ) {}

  get done(): boolean {
    return !this.more;
  }

  async readNextPage(): Promise<void> {
    const page = await this.client.fetch(
      `/api/v0/chat_session/fetch_page?count=${PAGE_SIZE}&${this.cursor}`,
      'fetch_page',
      sessionPageSchema,
    );
    // A page starts at the last chat of the one before, so that one comes up twice.
    const added = page.chat_sessions.filter((session) => !this.ids.has(session.id));
    for (const session of added) {
      this.ids.add(session.id);
      this.found.push(summaryOf(session, this.origin));
    }

    const last = page.chat_sessions.at(-1);
    this.more = page.has_more && last !== undefined && added.length > 0;
    if (this.more && last) {
      this.cursor = `lte_cursor.pinned=${last.pinned}&lte_cursor.updated_at=${last.updated_at}`;
    }
  }
}
