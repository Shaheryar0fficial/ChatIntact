/** Content-script entrypoints for all six supported chat sites. */
import { AiStudioAdapter } from '../../adapters/aistudio/adapter';
import { ChatgptAdapter } from '../../adapters/chatgpt/adapter';
import { ClaudeAdapter } from '../../adapters/claude/adapter';
import { DeepseekAdapter } from '../../adapters/deepseek/adapter';
import { GeminiAdapter } from '../../adapters/gemini/adapter';
import { GrokAdapter } from '../../adapters/grok/adapter';
import type { PlatformAdapter } from '../../adapters/types';
import { mountPageButton } from '../../content/page-button';
import { showPanel } from '../../content/panel';
import type { ConversationOptions } from '../../model/conversation';
import type { Project, ProjectSummary } from '../../model/project';
import { CodedError } from '../../shared/errors';
import { handle, send, type Handlers } from '../../shared/messages';
import type { Platform } from '../../shared/platform';
import { coded, isAlive, listHandlers } from './page-common';

interface ProjectCapableAdapter extends PlatformAdapter {
  listProjects(): Promise<ProjectSummary[]>;
  getProject(id: string): Promise<Project>;
  getCurrentProject(): Promise<{ id: string; name: string } | null>;
}

const AISTUDIO_TIMEOUT_MS = 4_000;

const pageFetch = (input: string, init?: RequestInit) => fetch(input, init);
const pageHref = () => location.href;

function claimGuard(guardKey: string): boolean {
  const scope = window as unknown as Record<string, unknown>;
  const existing = scope[guardKey];
  if (typeof existing === 'function' && (existing as () => boolean)()) {
    return false;
  }
  scope[guardKey] = isAlive;
  return true;
}

function attachSiteBridge(
  platform: Platform,
  guardKey: string,
  createAdapter: () => PlatformAdapter,
  options: {
    passGetOptions?: boolean;
    extra?: Partial<Handlers<'content'>>;
    unsupported?: {
      searchMessage?: string;
      lookupMessage?: string;
      projectsMessage?: string;
    };
  } = {},
): void {
  if (!claimGuard(guardKey)) return;

  const adapter = createAdapter();
  const projectAdapter = adapter as Partial<ProjectCapableAdapter>;
  const searchMsg = options.unsupported?.searchMessage ?? 'No chat search on this platform';
  const lookupMsg = options.unsupported?.lookupMessage ?? 'No chat lookup on this platform';
  const projectsMsg = options.unsupported?.projectsMessage;

  const baseHandlers: Handlers<'content'> = {
    ping: () => ({ platform }),
    'conversation:current-id': () => ({ id: adapter.getCurrentConversationId() }),
    'conversation:get': ({ id, options: getOpts }: { id: string; options: ConversationOptions }) =>
      coded(() =>
        options.passGetOptions ? adapter.getConversation(id, getOpts) : adapter.getConversation(id),
      ),
    ...listHandlers(platform, adapter),
    'conversations:search': () => {
      throw new CodedError('platform-not-ready', searchMsg);
    },
    'conversations:search-stop': () => null,
    'conversations:lookup': () => {
      throw new CodedError('platform-not-ready', lookupMsg);
    },
    'projects:list': () => {
      if (projectsMsg || !projectAdapter.listProjects) {
        throw new CodedError('platform-not-ready', projectsMsg ?? 'No projects on this platform');
      }
      const list = projectAdapter.listProjects.bind(adapter);
      return coded(() => list());
    },
    'project:get': ({ id }) => {
      if (projectsMsg || !projectAdapter.getProject) {
        throw new CodedError('platform-not-ready', projectsMsg ?? 'No projects on this platform');
      }
      const get = projectAdapter.getProject.bind(adapter);
      return coded(() => get(id));
    },
    'project:current': () => {
      if (projectsMsg || !projectAdapter.getCurrentProject) {
        return null;
      }
      const current = projectAdapter.getCurrentProject.bind(adapter);
      return coded(() => current());
    },
    'panel:show': (view) => {
      showPanel(view);
      return null;
    },
    ...options.extra,
  };

  handle('content', baseHandlers);
  mountPageButton(() => adapter.getCurrentConversationId() !== null);
}

