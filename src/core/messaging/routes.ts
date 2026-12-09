/**
 * Every message each part of the extension answers: for each target, each type
 * with the payload it takes (`ask`) and the value it answers with (`answer`).
 * The send functions and `handle` read these tables, so both ends are checked.
 */
import type { SweepState } from '../../adapters/gemini/search';
import type {
  Conversation,
  ConversationList,
  ConversationOptions,
  ConversationSummary,
} from '../../model/conversation';
import type { Project, ProjectSummary } from '../../model/project';
import type { Platform } from '../../shared/platform';
import type { TransferableSource } from '../../sinks/source';
import type {
  ChatOutline,
  CopyResult,
  ExportResult,
  JobStartItem,
  PanelView,
  WriteReply,
} from './shapes';

/** One message type: what goes out and what comes back. */
interface Route<Ask, Answer> {
  ask: Ask;
  answer: Answer;
}

/** The payload of a message that carries nothing. */
type Nothing = Record<string, never>;

type ProjectRef = { id: string; name: string } | null;

interface RegistryChat {
  id: string;
  title: string;
  updatedAt: string | null;
  missingFiles?: number;
  incomplete?: true;
}

interface BackgroundRoutes {
  'export:current': Route<{ tabId: number }, ExportResult>;
  'export:copy': Route<{ tabId: number }, CopyResult>;
  'export:this-tab': Route<{ withFiles?: boolean }, ExportResult>;
  'messages:open': Route<{ tabId?: number }, null>;
  'messages:list': Route<{ tabId: number }, ChatOutline>;
  'messages:export': Route<{ tabId: number; ids: string[]; withFiles: boolean }, ExportResult>;
  'messages:copy': Route<{ tabId: number; ids: string[] }, CopyResult>;
  'copy:this-tab': Route<Nothing, CopyResult>;
  'platform:tab': Route<{ platform: Platform }, { tabId: number; opened: boolean }>;
  'platform:tab-done': Route<{ tabId: number; opened: boolean }, null>;
  'projects:list': Route<{ platform: Platform }, ProjectSummary[]>;
  'project:of-tab': Route<{ tabId: number }, ProjectRef>;
  'job:start': Route<{ platform: Platform; items: JobStartItem[]; tabId?: number }, null>;
  'job:cancel': Route<Nothing, null>;
  'registry:count': Route<Nothing, { count: number }>;
  'registry:chats': Route<{ platform: Platform }, RegistryChat[]>;
  'registry:clear': Route<Nothing, null>;
  'open:options': Route<Nothing, null>;
  'obsidian:open': Route<{ path: string }, null>;
  'obsidian:check': Route<Nothing, { config: boolean }>;
}

type SearchEnd = 'exhausted' | 'stalled' | 'limit' | 'stopped';

interface ContentRoutes {
  ping: Route<Nothing, { platform: Platform }>;
  'conversations:list': Route<
    { known?: [string, string | null][]; until?: string },
    ConversationList
  >;
  'conversation:file-link': Route<
    { conversationId: string; attachmentId: string },
    { url: string | null }
  >;
  'conversations:list-stop': Route<Nothing, null>;
  'conversations:search': Route<
    { knownIds: string[]; resume?: SweepState },
    { conversations: ConversationSummary[]; queries: number; end: SearchEnd; state: SweepState }
  >;
  'conversations:search-stop': Route<Nothing, null>;
  'conversations:lookup': Route<
    { ids: string[]; atOnce?: number },
    { conversations: ConversationSummary[]; missing: string[]; failed: string[] }
  >;
  'projects:list': Route<Nothing, ProjectSummary[]>;
  'project:get': Route<{ id: string }, Project>;
  'project:current': Route<Nothing, ProjectRef>;
  'panel:show': Route<PanelView, null>;
  'conversation:current-id': Route<Nothing, { id: string | null }>;
  'conversation:get': Route<{ id: string; options: ConversationOptions }, Conversation>;
}

interface OffscreenRoutes {
  'blob:create': Route<{ text: string; mime: string }, { url: string }>;
  'docx:create': Route<{ markdown: string; title: string }, { url: string }>;
  'clipboard:write': Route<{ text: string }, null>;
  'blob:revoke': Route<{ url: string }, null>;
  'folder:prepare': Route<
    { folderPath: string; overwrite: boolean },
    { folder: string; folderPath: string }
  >;
  'folder:write': Route<{ path: string; source: TransferableSource }, WriteReply>;
  'folder:remove': Route<{ path: string }, WriteReply>;
  'folder:read': Route<{ path: string }, { text: string | null }>;
  'vault:rules': Route<Nothing, { name: string; appJson: string | null }>;
  'zip:open': Route<Nothing, { id: string }>;
  'zip:add': Route<{ id: string; path: string; source: TransferableSource }, WriteReply>;
  'zip:close-to-url': Route<{ id: string }, { url: string }>;
  'zip:close-to-folder': Route<
    { id: string; path: string; overwrite: boolean },
    { folder: string; path: string }
  >;
  'zip:discard': Route<{ id: string }, null>;
  'file:sniff': Route<{ url: string; keep: boolean }, { mime: string | null }>;
}

interface UiRoutes {
  'list:progress': Route<{ platform: Platform; loaded: number }, null>;
  'search:progress': Route<
    {
      platform: Platform;
      found: number;
      queries: number;
      conversations: ConversationSummary[];
      state?: SweepState;
    },
    null
  >;
}

export interface RouteTable {
  background: BackgroundRoutes;
  content: ContentRoutes;
  offscreen: OffscreenRoutes;
  ui: UiRoutes;
}

export type Target = keyof RouteTable;
export type TypeOf<T extends Target> = keyof RouteTable[T] & string;

type RouteOf<T extends Target, K extends TypeOf<T>> =
  RouteTable[T][K] extends Route<infer Ask, infer Answer> ? Route<Ask, Answer> : never;

export type AskOf<T extends Target, K extends TypeOf<T>> = RouteOf<T, K>['ask'];
export type AnswerOf<T extends Target, K extends TypeOf<T>> = RouteOf<T, K>['answer'];

/** The functions one part answers with; a part may leave some types out. */
export type Handlers<T extends Target> = {
  [K in TypeOf<T>]?: (
    payload: AskOf<T, K>,
    sender: chrome.runtime.MessageSender,
  ) => AnswerOf<T, K> | Promise<AnswerOf<T, K>>;
};
