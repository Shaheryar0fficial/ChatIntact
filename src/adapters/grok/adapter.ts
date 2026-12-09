/** Reading grok.com: chats, projects, and Grok Bots. */
import type {
  ConversationList as ChatListing,
  ConversationSummary as ChatHeader,
  Conversation,
} from '../../model/conversation';
import type { Project, ProjectSummary } from '../../model/project';
import type { PlatformAdapter } from '../types';
import { ChatNotFoundError, parseOrThrowFor } from '../errors';
import { fetchJson, HttpError, type FetchLike } from '../../util/http';
import { log } from '../../shared/logger';
import type { OpenBotSocket } from './gateway';
import { withBotConnection, BotGatewayError } from './gateway';
import { botSummary, transcriptMessages } from './transcript';
import { fileSource, toConversation, workspaceName } from './thread';
import {
  GROK_ASSETS_ORIGIN,
  GROK_ORIGIN,
  grokBotAgentId,
  grokBotChatId,
  grokConversationId,
  grokProjectId,
  parseGrokUrl,
} from './urls';
import {
  agentListSchema,
  assetPageSchema,
  conversationEnvelopeSchema,
  conversationPageSchema,
  responseNodePageSchema,
  responsePageSchema,
  transcriptSchema,
  workspacePageSchema,
  workspaceSchema,
  type Agent,
  type Asset,
  type ConversationMeta,
  type Response,
  type Workspace,
} from './wire';

const PLATFORM = 'grok.com';
const CHAT_PAGE = 60;
const PROJECT_PAGE = 50;
const ASSET_PAGE = 100;
const RESPONSE_BATCH = 100;
const MAX_CHAT_PAGES = 200;

function chatListUrl(origin: string, token: string | null, workspaceId?: string): string {
  const query = new URLSearchParams({ pageSize: String(CHAT_PAGE) });
  if (workspaceId) query.set('workspaceId', workspaceId);
  if (token) query.set('pageToken', token);
  return `${origin}/rest/app-chat/conversations?${query.toString()}`;
}

function workspaceListUrl(origin: string, token: string | null): string {
  const query = new URLSearchParams({
    pageSize: String(PROJECT_PAGE),
    orderBy: 'ORDER_BY_LAST_USE_TIME',
    kind: 'WORKSPACE_KIND_ALL',
  });
  if (token) query.set('pageToken', token);
  return `${origin}/rest/workspaces?${query.toString()}`;
}

function assetListUrl(origin: string, workspaceId: string, token: string | null): string {
  const query = new URLSearchParams({
    pageSize: String(ASSET_PAGE),
    orderBy: 'ORDER_BY_LAST_USE_TIME',
    workspaceId,
  });
  if (token) query.set('pageToken', token);
  return `${origin}/rest/assets?${query.toString()}`;
}

export class GrokAdapter implements PlatformAdapter {
  readonly platform = 'grok' as const;

  constructor(
    private readonly fetch: FetchLike,
    private readonly currentUrl: () => string,
    private readonly origin = GROK_ORIGIN,
    private readonly assetsOrigin = GROK_ASSETS_ORIGIN,
    private readonly openBotSocket: OpenBotSocket | null = null,
  ) {}

  private get(url: string): Promise<unknown> {
    return fetchJson(this.fetch, url);
  }

