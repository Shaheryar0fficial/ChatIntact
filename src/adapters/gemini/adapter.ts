/** Reading gemini.google.com: chats, Gems, notebooks and the search sweep. */
import type {
  Conversation,
  ConversationList as ChatListing,
  ConversationSummary as ChatHeader,
} from '../../model/conversation';
import type { Project, ProjectSummary } from '../../model/project';
import type { PlatformAdapter } from '../types';
import { ChatNotFoundError, PlatformBusyError } from '../errors';
import { fetchJson, HttpError, type FetchLike } from '../../util/http';
import { authUserOf } from './files';
import { BatchExecute } from './wire';
import {
  at,
  readGems,
  readHistoryPage,
  readListPage,
  readNotebook,
  readNotebooks,
  type GeminiFile,
  type ListEntry,
  type Notebook,
  type RawTurn,
} from './shapes';
import { toAttachment, toConversation, type ConversationMeta } from './chat';
import { GEMINI_ORIGIN, accountPrefixOf, geminiConversationId, geminiNotebookId } from './urls';
import {
  discoverSignature,
  readSearchAnswer,
  seedWords,
  sweepSearch,
  type FoundHit,
  type SearchEnd,
  type SearchHit,
  type SweepProgress,
  type SweepState,
} from './search';

const PLATFORM = 'gemini.google.com';
const LIST_PAGE_SIZE = 100;
const MAX_LIST_PAGES = 1000;
const MAX_HISTORY_PAGES = 500;
const LIST_FILTER = [null, null, 1, null, null, null, null, null, null, 1] as const;
const LIST_PAUSES = [0, 2000, 5000, 10000, 15000, 20000] as const;
const HISTORY_PAUSES = [0, 5000, 15000] as const;
const LOOKUP_AT_ONCE = 4;
const BUILTIN_SIGNATURE = '2/1WOulVvi5r/XWfTFME3C9xCWS+73dSMylIpoowlouEk=';
const SEARCH_ORIGINS = [
  GEMINI_ORIGIN,
  'https://www.gstatic.com',
  'https://gemini.gstatic.com',
] as const;

/** The words one search found, and how much of the history that covered. */
export interface SearchOptions {
  maxQueries?: number;
  resume?: SweepState;
  language?: string;
  onProgress?: (progress: SearchProgress) => void;
  shouldStop?: () => boolean;
  scriptUrls?: () => readonly string[];
}

export interface SearchProgress {
  found: number;
  queries: number;
  conversations: ChatHeader[];
  state?: SweepState;
}

export interface SearchResult {
  conversations: ChatHeader[];
  queries: number;
  end: SearchEnd;
  state: SweepState;
}

function busyOf(error: unknown): PlatformBusyError | null {
  if (error instanceof PlatformBusyError) return error;
  if (error instanceof HttpError && !error.isAuth) {
    return new PlatformBusyError(PLATFORM, error.message);
  }
  return null;
}

/** A page read through its pause list; only busy failures are retried. */
async function pageWithRetry<T>(
  pauses: readonly number[],
  read: () => Promise<T>,
  sleep: (ms: number) => Promise<void>,
): Promise<T> {
  let last: PlatformBusyError | null = null;
  for (const pause of pauses) {
    if (pause !== 0) await sleep(pause);
    try {
      return await read();
    } catch (error) {
      const busy = busyOf(error);
      if (busy === null) throw error;
      last = busy;
    }
  }
  throw last ?? new PlatformBusyError(PLATFORM, 'page failed');
}

function firstErrors(answer: unknown): unknown {
  const first = Array.isArray(answer) ? (answer as unknown[])[0] : undefined;
  if (first === null || typeof first !== 'object') return undefined;
  return (first as Record<string, unknown>)['errors'];
}

export class GeminiAdapter implements PlatformAdapter {
  readonly platform = 'gemini' as const;

  private readonly batch: BatchExecute;
  private readonly prefix: string;
  private readonly sleep: (ms: number) => Promise<void>;
  private gemNamePromise: Promise<Map<string, string>> | null = null;
  private signature: string | null = null;

  constructor(
    private readonly fetch: FetchLike,
    private readonly currentUrl: () => string,
    private readonly origin = GEMINI_ORIGIN,
    sleep?: (ms: number) => Promise<void>,
  ) {
    this.prefix = accountPrefixOf(currentUrl());
    this.sleep = sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
    this.batch = new BatchExecute(fetch, origin, {
      accountPrefix: this.prefix,
      sleep: this.sleep,
    });
  }