function collectPageScriptUrls(): string[] {
  const urls = new Set<string>();
  for (const el of document.querySelectorAll('script[src]')) {
    const src = (el as HTMLScriptElement).src;
    if (src) urls.add(src);
  }
  for (const entry of performance.getEntriesByType('resource')) {
    if (/\.js(?:\?|$)/i.test(entry.name)) {
      urls.add(entry.name);
    }
  }
  return Array.from(urls);
}

function readDeepseekToken(): string | null {
  try {
    const raw = localStorage.getItem('userToken');
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const value = (parsed as { value?: unknown }).value;
    return typeof value === 'string' && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

function loadAiStudioChatFromPage(id: string): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    const request = crypto.randomUUID();
    const origin = location.origin;
    let finished = false;

    const ask = () => {
      window.postMessage({ chatIntact: 'aistudio-get', request, id }, origin);
    };

    const done = (text: string | null) => {
      if (finished) return;
      finished = true;
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(text);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object') return;
      if (data.chatIntact === 'aistudio-loaded' && data.id === id) {
        ask();
        return;
      }
      if (
        data.chatIntact === 'aistudio-chat' &&
        data.request === request &&
        typeof data.text === 'string'
      ) {
        done(data.text);
      }
    };

    const timer = setTimeout(() => done(null), AISTUDIO_TIMEOUT_MS);
    window.addEventListener('message', onMessage);
    ask();
  });
}

export function initClaudeContent(): void {
  attachSiteBridge(
    'claude',
    '__aiChatExporterClaudeAlive',
    () => new ClaudeAdapter(pageFetch, pageHref, location.origin),
    { passGetOptions: true },
  );
}

export function initChatgptContent(): void {
  attachSiteBridge(
    'chatgpt',
    '__aiChatExporterChatgptAlive',
    () => new ChatgptAdapter(pageFetch, pageHref, location.origin),
    { passGetOptions: true },
  );
}

export function initGeminiContent(): void {
  let searchStopped = false;
  let gemini: GeminiAdapter | null = null;

  attachSiteBridge(
    'gemini',
    '__aiChatExporterGeminiAlive',
    () => {
      gemini = new GeminiAdapter(pageFetch, pageHref, location.origin);
      return gemini;
    },
    {
      extra: {
        'conversations:search': ({ knownIds, resume }) => {
          searchStopped = false;
          const adapter = gemini!;
          const language = document.documentElement.lang || navigator.language;
          return coded(() =>
            adapter.searchConversations(new Set(knownIds), {
              ...(resume ? { resume } : {}),
              language,
              shouldStop: () => searchStopped,
              onProgress: ({ found, queries, conversations, state }) => {
                void send('ui', 'search:progress', {
                  platform: 'gemini',
                  found,
                  queries,
                  conversations,
                  ...(state ? { state } : {}),
                }).catch(() => undefined);
              },
              scriptUrls: collectPageScriptUrls,
            }),
          );
        },
        'conversations:search-stop': () => {
          searchStopped = true;
          return null;
        },
        'conversations:lookup': ({ ids, atOnce }) =>
          coded(() => gemini!.lookupConversations(ids, atOnce)),
      },
    },
  );
}

export function initGrokContent(): void {
  attachSiteBridge(
    'grok',
    '__aiChatExporterGrokAlive',
    () =>
      new GrokAdapter(pageFetch, pageHref, location.origin, undefined, (url) => new WebSocket(url)),
  );
}

export function initDeepseekContent(): void {
  attachSiteBridge(
    'deepseek',
    '__aiChatExporterDeepseekAlive',
    () => new DeepseekAdapter(pageFetch, pageHref, readDeepseekToken, location.origin),
    {
      unsupported: {
        projectsMessage: 'DeepSeek has no projects',
      },
    },
  );
}

export function initAiStudioContent(): void {
  attachSiteBridge(
    'aistudio',
    '__chatIntactAiStudioAlive',
    () => new AiStudioAdapter(pageHref, loadAiStudioChatFromPage),
    {
      unsupported: {
        searchMessage: 'AI Studio has no chat search',
        lookupMessage: 'AI Studio has no chat lookup',
        projectsMessage: 'AI Studio has no projects',
      },
    },
  );
}
