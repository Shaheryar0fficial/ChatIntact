/** The ChatGPT reader: lists chats and projects, reads one chat, renews file links. */
import type { Fetcher } from '../../core/net/fetch-json';
import type {
  Attachment,
  Conversation,
  ConversationList,
  ConversationOptions,
} from '../../model/conversation';
import type { Project, ProjectSummary } from '../../model/project';
import { ChatNotFoundError } from '../errors';
import type { PlatformAdapter } from '../types';
import { ChatgptClient } from './client';
import { downloadUrl } from './downloads';
import { attachLinks, RecentFileRefs } from './file-links';
import { readKnowledge } from './knowledge';
import { ChatListReader, listTime } from './listing';
import { normalizeConversation } from './normalize';
import { ProjectDirectory, projectOf, projectSummary, type ChatgptProjectInfo } from './projects';
import {
  CHATGPT_HOST,
  CHATGPT_ORIGIN,
  chatAddress,
  chatgptConversationId,
  chatgptProjectId,
} from './urls';
import { conversationSchema } from './wire';

export { projectOf, type ChatgptProjectInfo };

const RECENT_CHATS = 3;

const wait = (ms: number) => new Promise<void>((resume) => setTimeout(resume, ms));

export interface ChatgptAdapterOptions {
  sleep?: (ms: number) => Promise<void>;
  minGapMs?: number;
}

export class ChatgptAdapter implements PlatformAdapter {
  readonly platform = 'chatgpt';
  private readonly client: ChatgptClient;
  private readonly projects: ProjectDirectory;
  private readonly recent = new RecentFileRefs(RECENT_CHATS);

  constructor(
    fetchFn: Fetcher,
    private readonly currentUrl: () => string | null,
    private readonly origin: string = CHATGPT_ORIGIN,
    { sleep = wait, minGapMs = 500 }: ChatgptAdapterOptions = {},
  ) {
    this.client = new ChatgptClient(fetchFn, origin, sleep, minGapMs);
    this.projects = new ProjectDirectory(this.client);
  }

  getCurrentConversationId(): string | null {
    return chatgptConversationId(this.currentUrl());
  }

  listConversations(
    onProgress?: (loaded: number) => void,
    shouldStop?: () => boolean,
  ): Promise<ConversationList> {
    const reader = new ChatListReader(
      this.client,
      this.projects,
      this.origin,
      onProgress,
      shouldStop,
    );
    return reader.read();
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const found = await this.projects.all();
    return found.map((info) => projectSummary(info, this.origin));
  }

  async getProject(id: string): Promise<Project> {
    const info = await this.projects.details(id);
    if (!info) throw new ChatNotFoundError(CHATGPT_HOST, id);

    const knowledge = await readKnowledge(this.client, this.origin, info.files);
    const conversations: Project['conversations'] = [];
    await this.projects.chatsOf(id, (chat) =>
      conversations.push({
        id: chat.id,
        platform: 'chatgpt',
        title: chat.title ?? '',
        createdAt: listTime(chat.create_time),
        updatedAt: listTime(chat.update_time),
        url: chatAddress(this.origin, chat.id),
        project: info.name,
      }),
    );

    return {
      ...projectSummary(info, this.origin),
      knowledgeCount: knowledge.length,
      instructions: info.instructions,
      knowledge,
      conversations,
    };
  }

  /** The project the open page belongs to: its own page, or the chat open in it. */
  async getCurrentProject(): Promise<{ id: string; name: string } | null> {
    let id = chatgptProjectId(this.currentUrl());
    const chat = id ? null : this.getCurrentConversationId();
    if (chat) {
      const open = await this.client.read(
        `/backend-api/conversation/${chat}`,
        'conversation',
        conversationSchema,
      );
      id = open.gizmo_id?.startsWith('g-p-') ? open.gizmo_id : null;
    }
    const name = id ? await this.projects.nameOf(id) : null;
    return id && name ? { id, name } : null;
  }

  async fileLink(conversationId: string, attachmentId: string): Promise<string | null> {
    const ref = this.recent.find(conversationId, attachmentId);
    return ref ? downloadUrl(this.client, this.origin, conversationId, ref) : null;
  }

  async getConversation(
    id: string,
    options: ConversationOptions = { artifactVersions: 'latest' },
  ): Promise<Conversation> {
    const chat = await this.client.read(
      `/backend-api/conversation/${id}`,
      'conversation',
      conversationSchema,
    );
    const read = normalizeConversation(chat, chatAddress(this.origin, id), options);
    const { conversation } = read;

    const projectId = chat.gizmo_id;
    const project = projectId?.startsWith('g-p-') ? await this.projects.nameOf(projectId) : null;
    if (project) conversation.project = project;

    this.recent.keep(id, read.files);
    const files: Attachment[] = [
      ...conversation.messages,
      ...conversation.branches.flatMap((branch) => branch.messages),
    ].flatMap((message) => message.attachments);
    await attachLinks(this.client, this.origin, id, files, read.files, read.extracted);
    return conversation;
  }
}