  getCurrentConversationId(): string | null {
    return geminiConversationId(this.currentUrl());
  }

  private chatUrl(id: string, gemId: string | null): string {
    const gem = gemId !== null && gemId !== '' && !gemId.startsWith('notebooks/');
    return gem
      ? `${this.origin}${this.prefix}/gem/${gemId}/${id}`
      : `${this.origin}${this.prefix}/app/${id}`;
  }

  private projectName(names: Map<string, string>, gemId: string | null): string | undefined {
    if (gemId === null) return undefined;
    const name = names.get(gemId) ?? gemId;
    return name === '' ? undefined : name;
  }

  private gemNames(): Promise<Map<string, string>> {
    this.gemNamePromise ??= this.loadGemNames();
    return this.gemNamePromise;
  }

  private async loadGemNames(): Promise<Map<string, string>> {
    const [premade, own, notebooks] = await Promise.all([
      this.safeGems([1, ['en'], 0]),
      this.safeGems([2, ['en'], 0]),
      this.safeNotebooks([2, ['en'], 0, null, [2]]),
    ]);
    const names = new Map<string, string>();
    for (const [id, name] of premade) names.set(id, name);
    for (const [id, name] of own) names.set(id, name);
    for (const notebook of notebooks) names.set(`notebooks/${notebook.id}`, notebook.name);
    return names;
  }

  private async safeGems(args: unknown): Promise<Map<string, string>> {
    try {
      return readGems(await this.batch.call('CNgdBe', args));
    } catch {
      return new Map();
    }
  }

  private async safeNotebooks(args: unknown): Promise<Notebook[]> {
    try {
      return readNotebooks(await this.batch.call('CNgdBe', args));
    } catch {
      return [];
    }
  }

  async listConversations(
    onProgress?: (loaded: number) => void,
    shouldStop?: () => boolean,
    known?: ReadonlyMap<string, string | null>,
    until?: string,
  ): Promise<ChatListing> {
    const names = await this.gemNames();
    const conversations: ChatHeader[] = [];
    const seen = new Set<string>();
    let token: string | null = null;

    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      if (page > 0 && shouldStop?.()) {
        return { conversations, incomplete: { loaded: conversations.length, stopped: true } };
      }

      let pageData: { entries: ListEntry[]; next: string | null };
      try {
        const answer = await pageWithRetry(
          LIST_PAUSES,
          () =>
            this.batch.call('MaZiqc', [LIST_PAGE_SIZE, token, LIST_FILTER], '/app', { retries: 0 }),
          this.sleep,
        );
        pageData = readListPage(answer);
      } catch (error) {
        if (error instanceof PlatformBusyError) {
          if (conversations.length === 0) throw error;
          return { conversations, incomplete: { loaded: conversations.length } };
        }
        throw error;
      }
      const { entries, next } = pageData;

      let reachedKnown = false;
      let reachedUntil = false;
      for (const entry of entries) {
        if (entry.pinned) continue;
        if (known?.has(entry.id) === true && known.get(entry.id) === entry.updatedAt) {
          reachedKnown = true;
        }
        if (
          until !== undefined &&
          until !== '' &&
          entry.updatedAt !== null &&
          entry.updatedAt < until
        ) {
          reachedUntil = true;
        }
      }

      for (const entry of entries) {
        if (seen.has(entry.id)) continue;
        seen.add(entry.id);
        const summary: ChatHeader = {
          id: entry.id,
          platform: 'gemini',
          title: entry.title,
          createdAt: null,
          updatedAt: entry.updatedAt,
          url: this.chatUrl(entry.id, entry.gemId),
        };
        const project = this.projectName(names, entry.gemId);
        if (project !== undefined) summary.project = project;
        conversations.push(summary);
      }

      onProgress?.(conversations.length);
      if (reachedKnown || reachedUntil) return { conversations, reachedKnown: true };
      if (next === null || entries.length === 0) break;
      token = next;
    }