  private post(url: string, body: unknown): Promise<unknown> {
    return fetchJson(this.fetch, url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  private header(chat: ConversationMeta, project?: string): ChatHeader {
    return {
      platform: 'grok',
      id: chat.conversationId,
      url: `${this.origin}/c/${chat.conversationId}`,
      title: chat.title,
      updatedAt: chat.modifyTime ?? null,
      createdAt: chat.createTime ?? null,
      ...(project ? { project } : {}),
    };
  }

  private async chatPages(workspaceId?: string): Promise<ConversationMeta[]> {
    const chats: ConversationMeta[] = [];
    let token: string | null = null;
    for (let page = 0; page < MAX_CHAT_PAGES; page++) {
      const url = chatListUrl(this.origin, token, workspaceId);
      const parsed = parseOrThrowFor(
        PLATFORM,
        conversationPageSchema,
        await this.get(url),
        'conversations',
      );
      chats.push(...parsed.conversations);
      token = parsed.nextPageToken ?? null;
      if (!token || parsed.conversations.length === 0) break;
    }
    return chats;
  }

  private async projects(): Promise<Workspace[]> {
    const projects: Workspace[] = [];
    let token: string | null = null;
    for (;;) {
      const url = workspaceListUrl(this.origin, token);
      const parsed = parseOrThrowFor(
        PLATFORM,
        workspacePageSchema,
        await this.get(url),
        'workspaces',
      );
      projects.push(...parsed.workspaces);
      token = parsed.nextPageToken ?? null;
      if (!token || parsed.workspaces.length === 0) break;
    }
    return projects;
  }

  async listConversations(
    onProgress: (loaded: number) => void = () => {},
    shouldStop: () => boolean = () => false,
  ): Promise<ChatListing> {
    const seen = new Set<string>();
    const conversations: ChatHeader[] = [];
    let token: string | null = null;

    for (let page = 0; page < MAX_CHAT_PAGES; page++) {
      if (page > 0 && shouldStop()) {
        return { conversations, incomplete: { stopped: true, loaded: conversations.length } };
      }
      const url = chatListUrl(this.origin, token);
      const parsed = parseOrThrowFor(
        PLATFORM,
        conversationPageSchema,
        await this.get(url),
        'conversations',
      );
      for (const chat of parsed.conversations) {
        if (seen.has(chat.conversationId)) continue;
        seen.add(chat.conversationId);
        conversations.push(this.header(chat, workspaceName(chat.workspaces)));
      }
      onProgress(conversations.length);
      token = parsed.nextPageToken ?? null;
      if (!token || parsed.conversations.length === 0) break;
    }

    try {
      for (const project of await this.projects()) {
        const name = project.name.trim();
        for (const chat of await this.chatPages(project.workspaceId)) {
          const found = conversations.find((item) => item.id === chat.conversationId);
          if (found && name) found.project = name;
        }
      }
    } catch (error) {
      if (error instanceof HttpError && error.isAuth) throw error;
      log.warn('Grok projects not read', error);
    }

    if (this.openBotSocket) {
      try {
        const agents = await withBotConnection(this.openBotSocket, this.origin, async (bot) =>
          parseOrThrowFor(
            PLATFORM,
            agentListSchema,
            await bot.command('listAgents', {}),
            'listAgents',
          ),
        );
        for (const agent of agents) {
          const summary = botSummary(agent, this.origin);
          if (!conversations.some((item) => item.id === summary.id)) {
            conversations.push(summary);
          }
        }
      } catch (error) {
        log.warn('Grok Bots not read', error);
      }
    }

    return { conversations };
  }

  async getConversation(id: string): Promise<Conversation> {
    const agentId = grokBotAgentId(id);
    if (agentId !== null && agentId !== '') return this.botConversation(agentId);
    return this.chatConversation(id);
  }

  private async chatConversation(id: string): Promise<Conversation> {
    const metaUrl = `${this.origin}/rest/app-chat/conversations_v2/${id}?includeWorkspaces=true&includeTaskResult=true`;
    const nodeUrl = `${this.origin}/rest/app-chat/conversations/${id}/response-node`;
    const [metaRaw, nodeRaw] = await Promise.all([this.get(metaUrl), this.get(nodeUrl)]);
    const meta = parseOrThrowFor(
      PLATFORM,
      conversationEnvelopeSchema,
      metaRaw,
      'conversations_v2',
    ).conversation;
    const nodes = parseOrThrowFor(
      PLATFORM,
      responseNodePageSchema,
      nodeRaw,
      'response-node',
    ).responseNodes;

    const responses: Response[] = [];
    const loadUrl = `${this.origin}/rest/app-chat/conversations/${id}/load-responses`;
    for (let start = 0; start < nodes.length; start += RESPONSE_BATCH) {
      const responseIds = nodes.slice(start, start + RESPONSE_BATCH).map((node) => node.responseId);
      const page = parseOrThrowFor(
        PLATFORM,
        responsePageSchema,
        await this.post(loadUrl, { responseIds }),
        'load-responses',
      );
      responses.push(...page.responses);
    }

    const address = parseGrokUrl(this.currentUrl());
    return toConversation(meta, nodes, responses, {
      url: `${this.origin}/c/${id}`,
      assetsOrigin: this.assetsOrigin,
      responseId: address?.id === id ? address.responseId : null,
    });
  }

  private async botConversation(agentId: string): Promise<Conversation> {
    if (!this.openBotSocket) throw new ChatNotFoundError(PLATFORM, grokBotChatId(agentId));
    return withBotConnection(this.openBotSocket, this.origin, async (bot) => {
      const agents = parseOrThrowFor(
        PLATFORM,
        agentListSchema,
        await bot.command('listAgents', {}),
        'listAgents',
      );
      const agent = agents.find((item) => item.id.toLowerCase() === agentId.toLowerCase());
      if (!agent) throw new ChatNotFoundError(PLATFORM, grokBotChatId(agentId));

      let raw: unknown;
      try {
        raw = await bot.command('getAgentTranscript', { id: agent.id }, agent.id);
      } catch (error) {
        if (!(error instanceof BotGatewayError) || !error.reason) throw error;
        raw = await bot.command('getAgentTranscriptTail', { id: agent.id, limit: 200 }, agent.id);
      }
      const transcript = parseOrThrowFor(
        PLATFORM,
        transcriptSchema,
        Array.isArray(raw) ? { entries: raw } : raw,
        'getAgentTranscript',
      );
      return {
        ...botSummary(agent, this.origin),
        messages: transcriptMessages(transcript.entries),
        branches: [],
      };
    });
  }

  async listProjects(): Promise<ProjectSummary[]> {
    return (await this.projects()).map((workspace) => ({
      platform: 'grok',
      id: workspace.workspaceId,
      name: workspace.name,
      description: '',
      createdAt: workspace.createTime ?? null,
      updatedAt: workspace.lastUseTime ?? null,
      url: `${this.origin}/project/${workspace.workspaceId}`,
    }));
  }

  async getProject(id: string): Promise<Project> {
    const url = `${this.origin}/rest/workspaces/${id}`;
    let raw: unknown;
    try {
      raw = await this.get(url);
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        throw new ChatNotFoundError(PLATFORM, id);
      }
      throw error;
    }
    const workspace = parseOrThrowFor(PLATFORM, workspaceSchema, raw, 'workspace');

    const knowledge: Project['knowledge'] = [];
    let token: string | null = null;
    for (;;) {
      const assetUrl = assetListUrl(this.origin, id, token);
      const page = parseOrThrowFor(PLATFORM, assetPageSchema, await this.get(assetUrl), 'assets');
      knowledge.push(
        ...page.assets.filter((asset) => asset.isDeleted !== true).map((asset) => this.file(asset)),
      );
      token = page.nextPageToken ?? null;
      if (!token || page.assets.length === 0) break;
    }

    const chats = (await this.chatPages(id)).map((chat) => this.header(chat, workspace.name));
    const summary: ProjectSummary = {
      platform: 'grok',
      id: workspace.workspaceId,
      name: workspace.name,
      description: '',
      createdAt: workspace.createTime ?? null,
      updatedAt: workspace.lastUseTime ?? null,
      url: `${this.origin}/project/${id}`,
      knowledgeCount: knowledge.length,
    };
    return {
      ...summary,
      instructions: this.instructions(workspace),
      knowledge,
      conversations: chats,
    };
  }

  private instructions(workspace: Workspace): string {
    const fields = workspace as unknown as Record<string, unknown>;
    for (const name of [
      'instructions',
      'customInstructions',
      'customPersonality',
      'systemPrompt',
    ]) {
      const value = fields[name];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return '';
  }

  private file(asset: Asset): Project['knowledge'][number] {
    const key = asset.key.trim();
    return {
      origin: 'project-knowledge',
      name: asset.name.trim() || asset.assetId,
      id: asset.assetId,
      source: key ? fileSource(key, this.assetsOrigin) : null,
      ...(asset.mimeType ? { mime: asset.mimeType } : {}),
      ...(asset.sizeBytes !== null ? { size: asset.sizeBytes } : {}),
    };
  }

  async getCurrentProject(): Promise<{ id: string; name: string } | null> {
    const projectId = grokProjectId(this.currentUrl());
    if (projectId) {
      const url = `${this.origin}/rest/workspaces/${projectId}`;
      const workspace = parseOrThrowFor(
        PLATFORM,
        workspaceSchema,
        await this.get(url),
        'workspace',
      );
      return { id: workspace.workspaceId, name: workspace.name };
    }

    const chatId = grokConversationId(this.currentUrl());
    if (!chatId) return null;
    const url = `${this.origin}/rest/app-chat/conversations_v2/${chatId}?includeWorkspaces=true`;
    const meta = parseOrThrowFor(
      PLATFORM,
      conversationEnvelopeSchema,
      await this.get(url),
      'conversations_v2',
    ).conversation;
    for (const entry of meta.workspaces) {
      const workspace = workspaceSchema.safeParse(entry);
      if (workspace.success) {
        return { id: workspace.data.workspaceId, name: workspace.data.name };
      }
    }
    return null;
  }

  getCurrentConversationId(): string | null {
    return grokConversationId(this.currentUrl());
  }
}

export type { Agent };
