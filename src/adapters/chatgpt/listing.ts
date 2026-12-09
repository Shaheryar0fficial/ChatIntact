/** Reading the chat list: the history in overlapping pages, then each project's chats. */
import { StatusError } from '../../core/net/fetch-json';
import type { ConversationList, ConversationSummary } from '../../model/conversation';
import { log } from '../../shared/logger';
import type { ChatgptClient } from './client';
import type { ProjectDirectory } from './projects';
import { chatAddress } from './urls';
import { chatPageSchema, type ChatItem } from './wire';

const PAGE_SIZE = 100;
/** Pages start this far apart, so each overlaps the one before and nothing slips between. */
const PAGE_STRIDE = 95;
const MAX_PAGES = 500;

/** A time of the list: text as it is, seconds as ISO. */
export function listTime(value: string | number | null): string | null {
  return typeof value === 'number' ? new Date(value * 1000).toISOString() : value;
}

type Extra = Partial<Pick<ConversationSummary, 'archived' | 'project'>>;

export class ChatListReader {
  private readonly byId = new Map<string, ConversationSummary>();

  constructor(
    private readonly client: ChatgptClient,
    private readonly projects: ProjectDirectory,
    private readonly origin: string,
    private readonly onProgress: ((loaded: number) => void) | undefined,
    private readonly shouldStop: (() => boolean) | undefined,
  ) {}

  private stopped(): boolean {
    return this.byId.size > 0 && this.shouldStop?.() === true;
  }

  private partial(): ConversationList {
    return {
      conversations: [...this.byId.values()],
      incomplete: { loaded: this.byId.size, stopped: true },
    };
  }

  /** Adds a chat, or only the extra marks when it is already there. */
  add(item: ChatItem, extra: Extra = {}): void {
    const known = this.byId.get(item.id);
    if (known) {
      Object.assign(known, extra);
      return;
    }
    this.byId.set(item.id, {
      id: item.id,
      platform: 'chatgpt',
      title: item.title ?? '',
      createdAt: listTime(item.create_time),
      updatedAt: listTime(item.update_time),
      url: chatAddress(this.origin, item.id),
      ...extra,
    });
  }

  private async readPage(offset: number, archived: boolean): Promise<number> {
    const flag = archived ? '&is_archived=true' : '';
    const page = await this.client.read(
      `/backend-api/conversations?offset=${offset}&limit=${PAGE_SIZE}&order=updated${flag}`,
      'conversations',
      chatPageSchema,
    );
    for (const item of page.items) this.add(item, archived ? { archived: true } : {});
    this.onProgress?.(this.byId.size);
    return page.items.length;
  }

  /** Reads every page of one kind of history; returns how many pages had a full load. */
  private async readHistory(archived: boolean): Promise<{ full: number; stopped: boolean }> {
    let full = 0;
    while (full < MAX_PAGES) {
      if (this.stopped()) return { full, stopped: true };
      const count = await this.readPage(full * PAGE_STRIDE, archived);
      if (count < PAGE_SIZE) break;
      full += 1;
    }
    return { full, stopped: false };
  }

  private async readProjects(): Promise<ConversationList | null> {
    if (this.stopped()) return this.partial();
    for (const project of await this.projects.all()) {
      if (this.stopped()) return this.partial();
      await this.projects.chatsOf(project.id, (item) => this.add(item, { project: project.name }));
      this.onProgress?.(this.byId.size);
    }
    return null;
  }

  async read(): Promise<ConversationList> {
    for (const archived of [false, true]) {
      const { full, stopped } = await this.readHistory(archived);
      if (stopped) return this.partial();
      // Chats updated while the pages were being read move to the front: look again.
      if (!archived && full > 0) {
        if (this.stopped()) return this.partial();
        await this.readPage(0, false);
      }
    }

    try {
      const early = await this.readProjects();
      if (early) return early;
    } catch (problem) {
      if (problem instanceof StatusError && problem.isAuth) throw problem;
      log.warn('ChatGPT projects not read', problem);
    }
    return { conversations: [...this.byId.values()] };
  }
}