    return { conversations };
  }

  private async listEntry(id: string): Promise<ListEntry | null> {
    const answer = await this.batch.call('MaZiqc', [1, null, [null, null, 1, null, 1, `c_${id}`]]);
    return readListPage(answer).entries.find((entry) => entry.id === id) ?? null;
  }

  async lookupConversations(
    ids: readonly string[],
    atOnce = LOOKUP_AT_ONCE,
  ): Promise<{ conversations: ChatHeader[]; missing: string[]; failed: string[] }> {
    const names = await this.gemNames();
    const slots: Array<ChatHeader | null> = ids.map(() => null);
    const missing: string[] = [];
    const failed: string[] = [];
    let next = 0;

    const worker = async (): Promise<void> => {
      for (;;) {
        const index = next++;
        if (index >= ids.length) return;
        const id = ids[index]!;
        try {
          const entry = await this.listEntry(id);
          if (entry === null) {
            missing.push(id);
            continue;
          }
          const summary: ChatHeader = {
            id: entry.id,
            platform: 'gemini',
            title: entry.title,
            createdAt: null,
            updatedAt: entry.updatedAt,
            url: this.chatUrl(entry.id, entry.gemId),
            fromTakeout: true,
          };
          const project = this.projectName(names, entry.gemId);
          if (project !== undefined) summary.project = project;
          slots[index] = summary;
        } catch (error) {
          if (busyOf(error) !== null) {
            failed.push(id);
            continue;
          }
          throw error;
        }
      }
    };

    await Promise.all(Array.from({ length: Math.max(1, atOnce) }, () => worker()));
    return {
      conversations: slots.filter((slot): slot is ChatHeader => slot !== null),
      missing,
      failed,
    };
  }

  async getConversation(id: string): Promise<Conversation> {
    const [entry, history] = await Promise.all([this.listEntry(id), this.readHistory(id)]);
    if (history.turns.length === 0 && entry === null) {
      throw new ChatNotFoundError(PLATFORM, id);
    }

    const gemId = entry?.gemId ?? null;
    const meta: ConversationMeta = {
      id,
      title: entry?.title ?? '',
      updatedAt: entry?.updatedAt ?? null,
      url: this.chatUrl(id, gemId),
      authUser: authUserOf(this.prefix),
    };
    if (gemId !== null && gemId !== '') {
      const name = (await this.gemNames()).get(gemId) ?? gemId;
      if (name !== '') meta.gem = name;
    }
    if (history.incomplete) meta.incomplete = true;
    return toConversation(history.turns, meta);
  }

  private async readHistory(id: string): Promise<{ turns: RawTurn[]; incomplete?: true }> {
    const pages: RawTurn[][] = [];
    let token: string | null = null;

    for (let page = 0; page < MAX_HISTORY_PAGES; page++) {
      let answer: unknown;
      try {
        answer = await pageWithRetry(
          HISTORY_PAUSES,
          () =>
            this.batch.call('hNvQHb', [`c_${id}`, 10, token, 1, [1], [4], null, 1], `/app/${id}`),
          this.sleep,
        );
      } catch (error) {
        if (error instanceof PlatformBusyError) {
          if (page === 0) throw error;
          return { turns: pages.flat().reverse(), incomplete: true };
        }
        throw error;
      }

      if (answer === null) break;
      const parsed = readHistoryPage(answer, `hNvQHb[${page}]`);
      pages.push(parsed.turns);
      if (parsed.next === null || parsed.turns.length === 0) break;
      token = parsed.next;
    }

    return { turns: pages.flat().reverse() };
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const answer = await this.batch.call('CNgdBe', [2, ['en'], 0, null, [2]]);
    return readNotebooks(answer).map((notebook) => this.projectSummary(notebook));
  }

  private projectSummary(notebook: Notebook): ProjectSummary {
    return {
      id: notebook.id,
      platform: 'gemini',
      name: notebook.name,
      description: '',
      createdAt: notebook.createdAt,
      updatedAt: notebook.updatedAt,
      url: `${this.origin}${this.prefix}/notebook/${notebook.id}`,
      knowledgeCount: notebook.sources.length,
    };
  }

  async getProject(id: string): Promise<Project> {
    const answer = await this.batch.call(
      'HcT8bb',
      [`notebooks/${id}`, ['en'], 1],
      `/notebook/${id}`,
    );
    const notebook = readNotebook(at(answer, 0));
    if (notebook === null) throw new ChatNotFoundError(PLATFORM, `notebooks/${id}`);

    const conversations: ChatHeader[] = [];
    let token: string | null = null;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const pageAnswer = await this.batch.call(
        'MaZiqc',
        [20, token, [null, null, 1, `notebooks/${id}`, 1]],
        `/notebook/${id}`,
      );
      const parsed = readListPage(pageAnswer);
      for (const entry of parsed.entries) {
        conversations.push({
          id: entry.id,
          platform: 'gemini',
          title: entry.title,
          createdAt: null,
          updatedAt: entry.updatedAt,
          url: this.chatUrl(entry.id, entry.gemId),
          project: notebook.name,
        });
      }
      if (parsed.next === null || parsed.entries.length === 0) break;
      token = parsed.next;
    }

    const authUser = authUserOf(this.prefix);
    const knowledge = notebook.sources.map((source) => {
      const file: GeminiFile = { kind: 0, name: source.name || 'source' };
      if (source.mime !== undefined) file.mime = source.mime;
      return toAttachment(file, source.id, 'project-knowledge', authUser);
    });

    return {
      ...this.projectSummary(notebook),
      instructions: '',
      knowledge,
      conversations,
    };
  }

  async getCurrentProject(): Promise<{ id: string; name: string } | null> {
    const url = this.currentUrl();
    let notebookId = geminiNotebookId(url);

    if (notebookId === null) {
      const chatId = geminiConversationId(url);
      if (chatId === null) return null;
      const entry = await this.listEntry(chatId);
      const gemId = entry?.gemId ?? null;
      if (gemId === null || !gemId.startsWith('notebooks/')) return null;
      notebookId = gemId.slice('notebooks/'.length);
    }

    const answer = await this.batch.call(
      'HcT8bb',
      [`notebooks/${notebookId}`, ['en'], 1],
      `/notebook/${notebookId}`,
    );
    const notebook = readNotebook(at(answer, 0));
    return notebook === null ? null : { id: notebook.id, name: notebook.name };
  }

  async searchConversations(
    known: ReadonlySet<string>,
    options: SearchOptions = {},
  ): Promise<SearchResult> {
    let signature = this.signature ?? BUILTIN_SIGNATURE;
    let rediscovered = false;

    const ask = (word: string, sig: string): Promise<unknown> => {
      const variables = JSON.stringify({
        includeEnterpriseStatus: true,
        query: word,
        queryEmpty: false,
      });
      const query = new URLSearchParams({ query_signature: sig, variables });
      const url = `${this.origin}${this.prefix}/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery?${query.toString()}`;
      return fetchJson(this.fetch, url, {}, { sleep: this.sleep });
    };

    const rediscover = async (): Promise<string> => {
      if (rediscovered) throw new PlatformBusyError(PLATFORM, 'search query not found');
      rediscovered = true;
      const found = await discoverSignature(
        this.fetch,
        options.scriptUrls?.() ?? [],
        SEARCH_ORIGINS,
      );
      if (found === null || found === signature) {
        throw new PlatformBusyError(PLATFORM, 'search query not found');
      }
      this.signature = found;
      return found;
    };

    const search = async (word: string): Promise<SearchHit[]> => {
      for (;;) {
        let answer: unknown;
        try {
          answer = await ask(word, signature);
        } catch (error) {
          if (!(error instanceof HttpError) || error.status >= 500 || error.isAuth) throw error;
          signature = await rediscover();
          continue;
        }
        if (firstErrors(answer)) {
          signature = await rediscover();
          continue;
        }
        return readSearchAnswer(answer);
      }
    };

    const summary = (hit: FoundHit): ChatHeader => ({
      id: hit.id,
      platform: 'gemini',
      title: hit.title,
      createdAt: null,
      updatedAt: hit.timestamp,
      url: this.chatUrl(hit.id, null),
      foundBySearch: true,
    });

    const result = await sweepSearch(search, {
      known,
      sleep: this.sleep,
      seeds: seedWords(options.language),
      ...(options.resume ? { resume: options.resume } : {}),
      ...(options.maxQueries !== undefined && options.maxQueries !== 0
        ? { maxQueries: options.maxQueries }
        : {}),
      ...(options.onProgress
        ? {
            onProgress: (progress: SweepProgress) =>
              options.onProgress?.({
                found: progress.found,
                queries: progress.queries,
                conversations: progress.hits.map(summary),
                ...(progress.state ? { state: progress.state } : {}),
              }),
          }
        : {}),
      ...(options.shouldStop ? { shouldStop: options.shouldStop } : {}),
    });

    return {
      conversations: result.hits.map(summary),
      queries: result.queries,
      end: result.end,
      state: result.state,
    };
  }
}
